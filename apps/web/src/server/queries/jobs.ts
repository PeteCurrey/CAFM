import { corroborateArrival, type ArrivalVerdict } from '@cafm/domain/geo';
import { slaState, type SlaState } from '@cafm/domain/coverage';
import type { JobPriority, JobStatus, JobType } from '../../../generated/prisma/enums';
import type { Prisma } from '../../../generated/prisma/client';
import type { TenantDb } from '../db';
import type { RequestContext } from '../auth';
import { visibilityFilter } from '../auth';

/**
 * Read models for the office.
 *
 * Queries return flat DTOs, never Prisma rows: a page should not be able to reach a
 * relation that was not authorised, and a client component should not receive fields the
 * caller cannot see. Role narrowing is composed in here, once, rather than remembered at
 * each call site.
 */

export interface JobListFilters {
  status?: JobStatus[];
  priority?: JobPriority[];
  type?: JobType[];
  clientId?: string;
  siteId?: string;
  contractId?: string;
  search?: string;
  /** Only jobs whose SLA is breached or within the last fifth of its target. */
  atRiskOnly?: boolean;
  page?: number;
  pageSize?: number;
}

export interface JobListRow {
  id: string;
  reference: string;
  title: string;
  status: JobStatus;
  priority: JobPriority;
  type: JobType;
  clientName: string;
  siteName: string;
  sitePostcode: string;
  slaStartAt: Date;
  attendDueAt: Date | null;
  fixDueAt: Date | null;
  attendState: SlaState;
  fixState: SlaState;
  /** The tightest deadline still outstanding; what the list sorts on. */
  nextDueAt: Date | null;
  visitCount: number;
  nextVisitAt: Date | null;
  engineerNames: string[];
  isOnHold: boolean;
}

export interface JobListResult {
  rows: JobListRow[];
  total: number;
  page: number;
  pageSize: number;
}

const OPEN_STATUSES: JobStatus[] = [
  'OPEN', 'ACKNOWLEDGED', 'SCHEDULED', 'IN_PROGRESS', 'ON_HOLD',
];

export async function listJobs(
  db: TenantDb,
  ctx: RequestContext,
  filters: JobListFilters = {},
  now: Date = new Date(),
): Promise<JobListResult> {
  const page = Math.max(1, filters.page ?? 1);
  const pageSize = Math.min(200, Math.max(10, filters.pageSize ?? 50));

  const where: Prisma.JobWhereInput = {
    orgId: ctx.orgId,
    ...visibilityFilter(ctx),
    ...(filters.status?.length ? { status: { in: filters.status } } : {}),
    ...(filters.priority?.length ? { priority: { in: filters.priority } } : {}),
    ...(filters.type?.length ? { type: { in: filters.type } } : {}),
    ...(filters.clientId ? { clientId: filters.clientId } : {}),
    ...(filters.siteId ? { siteId: filters.siteId } : {}),
    ...(filters.contractId ? { contractId: filters.contractId } : {}),
    ...(filters.search
      ? {
          OR: [
            { reference: { contains: filters.search, mode: 'insensitive' } },
            { title: { contains: filters.search, mode: 'insensitive' } },
            { site: { name: { contains: filters.search, mode: 'insensitive' } } },
            { client: { name: { contains: filters.search, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };

  const [jobs, total] = await Promise.all([
    db.job.findMany({
      where,
      select: {
        id: true, reference: true, title: true, status: true, priority: true, type: true,
        contractId: true,
        slaStartAt: true, attendDueAt: true, fixDueAt: true, attendedAt: true, fixedAt: true,
        client: { select: { name: true } },
        site: { select: { name: true, postcode: true } },
        _count: { select: { visits: true } },
        visits: {
          where: { status: { in: ['PLANNED', 'DISPATCHED', 'TRAVELLING', 'ON_SITE'] } },
          select: {
            plannedStartAt: true,
            assignments: {
              select: {
                user: { select: { name: true } },
                subcontractor: { select: { name: true } },
              },
            },
          },
          orderBy: { plannedStartAt: 'asc' },
          take: 1,
        },
      },
      // Live work first, then the soonest deadline: the board's job is to show what is
      // about to go wrong, and a job that was fixed last week never is. `fixedAt` nulls
      // first puts everything still outstanding above everything closed.
      orderBy: [
        { fixedAt: { sort: 'asc', nulls: 'first' } },
        { fixDueAt: { sort: 'asc', nulls: 'last' } },
        { slaStartAt: 'desc' },
      ],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.job.count({ where }),
  ]);

  // Service levels for the contracts on this page, so "at risk" can mean what it says.
  // `slaState` needs the size of the window to know when the last fifth of it has been
  // reached; without it every unmet deadline reads as simply on time until it breaches,
  // which is precisely the warning a dispatcher needs and would never get.
  const targets = await loadTargetMinutes(db, ctx, jobs);

  const rows = jobs.map((job): JobListRow => {
    const nextVisit = job.visits[0];
    const target = targets.get(`${job.contractId ?? ''}:${job.priority}`);
    const attendState = slaState(job.attendDueAt, job.attendedAt, now, target?.attendMinutes ?? undefined);
    const fixState = slaState(job.fixDueAt, job.fixedAt, now, target?.fixMinutes ?? undefined);

    const outstanding = [
      job.attendedAt ? null : job.attendDueAt,
      job.fixedAt ? null : job.fixDueAt,
    ].filter((d): d is Date => !!d);

    return {
      id: job.id,
      reference: job.reference,
      title: job.title,
      status: job.status,
      priority: job.priority,
      type: job.type,
      clientName: job.client.name,
      siteName: job.site.name,
      sitePostcode: job.site.postcode,
      slaStartAt: job.slaStartAt,
      attendDueAt: job.attendDueAt,
      fixDueAt: job.fixDueAt,
      attendState,
      fixState,
      nextDueAt: outstanding.length
        ? new Date(Math.min(...outstanding.map((d) => d.getTime())))
        : null,
      visitCount: job._count.visits,
      nextVisitAt: nextVisit?.plannedStartAt ?? null,
      engineerNames: (nextVisit?.assignments ?? [])
        .map((a) => a.user?.name ?? a.subcontractor?.name)
        .filter((n): n is string => !!n),
      isOnHold: job.status === 'ON_HOLD',
    };
  });

  // Filtering on SLA state has to happen after it is computed. Applied to the page rather
  // than the whole table, which is honest about what it is: a view filter, not a query.
  const filtered = filters.atRiskOnly
    ? rows.filter((r) =>
        [r.attendState, r.fixState].some((s) => s === 'BREACHED' || s === 'AT_RISK'),
      )
    : rows;

  return { rows: filtered, total, page, pageSize };
}

/** Counts for the list's filter chips. One query, grouped, rather than one per status. */
interface TargetMinutes {
  respondMinutes: number | null;
  attendMinutes: number | null;
  fixMinutes: number | null;
}

/**
 * The contractual windows for the jobs on one page, keyed `contractId:priority`.
 *
 * One query for the whole page rather than one per row; jobs without a contract simply
 * have no entry, and the state falls back to on-time-until-breached.
 */
async function loadTargetMinutes(
  db: TenantDb,
  ctx: RequestContext,
  jobs: readonly { contractId: string | null }[],
): Promise<Map<string, TargetMinutes>> {
  const contractIds = [...new Set(jobs.map((j) => j.contractId).filter((id): id is string => !!id))];
  if (contractIds.length === 0) return new Map();

  const levels = await db.serviceLevel.findMany({
    where: { orgId: ctx.orgId, contractId: { in: contractIds } },
    select: {
      contractId: true, priority: true,
      respondMinutes: true, attendMinutes: true, fixMinutes: true,
    },
  });

  return new Map(
    levels.map((level) => [
      `${level.contractId}:${level.priority}`,
      {
        respondMinutes: level.respondMinutes,
        attendMinutes: level.attendMinutes,
        fixMinutes: level.fixMinutes,
      },
    ]),
  );
}

export async function jobStatusCounts(
  db: TenantDb,
  ctx: RequestContext,
): Promise<Record<string, number> & { openTotal: number }> {
  const grouped = await db.job.groupBy({
    by: ['status'],
    where: { orgId: ctx.orgId, ...visibilityFilter(ctx) },
    _count: { _all: true },
  });

  const counts = Object.fromEntries(grouped.map((g) => [g.status, g._count._all]));
  const openTotal = OPEN_STATUSES.reduce((total, s) => total + (counts[s] ?? 0), 0);

  return { ...counts, openTotal };
}

export interface JobDetail {
  id: string;
  reference: string;
  title: string;
  description: string | null;
  status: JobStatus;
  priority: JobPriority;
  type: JobType;
  client: { id: string; name: string };
  site: { id: string; name: string; addressLine1: string; postcode: string; accessNotes: string | null };
  contract: { id: string; reference: string; name: string } | null;
  asset: { id: string; name: string; assetTag: string | null; categoryCode: string } | null;
  sla: {
    startAt: Date;
    respondDueAt: Date | null; respondedAt: Date | null; respondState: SlaState;
    attendDueAt: Date | null; attendedAt: Date | null; attendState: SlaState;
    fixDueAt: Date | null; fixedAt: Date | null; fixState: SlaState;
    stops: { reason: string; note: string | null; startedAt: Date; endedAt: Date | null }[];
  };
  visits: {
    id: string;
    sequence: number;
    status: string;
    plannedStartAt: Date | null;
    travelStartedAt: Date | null;
    arrivedAt: Date | null;
    departedAt: Date | null;
    outcome: string | null;
    outcomeNotes: string | null;
    recommendation: string | null;
    signedByName: string | null;
    signedByRole: string | null;
    signedAt: Date | null;
    /** The signature image, for the download route. Null where nobody signed. */
    signatureEvidenceId: string | null;
    /**
     * What the arrival position, if there was one, says about the arrival.
     *
     * A verdict and not the raw coordinates: the office needs to know whether the
     * attendance stands up, and `corroborateArrival` is the one place that decides it,
     * so handing a page two numbers to compare itself would be a second implementation
     * of the rule. ADR 0008 is explicit that this never gates anything — it is read by
     * a person, in a dispute, beside the signature.
     */
    arrival: ArrivalVerdict;
    /** The OS's own word that the position came from a mock provider. Rarely true. */
    arrivalMocked: boolean | null;
    attendees: string[];
    taskCount: number;
    completedTaskCount: number;
  }[];
  activity: { action: string; actorName: string | null; actorKind: string; occurredAt: Date }[];
}

export async function getJobDetail(
  db: TenantDb,
  ctx: RequestContext,
  jobId: string,
  now: Date = new Date(),
): Promise<JobDetail | null> {
  const job = await db.job.findFirst({
    where: { id: jobId, orgId: ctx.orgId, ...visibilityFilter(ctx) },
    select: {
      id: true, reference: true, title: true, description: true, status: true,
      priority: true, type: true, slaStartAt: true,
      respondDueAt: true, respondedAt: true,
      attendDueAt: true, attendedAt: true,
      fixDueAt: true, fixedAt: true,
      client: { select: { id: true, name: true } },
      site: {
        select: {
          id: true, name: true, addressLine1: true, postcode: true, accessNotes: true,
          latitude: true, longitude: true,
        },
      },
      contract: { select: { id: true, reference: true, name: true } },
      asset: { select: { id: true, name: true, assetTag: true, categoryCode: true } },
      clockStops: {
        select: { reason: true, note: true, startedAt: true, endedAt: true },
        orderBy: { startedAt: 'asc' },
      },
      visits: {
        select: {
          id: true, sequence: true, status: true, plannedStartAt: true,
          travelStartedAt: true, arrivedAt: true, departedAt: true,
          outcome: true, outcomeNotes: true, recommendation: true,
          signedByName: true, signedByRole: true, signedAt: true,
          signatureEvidenceId: true,
          arrivalLatitude: true, arrivalLongitude: true,
          arrivalAccuracyM: true, arrivalMocked: true,
          assignments: {
            select: {
              user: { select: { name: true } },
              subcontractor: { select: { name: true } },
            },
          },
          tasks: { select: { status: true } },
        },
        orderBy: { sequence: 'asc' },
      },
    },
  });

  if (!job) return null;

  // The audit trail is the activity feed. Only roles that may read it get one.
  const activity =
    ctx.role === 'OWNER' || ctx.role === 'ADMIN' || ctx.role === 'AUDITOR'
      ? await db.auditEvent.findMany({
          where: { orgId: ctx.orgId, entityId: { in: [job.id, ...job.visits.map((v) => v.id)] } },
          select: {
            action: true, actorKind: true, occurredAt: true,
            actor: { select: { name: true } },
          },
          orderBy: { occurredAt: 'desc' },
          take: 50,
        })
      : [];

  const target = (
    await loadTargetMinutes(db, ctx, [{ contractId: job.contract?.id ?? null }])
  ).get(`${job.contract?.id ?? ''}:${job.priority}`);

  return {
    id: job.id,
    reference: job.reference,
    title: job.title,
    description: job.description,
    status: job.status,
    priority: job.priority,
    type: job.type,
    client: job.client,
    site: job.site,
    contract: job.contract,
    asset: job.asset,
    sla: {
      startAt: job.slaStartAt,
      respondDueAt: job.respondDueAt,
      respondedAt: job.respondedAt,
      respondState: slaState(job.respondDueAt, job.respondedAt, now, target?.respondMinutes ?? undefined),
      attendDueAt: job.attendDueAt,
      attendedAt: job.attendedAt,
      attendState: slaState(job.attendDueAt, job.attendedAt, now, target?.attendMinutes ?? undefined),
      fixDueAt: job.fixDueAt,
      fixedAt: job.fixedAt,
      fixState: slaState(job.fixDueAt, job.fixedAt, now, target?.fixMinutes ?? undefined),
      stops: job.clockStops,
    },
    visits: job.visits.map((v) => ({
      id: v.id,
      sequence: v.sequence,
      status: v.status,
      plannedStartAt: v.plannedStartAt,
      travelStartedAt: v.travelStartedAt,
      arrivedAt: v.arrivedAt,
      departedAt: v.departedAt,
      outcome: v.outcome,
      outcomeNotes: v.outcomeNotes,
      recommendation: v.recommendation,
      signedByName: v.signedByName,
      signedByRole: v.signedByRole,
      signedAt: v.signedAt,
      signatureEvidenceId: v.signatureEvidenceId,
      arrival: corroborateArrival({
        fix:
          v.arrivalLatitude === null || v.arrivalLongitude === null
            ? null
            : { latitude: v.arrivalLatitude, longitude: v.arrivalLongitude },
        accuracyM: v.arrivalAccuracyM,
        site:
          job.site.latitude === null || job.site.longitude === null
            ? null
            : { latitude: job.site.latitude, longitude: job.site.longitude },
      }),
      arrivalMocked: v.arrivalMocked,
      attendees: v.assignments
        .map((a) => a.user?.name ?? a.subcontractor?.name)
        .filter((n): n is string => !!n),
      taskCount: v.tasks.length,
      completedTaskCount: v.tasks.filter((t) => t.status === 'COMPLETED').length,
    })),
    activity: activity.map((a) => ({
      action: a.action,
      actorName: a.actor?.name ?? null,
      actorKind: a.actorKind,
      occurredAt: a.occurredAt,
    })),
  };
}
