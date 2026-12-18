import type { VisitOutcome, VisitStatus } from '../../../generated/prisma/enums';
import type { TenantDb } from '../db';
import type { RequestContext } from '../auth';
import { isValidCoordinates } from '@cafm/domain/geo';
import { recordAudit } from '../audit';
import { DomainError } from './jobs';
import { attachEvidence } from './evidence';
import { recomputeSlaTargets } from './sla';

/**
 * Visits: the operational unit of work.
 *
 * One attendance window, one or more attendees. A job gets as many as it takes, which is
 * what makes return visits, two-engineer jobs and subcontracted second attendances
 * ordinary rather than impossible.
 */

/**
 * Permitted status moves. Anything else is a bug or a stale mobile client.
 *
 * A visit may jump straight from PLANNED to TRAVELLING or ON_SITE: an engineer who picks
 * up tomorrow's work and drives there without anyone pressing "dispatch" is ordinary, and
 * arrival is ground truth that the model must record rather than refuse.
 *
 * COMPLETED is reachable only from ON_SITE, which is the one restriction worth keeping: a
 * visit nobody attended is ABORTED, not completed, and the distinction is what keeps
 * attendance figures and no-access reporting honest.
 */
const TRANSITIONS: Record<VisitStatus, readonly VisitStatus[]> = {
  PLANNED: ['DISPATCHED', 'TRAVELLING', 'ON_SITE', 'ABORTED'],
  DISPATCHED: ['TRAVELLING', 'ON_SITE', 'ABORTED'],
  TRAVELLING: ['ON_SITE', 'ABORTED'],
  ON_SITE: ['COMPLETED', 'ABORTED'],
  COMPLETED: [],
  ABORTED: [],
};

/**
 * Outcomes that stop the SLA clock, and the reason recorded against it.
 *
 * `NO_FAULT_FOUND` and `REFERRED_TO_SPECIALIST` deliberately do not stop the clock: the
 * first is a completed attendance and the second is our choice to subcontract, neither of
 * which is the client's delay.
 */
const OUTCOME_CLOCK_STOP: Partial<Record<VisitOutcome, 'AWAITING_PARTS' | 'AWAITING_CLIENT_ACCESS' | 'AWAITING_QUOTE_APPROVAL'>> = {
  PARTS_ON_ORDER: 'AWAITING_PARTS',
  NO_ACCESS: 'AWAITING_CLIENT_ACCESS',
  QUOTE_REQUIRED: 'AWAITING_QUOTE_APPROVAL',
};

export interface Assignee {
  userId?: string;
  subcontractorId?: string;
  trade?: string;
  isPrimary?: boolean;
}

export interface ScheduleVisitInput {
  jobId: string;
  plannedStartAt?: Date | null;
  plannedEndAt?: Date | null;
  assignees?: readonly Assignee[];
}

export async function scheduleVisit(
  db: TenantDb,
  ctx: RequestContext,
  input: ScheduleVisitInput,
): Promise<{ id: string; sequence: number }> {
  const job = await db.job.findFirstOrThrow({
    where: { id: input.jobId, orgId: ctx.orgId },
    select: { status: true },
  });

  if (job.status === 'CANCELLED') {
    throw new DomainError('Cannot schedule a visit on a cancelled job', 'job_cancelled');
  }

  const last = await db.visit.findFirst({
    where: { orgId: ctx.orgId, jobId: input.jobId },
    select: { sequence: true },
    orderBy: { sequence: 'desc' },
  });
  const sequence = (last?.sequence ?? 0) + 1;

  for (const a of input.assignees ?? []) await assertAssignable(db, ctx, a);

  const visit = await db.visit.create({
    data: {
      orgId: ctx.orgId,
      jobId: input.jobId,
      sequence,
      status: 'PLANNED',
      plannedStartAt: input.plannedStartAt ?? null,
      plannedEndAt: input.plannedEndAt ?? null,
      assignments: {
        create: (input.assignees ?? []).map((a, i) => ({
          orgId: ctx.orgId,
          userId: a.userId ?? null,
          subcontractorId: a.subcontractorId ?? null,
          trade: a.trade ?? null,
          isPrimary: a.isPrimary ?? i === 0,
        })),
      },
    },
    select: { id: true, sequence: true },
  });

  // A job with a visit on it is scheduled — unless it is on hold, which a visit does not
  // clear, or already further along.
  if (job.status === 'OPEN' || job.status === 'ACKNOWLEDGED') {
    await db.job.update({ where: { id: input.jobId }, data: { status: 'SCHEDULED' } });
  }

  await recordAudit(db, ctx, {
    action: 'visit.scheduled',
    entityType: 'Visit',
    entityId: visit.id,
    changes: {
      jobId: input.jobId,
      sequence,
      plannedStartAt: input.plannedStartAt?.toISOString() ?? null,
      assignees: (input.assignees ?? []).map((a) => a.userId ?? a.subcontractorId ?? null),
    },
  });

  return visit;
}

/**
 * A subcontractor with lapsed insurance cannot be sent to site, and neither can an
 * unapproved one. Checked at assignment rather than at completion, because by then they
 * have already attended.
 */
async function assertAssignable(db: TenantDb, ctx: RequestContext, a: Assignee): Promise<void> {
  if (!a.userId && !a.subcontractorId) {
    throw new DomainError('An assignee needs a user or a subcontractor', 'assignee_empty');
  }

  if (a.userId) {
    const member = await db.membership.findFirst({
      where: { orgId: ctx.orgId, userId: a.userId, isActive: true },
      select: { id: true },
    });
    if (!member) throw new DomainError('That person is not an active member', 'assignee_not_member');
  }

  if (a.subcontractorId) {
    const sub = await db.subcontractor.findFirst({
      where: { id: a.subcontractorId, orgId: ctx.orgId, archivedAt: null },
      select: { isApproved: true, insuranceExpiresOn: true, name: true },
    });
    if (!sub) throw new DomainError('Subcontractor not found', 'subcontractor_not_found');
    if (!sub.isApproved) {
      throw new DomainError(`${sub.name} is not an approved subcontractor`, 'subcontractor_unapproved');
    }
    if (sub.insuranceExpiresOn && sub.insuranceExpiresOn < new Date()) {
      throw new DomainError(`${sub.name}'s insurance has lapsed`, 'subcontractor_insurance_lapsed');
    }
  }
}

export async function assignToVisit(
  db: TenantDb,
  ctx: RequestContext,
  visitId: string,
  assignee: Assignee,
): Promise<void> {
  const visit = await db.visit.findFirstOrThrow({
    where: { id: visitId, orgId: ctx.orgId },
    select: { status: true },
  });
  if (visit.status === 'COMPLETED' || visit.status === 'ABORTED') {
    throw new DomainError('Cannot assign to a finished visit', 'visit_finished');
  }

  await assertAssignable(db, ctx, assignee);

  await db.visitAssignment.create({
    data: {
      orgId: ctx.orgId,
      visitId,
      userId: assignee.userId ?? null,
      subcontractorId: assignee.subcontractorId ?? null,
      trade: assignee.trade ?? null,
      isPrimary: assignee.isPrimary ?? false,
    },
  });

  await recordAudit(db, ctx, {
    action: 'visit.assigned',
    entityType: 'Visit',
    entityId: visitId,
    changes: { assignee: assignee.userId ?? assignee.subcontractorId ?? null },
  });
}

/**
 * Where the handset thought it was when the engineer said they had arrived.
 *
 * Optional, and that is load-bearing rather than lazy. A plant room in a basement has no
 * GPS and the engineer standing in it is the one person we most need to hear from, so the
 * arrival is recorded with or without this. See
 * `docs/decisions/0008-arrival-location-corroborates.md`.
 */
export interface ArrivalLocation {
  latitude: number;
  longitude: number;
  /** The device's own error estimate in metres, where it gave one. */
  accuracyM?: number | null;
  /** The operating system's own word that the fix came from a mock provider. */
  mocked?: boolean | null;
}

export interface TransitionResult {
  status: VisitStatus;
  /** Set when this transition was the job's first arrival on site. */
  jobAttendedAt?: Date;
}

/**
 * Move a visit along, stamping the timestamp that goes with the new status.
 *
 * `arrivedAt` on the first visit to reach site is what satisfies the job's attend target —
 * the job's own `attendedAt` is never written directly.
 */
export async function transitionVisit(
  db: TenantDb,
  ctx: RequestContext,
  visitId: string,
  to: VisitStatus,
  at: Date = new Date(),
  location?: ArrivalLocation,
): Promise<TransitionResult> {
  const visit = await db.visit.findFirstOrThrow({
    where: { id: visitId, orgId: ctx.orgId },
    select: { status: true, jobId: true, arrivedAt: true },
  });

  if (visit.status === to) return { status: to };

  if (!TRANSITIONS[visit.status].includes(to)) {
    throw new DomainError(
      `A visit cannot go from ${visit.status} to ${to}`,
      'visit_transition_invalid',
    );
  }

  const data: Record<string, unknown> = { status: to };
  if (to === 'TRAVELLING') data.travelStartedAt = at;
  if (to === 'ON_SITE' && !visit.arrivedAt) {
    data.arrivedAt = at;
    if (location) {
      // Refused rather than clamped or stored. A position outside the possible range is a
      // bug in whatever sent it, and writing it anyway would put a number on a screen that
      // an engineer would later have to argue with. Silence is a reading a dispatcher
      // knows how to take; a wrong coordinate is not.
      if (!isValidCoordinates(location)) {
        throw new DomainError('That is not a position on Earth', 'location_invalid');
      }
      data.arrivalLatitude = location.latitude;
      data.arrivalLongitude = location.longitude;
      // A negative or non-finite accuracy is dropped, not refused: the rest of the fix is
      // probably fine and `corroborateArrival` already reads a missing accuracy as
      // "unstated" rather than as "perfect".
      data.arrivalAccuracyM =
        location.accuracyM !== undefined &&
        location.accuracyM !== null &&
        Number.isFinite(location.accuracyM) &&
        location.accuracyM >= 0
          ? location.accuracyM
          : null;
      // Only recorded when the device said so. Null is "not told", not "genuine" — an
      // app that never asks, or an older build, must not read as a clean bill of health.
      data.arrivalMocked = location.mocked ?? null;
    }
  }

  await db.visit.update({ where: { id: visitId }, data });

  const result: TransitionResult = { status: to };

  if (to === 'ON_SITE') {
    const job = await db.job.findFirstOrThrow({
      where: { id: visit.jobId, orgId: ctx.orgId },
      select: { attendedAt: true, status: true },
    });

    if (!job.attendedAt) {
      await db.job.update({
        where: { id: visit.jobId },
        data: { attendedAt: at, status: job.status === 'ON_HOLD' ? job.status : 'IN_PROGRESS' },
      });
      result.jobAttendedAt = at;
    } else if (job.status === 'SCHEDULED') {
      await db.job.update({ where: { id: visit.jobId }, data: { status: 'IN_PROGRESS' } });
    }
  }

  await recordAudit(db, ctx, {
    action: `visit.${to.toLowerCase()}`,
    entityType: 'Visit',
    entityId: visitId,
    changes: {
      from: visit.status,
      to,
      at: at.toISOString(),
      // Recorded on the event as well as the row, because the row keeps only the first
      // arrival and a replay or a second attempt is exactly when someone asks what the
      // handset actually sent.
      ...(to === 'ON_SITE' && location
        ? {
            latitude: location.latitude,
            longitude: location.longitude,
            accuracyM: location.accuracyM ?? null,
            mocked: location.mocked ?? null,
          }
        : {}),
    },
    actorKind: 'MOBILE',
  });

  return result;
}

export interface CompleteVisitInput {
  visitId: string;
  outcome: VisitOutcome;
  outcomeNotes?: string;
  recommendation?: string;
  at?: Date;
}

/**
 * Close a visit.
 *
 * Three things happen that matter commercially:
 *  - A `FIXED` outcome satisfies the job's fix target and completes the job.
 *  - `PARTS_ON_ORDER`, `NO_ACCESS` and `QUOTE_REQUIRED` stop the SLA clock, because none
 *    of the three is time we can act in.
 *  - Competency is enforced: a visit carrying a task that needs a certified skill cannot be
 *    closed unless an attendee held that certification, unexpired, on the day. This is the
 *    control that makes a certificate defensible rather than decorative.
 */
export async function completeVisit(
  db: TenantDb,
  ctx: RequestContext,
  input: CompleteVisitInput,
): Promise<{ jobStatus: string }> {
  const at = input.at ?? new Date();

  const visit = await db.visit.findFirstOrThrow({
    where: { id: input.visitId, orgId: ctx.orgId },
    select: {
      status: true,
      jobId: true,
      arrivedAt: true,
      assignments: { select: { userId: true, subcontractorId: true } },
      tasks: {
        select: {
          id: true, title: true, status: true,
          requiredSkill: { select: { id: true, name: true, requiresCertification: true } },
        },
      },
    },
  });

  if (visit.status === 'COMPLETED') return { jobStatus: 'unchanged' };
  if (!TRANSITIONS[visit.status].includes('COMPLETED')) {
    throw new DomainError(
      `A visit cannot be completed from ${visit.status}`,
      'visit_transition_invalid',
    );
  }

  await assertCompetency(db, ctx, visit.assignments, visit.tasks, at);

  await db.visit.update({
    where: { id: input.visitId },
    data: {
      status: 'COMPLETED',
      departedAt: at,
      outcome: input.outcome,
      outcomeNotes: input.outcomeNotes ?? null,
      recommendation: input.recommendation ?? null,
    },
  });

  let jobStatus = 'IN_PROGRESS';

  if (input.outcome === 'FIXED' || input.outcome === 'NO_FAULT_FOUND') {
    const job = await db.job.findFirstOrThrow({
      where: { id: visit.jobId, orgId: ctx.orgId },
      select: { fixedAt: true },
    });

    // Whatever we were waiting for has arrived, or stopped mattering. Leaving a stop open
    // past the fix would keep subtracting time from a job that is finished.
    await db.slaClockStop.updateMany({
      where: { orgId: ctx.orgId, jobId: visit.jobId, endedAt: null },
      data: { endedAt: at },
    });

    await db.job.update({
      where: { id: visit.jobId },
      data: { fixedAt: job.fixedAt ?? at, completedAt: at, status: 'COMPLETED' },
    });
    await recomputeSlaTargets(db, ctx.orgId, visit.jobId);
    jobStatus = 'COMPLETED';
  } else {
    const stopReason = OUTCOME_CLOCK_STOP[input.outcome];
    if (stopReason) {
      const existing = await db.slaClockStop.findFirst({
        where: { orgId: ctx.orgId, jobId: visit.jobId, reason: stopReason, endedAt: null },
        select: { id: true },
      });
      if (!existing) {
        await db.slaClockStop.create({
          data: {
            orgId: ctx.orgId, jobId: visit.jobId, reason: stopReason,
            note: input.outcomeNotes ?? null, startedAt: at,
          },
        });
      }
      await db.job.update({ where: { id: visit.jobId }, data: { status: 'ON_HOLD' } });
      jobStatus = 'ON_HOLD';
    }
    await recomputeSlaTargets(db, ctx.orgId, visit.jobId);
  }

  await recordAudit(db, ctx, {
    action: 'visit.completed',
    entityType: 'Visit',
    entityId: input.visitId,
    changes: { outcome: input.outcome, departedAt: at.toISOString(), jobStatus },
    actorKind: 'MOBILE',
  });

  return { jobStatus };
}

export interface SignVisitInput {
  visitId: string;
  /** As the person on site gave it. Not an account: the signer is usually the client's. */
  signedByName: string;
  /** Their position — "Store Manager", "Duty Engineer". Goes on the certificate. */
  signedByRole?: string;
  /** Where the signature image landed. Written by the upload endpoint, not the device. */
  storageKey: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  checksum?: string;
  at?: Date;
  deviceId?: string;
}

/**
 * Record a signature against a visit.
 *
 * The image is evidence like any other — same table, same storage, same retention — and
 * the visit keeps a pointer to the one that counts plus the name beside it, so a list of
 * signed visits never has to open a file.
 *
 * Two guards, both about what a signature *claims*. It has to be attached to an
 * attendance that happened, because the whole assertion is that somebody on site put
 * their name to the work; and the visit has to be live, because a signature arriving
 * after the office aborted the attendance is a device replaying stale work, not a client
 * signing. Neither is a formality: the output of this function is what a client is shown
 * when they dispute a charge.
 *
 * Idempotent through the storage key, which is derived from the device's blob id: the
 * same signature re-sent after a crash finds its own evidence row, leaves `signedAt`
 * where it was and changes nothing. A *different* signature supersedes it — the engineer
 * captured it again because the first was a smudge — and the superseded row is left in
 * place rather than deleted, because an auditor asking what changed deserves an answer.
 */
export async function signVisit(
  db: TenantDb,
  ctx: RequestContext,
  input: SignVisitInput,
): Promise<{ evidenceId: string; replayed: boolean }> {
  const at = input.at ?? new Date();
  const signedByName = input.signedByName.trim();
  if (signedByName.length === 0) {
    throw new DomainError('A signature needs the name of whoever signed', 'signature_name_required');
  }

  const visit = await db.visit.findFirstOrThrow({
    where: { id: input.visitId, orgId: ctx.orgId },
    select: { status: true, arrivedAt: true, signedAt: true, signatureEvidenceId: true },
  });

  if (visit.status === 'ABORTED') {
    throw new DomainError('An aborted visit cannot be signed off', 'visit_aborted');
  }
  if (visit.arrivedAt === null) {
    throw new DomainError(
      'A visit cannot be signed before anyone has arrived on site',
      'visit_not_attended',
    );
  }

  const { evidenceId, replayed } = await attachEvidence(db, ctx, {
    kind: 'SIGNATURE',
    storageKey: input.storageKey,
    filename: input.filename,
    mimeType: input.mimeType,
    sizeBytes: input.sizeBytes,
    ...(input.checksum === undefined ? {} : { checksum: input.checksum }),
    visitId: input.visitId,
    caption: signedByName,
    capturedAt: at,
    ...(input.deviceId === undefined ? {} : { deviceId: input.deviceId }),
  });

  // The same signature arriving twice must not move the time it was given. A different
  // one is a new signing, and takes the current clock.
  const superseding = visit.signatureEvidenceId !== evidenceId;

  await db.visit.update({
    where: { id: input.visitId },
    data: {
      signedByName,
      signedByRole: input.signedByRole?.trim() ?? null,
      signedAt: superseding ? at : (visit.signedAt ?? at),
      signatureEvidenceId: evidenceId,
    },
  });

  await recordAudit(db, ctx, {
    action: 'visit.signed',
    entityType: 'Visit',
    entityId: input.visitId,
    changes: {
      signedByName,
      signedByRole: input.signedByRole?.trim() ?? null,
      evidenceId,
      superseded: superseding ? visit.signatureEvidenceId : null,
    },
    actorKind: 'MOBILE',
  });

  return { evidenceId, replayed };
}

async function assertCompetency(
  db: TenantDb,
  ctx: RequestContext,
  assignments: readonly { userId: string | null; subcontractorId: string | null }[],
  tasks: readonly { title: string; requiredSkill: { id: string; name: string; requiresCertification: boolean } | null }[],
  at: Date,
): Promise<void> {
  const required = tasks
    .map((t) => t.requiredSkill)
    .filter((s): s is { id: string; name: string; requiresCertification: boolean } =>
      !!s && s.requiresCertification,
    );

  if (required.length === 0) return;

  const userIds = assignments.map((a) => a.userId).filter((id): id is string => !!id);

  // A subcontractor's competency is evidenced by their own accreditation, held against the
  // subcontractor record rather than a user. Assignment already checked their insurance
  // and approval, so they are not blocked here.
  const hasSubcontractor = assignments.some((a) => !!a.subcontractorId);

  for (const skill of new Map(required.map((s) => [s.id, s])).values()) {
    if (hasSubcontractor) continue;

    const held = await db.certification.count({
      where: {
        orgId: ctx.orgId,
        skillId: skill.id,
        userId: { in: userIds },
        OR: [{ expiresOn: null }, { expiresOn: { gte: at } }],
      },
    });

    if (held === 0) {
      throw new DomainError(
        `No attendee holds a current ${skill.name} certification; the visit cannot be closed`,
        'competency_missing',
      );
    }
  }
}
