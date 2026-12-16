import type { ClockStopReason, JobPriority, JobType } from '../../../generated/prisma/enums.js';
import type { TenantDb } from '../db.js';
import type { RequestContext } from '../auth.js';
import { nextReference } from '../references.js';
import { recordAudit } from '../audit.js';
import { recomputeSlaTargets, type SlaTargets } from './sla.js';

/**
 * Jobs: the commercial unit of work.
 *
 * Every function here takes the tenant-scoped client from `requireContext`, writes its
 * `orgId` explicitly, and records an audit event. None of them schedules anybody — that is
 * `visits.ts`, because a job is what we owe the client and a visit is an attendance.
 */

export class DomainError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'DomainError';
  }
}

export interface CreateJobInput {
  clientId: string;
  siteId: string;
  title: string;
  description?: string;
  type?: JobType;
  priority?: JobPriority;
  contractId?: string | null;
  assetId?: string | null;
  requestId?: string | null;
  ppmScheduleId?: string | null;
  /**
   * When the clock starts. A job raised from a request inherits the request's receipt
   * time, not the time somebody got round to triaging it — otherwise the SLA silently
   * forgives our own queue.
   */
  slaStartAt?: Date;
}

export interface CreatedJob extends SlaTargets {
  id: string;
  reference: string;
}

export async function createJob(
  db: TenantDb,
  ctx: RequestContext,
  input: CreateJobInput,
): Promise<CreatedJob> {
  const site = await db.site.findFirst({
    where: { id: input.siteId, orgId: ctx.orgId, archivedAt: null },
    select: { id: true, clientId: true },
  });
  if (!site) throw new DomainError('Site not found', 'site_not_found');
  if (site.clientId !== input.clientId) {
    throw new DomainError('Site does not belong to that client', 'site_client_mismatch');
  }

  // Resolve the contract covering this site unless one was named, so that a job raised
  // against a covered site picks up its SLA without the raiser having to know about it.
  const contractId =
    input.contractId === undefined
      ? (
          await db.contract.findFirst({
            where: {
              orgId: ctx.orgId,
              clientId: input.clientId,
              status: 'ACTIVE',
              sites: { some: { siteId: input.siteId } },
            },
            select: { id: true },
            orderBy: { startsOn: 'desc' },
          })
        )?.id ?? null
      : input.contractId;

  const org = await db.organisation.findFirstOrThrow({
    where: { id: ctx.orgId },
    select: { refPrefix: true },
  });

  const slaStartAt = input.slaStartAt ?? new Date();
  const reference = await nextReference(db, ctx.orgId, 'JOB', {
    prefix: org.refPrefix,
    year: slaStartAt.getUTCFullYear(),
  });

  const job = await db.job.create({
    data: {
      orgId: ctx.orgId,
      reference,
      clientId: input.clientId,
      siteId: input.siteId,
      contractId,
      assetId: input.assetId ?? null,
      requestId: input.requestId ?? null,
      ppmScheduleId: input.ppmScheduleId ?? null,
      title: input.title,
      description: input.description ?? null,
      type: input.type ?? 'REACTIVE',
      priority: input.priority ?? 'P3_ROUTINE',
      status: 'OPEN',
      slaStartAt,
    },
    select: { id: true, reference: true },
  });

  const targets = await recomputeSlaTargets(db, ctx.orgId, job.id);

  await recordAudit(db, ctx, {
    action: 'job.created',
    entityType: 'Job',
    entityId: job.id,
    changes: {
      reference: job.reference,
      priority: input.priority ?? 'P3_ROUTINE',
      contractId,
      slaStartAt: slaStartAt.toISOString(),
    },
  });

  return { ...job, ...targets };
}

/** Acknowledge receipt. This, not job creation, is what satisfies the respond target. */
export async function acknowledgeJob(
  db: TenantDb,
  ctx: RequestContext,
  jobId: string,
  at: Date = new Date(),
): Promise<void> {
  const job = await db.job.findFirstOrThrow({
    where: { id: jobId, orgId: ctx.orgId },
    select: { respondedAt: true, status: true },
  });

  // Acknowledging twice must not move the first acknowledgement later.
  if (job.respondedAt) return;

  await db.job.update({
    where: { id: jobId },
    data: { respondedAt: at, status: job.status === 'OPEN' ? 'ACKNOWLEDGED' : job.status },
  });

  await recordAudit(db, ctx, {
    action: 'job.acknowledged',
    entityType: 'Job',
    entityId: jobId,
    changes: { respondedAt: at.toISOString() },
  });
}

export async function changePriority(
  db: TenantDb,
  ctx: RequestContext,
  jobId: string,
  priority: JobPriority,
  reason?: string,
): Promise<SlaTargets> {
  const before = await db.job.findFirstOrThrow({
    where: { id: jobId, orgId: ctx.orgId },
    select: { priority: true },
  });

  await db.job.update({ where: { id: jobId }, data: { priority } });
  const targets = await recomputeSlaTargets(db, ctx.orgId, jobId);

  await recordAudit(db, ctx, {
    action: 'job.priority_changed',
    entityType: 'Job',
    entityId: jobId,
    changes: { priority: { from: before.priority, to: priority }, reason: reason ?? null },
  });

  return targets;
}

/**
 * Stop the SLA clock.
 *
 * The deadline moves out by whatever cover the stop consumes, so a job held for the
 * client's own access delay does not breach on our account. Starting a second stop for the
 * same reason is a no-op rather than an error — a dispatcher clicking twice should not
 * corrupt the report.
 */
export async function startClockStop(
  db: TenantDb,
  ctx: RequestContext,
  jobId: string,
  reason: ClockStopReason,
  note?: string,
  at: Date = new Date(),
): Promise<SlaTargets> {
  const open = await db.slaClockStop.findFirst({
    where: { orgId: ctx.orgId, jobId, reason, endedAt: null },
    select: { id: true },
  });

  if (!open) {
    await db.slaClockStop.create({
      data: { orgId: ctx.orgId, jobId, reason, note: note ?? null, startedAt: at },
    });
    await db.job.update({ where: { id: jobId }, data: { status: 'ON_HOLD' } });
    await recordAudit(db, ctx, {
      action: 'job.clock_stopped',
      entityType: 'Job',
      entityId: jobId,
      changes: { reason, note: note ?? null, startedAt: at.toISOString() },
    });
  }

  return recomputeSlaTargets(db, ctx.orgId, jobId);
}

export async function endClockStop(
  db: TenantDb,
  ctx: RequestContext,
  jobId: string,
  reason: ClockStopReason,
  at: Date = new Date(),
): Promise<SlaTargets> {
  const updated = await db.slaClockStop.updateMany({
    where: { orgId: ctx.orgId, jobId, reason, endedAt: null },
    data: { endedAt: at },
  });

  if (updated.count > 0) {
    const stillStopped = await db.slaClockStop.count({
      where: { orgId: ctx.orgId, jobId, endedAt: null },
    });
    if (stillStopped === 0) {
      const hasVisits = await db.visit.count({ where: { orgId: ctx.orgId, jobId } });
      await db.job.update({
        where: { id: jobId },
        data: { status: hasVisits > 0 ? 'SCHEDULED' : 'ACKNOWLEDGED' },
      });
    }

    await recordAudit(db, ctx, {
      action: 'job.clock_resumed',
      entityType: 'Job',
      entityId: jobId,
      changes: { reason, endedAt: at.toISOString() },
    });
  }

  return recomputeSlaTargets(db, ctx.orgId, jobId);
}

export async function cancelJob(
  db: TenantDb,
  ctx: RequestContext,
  jobId: string,
  reason: string,
  at: Date = new Date(),
): Promise<void> {
  const job = await db.job.findFirstOrThrow({
    where: { id: jobId, orgId: ctx.orgId },
    select: { status: true },
  });

  if (job.status === 'INVOICED') {
    throw new DomainError('An invoiced job cannot be cancelled; raise a credit note', 'job_invoiced');
  }

  await db.job.update({
    where: { id: jobId },
    data: { status: 'CANCELLED', cancelledAt: at, cancelledReason: reason },
  });

  // Visits that have not happened are abandoned with the job.
  await db.visit.updateMany({
    where: { orgId: ctx.orgId, jobId, status: { in: ['PLANNED', 'DISPATCHED'] } },
    data: { status: 'ABORTED' },
  });

  await recordAudit(db, ctx, {
    action: 'job.cancelled',
    entityType: 'Job',
    entityId: jobId,
    changes: { from: job.status, reason },
  });
}
