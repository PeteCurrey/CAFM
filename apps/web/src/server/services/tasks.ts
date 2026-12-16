import 'server-only';
import type { TenantDb } from '../db';
import type { RequestContext } from '../auth';
import { recordAudit } from '../audit';
import { DomainError } from './jobs';

/**
 * Task outcomes, as recorded from a handset.
 *
 * Every operation here is idempotent on its own terms, not merely on the mutation id:
 * a device that re-sends "task complete" must not move `completedAt` later, because the
 * first answer was the true one and the second is an artefact of a flaky connection.
 * Non-negotiable 12 requires this of anything a device can send.
 */

export interface CompleteTaskInput {
  taskId: string;
  at?: Date;
  notes?: string;
}

export async function completeTask(
  db: TenantDb,
  ctx: RequestContext,
  input: CompleteTaskInput,
): Promise<{ status: string; completedAt: Date }> {
  const at = input.at ?? new Date();

  const task = await db.task.findFirst({
    where: { id: input.taskId, orgId: ctx.orgId },
    select: { id: true, status: true, completedAt: true, title: true },
  });
  if (!task) throw new DomainError('No such task', 'task_not_found');

  // Already done. Return what we have rather than overwriting a good timestamp with a
  // later one — this is the replay case, and the first completion is the honest one.
  if (task.status === 'COMPLETED' && task.completedAt) {
    return { status: task.status, completedAt: task.completedAt };
  }

  if (task.status === 'SKIPPED') {
    throw new DomainError(
      'That task was skipped; it cannot be completed without being reopened',
      'task_already_skipped',
    );
  }

  await db.task.update({
    where: { id: task.id },
    data: { status: 'COMPLETED', completedAt: at, skippedReason: null },
  });

  await recordAudit(db, ctx, {
    action: 'task.completed',
    entityType: 'Task',
    entityId: task.id,
    changes: { from: task.status, to: 'COMPLETED', at: at.toISOString() },
    actorKind: 'MOBILE',
  });

  return { status: 'COMPLETED', completedAt: at };
}

export interface SkipTaskInput {
  taskId: string;
  reason: string;
  at?: Date;
}

/**
 * Skip a task, with a reason.
 *
 * The reason is required rather than optional. A PPM task that was not done is a
 * compliance question, and "no reason recorded" is the answer nobody can defend to an
 * auditor eighteen months later.
 */
export async function skipTask(
  db: TenantDb,
  ctx: RequestContext,
  input: SkipTaskInput,
): Promise<{ status: string }> {
  const reason = input.reason.trim();
  if (reason.length === 0) {
    throw new DomainError('A skipped task needs a reason', 'task_skip_reason_required');
  }

  const task = await db.task.findFirst({
    where: { id: input.taskId, orgId: ctx.orgId },
    select: { id: true, status: true },
  });
  if (!task) throw new DomainError('No such task', 'task_not_found');

  if (task.status === 'SKIPPED') return { status: task.status };
  if (task.status === 'COMPLETED') {
    throw new DomainError('That task is already complete', 'task_already_complete');
  }

  await db.task.update({
    where: { id: task.id },
    data: { status: 'SKIPPED', skippedReason: reason, completedAt: input.at ?? new Date() },
  });

  await recordAudit(db, ctx, {
    action: 'task.skipped',
    entityType: 'Task',
    entityId: task.id,
    changes: { from: task.status, to: 'SKIPPED', reason },
    actorKind: 'MOBILE',
  });

  return { status: 'SKIPPED' };
}
