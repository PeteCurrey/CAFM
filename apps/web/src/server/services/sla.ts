import { dueAt, elapsedCoverageMinutes, slaState, type ClockStop, type SlaState } from '@cafm/domain/coverage';
import type { JobPriority } from '../../../generated/prisma/enums.js';
import type { TenantDb } from '../db.js';
import { loadCoverageCalendar } from './calendar.js';

/**
 * SLA targets and attainment.
 *
 * Targets are stored on the job so that list views can sort and index by them, but they
 * are *derived*: from the contract's service level for the job's priority, the contract's
 * coverage calendar, and the job's clock-stops. Anything that changes one of those three
 * must call `recomputeSlaTargets`.
 */

export interface SlaTargets {
  respondDueAt: Date | null;
  attendDueAt: Date | null;
  fixDueAt: Date | null;
}

export interface SlaTargetMinutes {
  respondMinutes: number | null;
  attendMinutes: number | null;
  fixMinutes: number | null;
}

export async function loadServiceLevel(
  db: TenantDb,
  orgId: string,
  contractId: string | null | undefined,
  priority: JobPriority,
): Promise<SlaTargetMinutes> {
  if (!contractId) return { respondMinutes: null, attendMinutes: null, fixMinutes: null };

  const level = await db.serviceLevel.findFirst({
    where: { orgId, contractId, priority },
    select: { respondMinutes: true, attendMinutes: true, fixMinutes: true },
  });

  return {
    respondMinutes: level?.respondMinutes ?? null,
    attendMinutes: level?.attendMinutes ?? null,
    fixMinutes: level?.fixMinutes ?? null,
  };
}

/**
 * Recompute and persist a job's three deadlines.
 *
 * Call on create, on any change of priority or contract, and whenever a clock-stop starts
 * or ends. Returns the stored targets.
 */
export async function recomputeSlaTargets(
  db: TenantDb,
  orgId: string,
  jobId: string,
): Promise<SlaTargets> {
  const job = await db.job.findFirstOrThrow({
    where: { id: jobId, orgId },
    select: {
      slaStartAt: true,
      priority: true,
      contractId: true,
      clockStops: { select: { startedAt: true, endedAt: true } },
    },
  });

  const [calendar, minutes] = await Promise.all([
    loadCoverageCalendar(db, orgId, job.contractId),
    loadServiceLevel(db, orgId, job.contractId, job.priority),
  ]);

  const stops: ClockStop[] = job.clockStops;
  const target = (m: number | null) => (m === null ? null : dueAt(calendar, job.slaStartAt, m, stops));

  const targets: SlaTargets = {
    respondDueAt: target(minutes.respondMinutes),
    attendDueAt: target(minutes.attendMinutes),
    fixDueAt: target(minutes.fixMinutes),
  };

  await db.job.update({ where: { id: jobId }, data: targets });

  return targets;
}

export interface SlaReportRow {
  jobId: string;
  reference: string;
  priority: JobPriority;
  respond: SlaState;
  attend: SlaState;
  fix: SlaState;
  /** Coverage minutes consumed so far, excluding stopped time. */
  elapsedMinutes: number;
  /** Reasons the clock has been stopped, so a disputed breach can be explained. */
  clockStopReasons: string[];
}

/**
 * SLA attainment for a set of jobs.
 *
 * Reports the clock-stop reasons alongside the verdict: a client disputing a breach will
 * ask why, and "awaiting your access, three working days" has to be in the report rather
 * than in somebody's inbox.
 */
export async function slaReport(
  db: TenantDb,
  orgId: string,
  where: { contractId?: string; clientId?: string; siteId?: string; from?: Date; to?: Date } = {},
  now: Date = new Date(),
): Promise<SlaReportRow[]> {
  const jobs = await db.job.findMany({
    where: {
      orgId,
      ...(where.contractId ? { contractId: where.contractId } : {}),
      ...(where.clientId ? { clientId: where.clientId } : {}),
      ...(where.siteId ? { siteId: where.siteId } : {}),
      ...(where.from || where.to
        ? { slaStartAt: { ...(where.from ? { gte: where.from } : {}), ...(where.to ? { lte: where.to } : {}) } }
        : {}),
    },
    select: {
      id: true, reference: true, priority: true, contractId: true, slaStartAt: true,
      respondDueAt: true, attendDueAt: true, fixDueAt: true,
      respondedAt: true, attendedAt: true, fixedAt: true, completedAt: true,
      clockStops: { select: { startedAt: true, endedAt: true, reason: true } },
    },
    orderBy: { slaStartAt: 'desc' },
  });

  // One calendar and service level per contract, not per job.
  const contractIds = [...new Set(jobs.map((j) => j.contractId).filter((id): id is string => !!id))];
  const calendars = new Map(
    await Promise.all(
      contractIds.map(async (id) => [id, await loadCoverageCalendar(db, orgId, id)] as const),
    ),
  );
  const levels = new Map(
    await Promise.all(
      jobs.map(async (j) => [
        `${j.contractId ?? '-'}:${j.priority}`,
        await loadServiceLevel(db, orgId, j.contractId, j.priority),
      ] as const),
    ),
  );

  return jobs.map((job) => {
    const calendar = job.contractId ? calendars.get(job.contractId)! : undefined;
    const minutes = levels.get(`${job.contractId ?? '-'}:${job.priority}`)!;
    const measuredTo = job.fixedAt ?? job.completedAt ?? now;

    return {
      jobId: job.id,
      reference: job.reference,
      priority: job.priority,
      respond: slaState(job.respondDueAt, job.respondedAt, now, minutes.respondMinutes ?? undefined),
      attend: slaState(job.attendDueAt, job.attendedAt, now, minutes.attendMinutes ?? undefined),
      fix: slaState(job.fixDueAt, job.fixedAt, now, minutes.fixMinutes ?? undefined),
      elapsedMinutes: calendar
        ? elapsedCoverageMinutes(calendar, job.slaStartAt, measuredTo, job.clockStops)
        : Math.max(0, Math.floor((measuredTo.getTime() - job.slaStartAt.getTime()) / 60_000)),
      clockStopReasons: [...new Set(job.clockStops.map((s) => s.reason))],
    };
  });
}

/** Attainment percentages for a contract, as a client's monthly report states them. */
export function summariseAttainment(rows: readonly SlaReportRow[]) {
  const count = (pick: (r: SlaReportRow) => SlaState, states: SlaState[]) =>
    rows.filter((r) => states.includes(pick(r))).length;

  const pct = (met: number, total: number) => (total === 0 ? null : Math.round((met / total) * 1000) / 10);

  const measured = (pick: (r: SlaReportRow) => SlaState) =>
    rows.filter((r) => pick(r) === 'MET' || pick(r) === 'BREACHED').length;

  return {
    jobs: rows.length,
    respond: pct(count((r) => r.respond, ['MET']), measured((r) => r.respond)),
    attend: pct(count((r) => r.attend, ['MET']), measured((r) => r.attend)),
    fix: pct(count((r) => r.fix, ['MET']), measured((r) => r.fix)),
    breaches: rows.filter((r) => [r.respond, r.attend, r.fix].includes('BREACHED')).length,
    atRisk: rows.filter((r) => [r.respond, r.attend, r.fix].includes('AT_RISK')).length,
  };
}
