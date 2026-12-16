import type { Prisma } from '../../generated/prisma/client.js';
import type { TenantDb } from './db.js';
import type { RequestContext } from './auth.js';

/**
 * The audit trail.
 *
 * Append-only at the database level: the runtime role holds no UPDATE or DELETE on
 * `audit_event`, so changing history takes a migration. Write one for every mutation that
 * a client, an auditor or a tribunal could later ask about — which, in a system of record
 * for statutory compliance, is most of them.
 */

export type ActorKind = 'WEB' | 'MOBILE' | 'API' | 'SYSTEM' | 'AI';

export interface AuditInput {
  action: string;
  entityType: string;
  entityId?: string | null;
  /** Changed fields only, before and after. Never the whole row. */
  changes?: Prisma.InputJsonValue;
  actorKind?: ActorKind;
  requestId?: string | null;
}

export async function recordAudit(
  db: TenantDb,
  ctx: Pick<RequestContext, 'orgId' | 'userId'>,
  input: AuditInput,
): Promise<void> {
  await db.auditEvent.create({
    data: {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      actorKind: input.actorKind ?? 'WEB',
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      changes: input.changes,
      requestId: input.requestId ?? null,
    },
  });
}

/** The before/after of the fields that actually changed, for `AuditInput.changes`. */
export function diff<T extends Record<string, unknown>>(
  before: T,
  after: Partial<T>,
): Record<string, { from: unknown; to: unknown }> {
  const changes: Record<string, { from: unknown; to: unknown }> = {};

  for (const [key, next] of Object.entries(after)) {
    const previous = before[key];
    const same =
      previous instanceof Date && next instanceof Date
        ? previous.getTime() === next.getTime()
        : previous === next;
    if (!same) changes[key] = { from: previous ?? null, to: next ?? null };
  }

  return changes;
}
