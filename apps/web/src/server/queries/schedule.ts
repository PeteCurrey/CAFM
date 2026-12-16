import 'server-only';
import { slaState, type SlaState } from '@cafm/domain/coverage';
import type { TenantDb } from '../db';
import type { RequestContext } from '../auth';
import { visibilityFilter } from '../auth';

/**
 * The dispatch board's read model.
 *
 * One query for the day's visits and one for the resources they could be moved to. The
 * board is a planning surface, so it shows unassigned work beside assigned work: a visit
 * with nobody on it is the thing a dispatcher is there to fix, and hiding it in a filter
 * is how it gets missed.
 */

export interface BoardVisit {
  id: string;
  jobId: string;
  jobReference: string;
  jobTitle: string;
  priority: string;
  status: string;
  plannedStartAt: Date | null;
  plannedEndAt: Date | null;
  arrivedAt: Date | null;
  departedAt: Date | null;
  siteName: string;
  sitePostcode: string;
  clientName: string;
  /** User ids on the visit; a visit may carry more than one attendee. */
  userIds: string[];
  subcontractorIds: string[];
  attendees: string[];
  fixDueAt: Date | null;
  fixState: SlaState;
}

export interface BoardResource {
  id: string;
  name: string;
  kind: 'USER' | 'SUBCONTRACTOR';
}

export interface BoardDay {
  /** Start and end of the window, as instants. */
  from: Date;
  to: Date;
  visits: BoardVisit[];
  resources: BoardResource[];
  /** Visits in the window with nobody assigned. */
  unassigned: BoardVisit[];
}

export async function loadBoard(
  db: TenantDb,
  ctx: RequestContext,
  from: Date,
  to: Date,
  now: Date = new Date(),
): Promise<BoardDay> {
  const visits = await db.visit.findMany({
    where: {
      orgId: ctx.orgId,
      status: { not: 'ABORTED' },
      // A visit belongs on the day it is planned for; one that has started but was never
      // planned (an engineer picked it up) belongs on the day they arrived.
      OR: [
        { plannedStartAt: { gte: from, lt: to } },
        { AND: [{ plannedStartAt: null }, { arrivedAt: { gte: from, lt: to } }] },
      ],
      job: visibilityFilter(ctx),
    },
    select: {
      id: true, jobId: true, status: true,
      plannedStartAt: true, plannedEndAt: true, arrivedAt: true, departedAt: true,
      job: {
        select: {
          reference: true, title: true, priority: true, fixDueAt: true, fixedAt: true,
          site: { select: { name: true, postcode: true } },
          client: { select: { name: true } },
        },
      },
      assignments: {
        select: {
          userId: true,
          subcontractorId: true,
          user: { select: { name: true, email: true } },
          subcontractor: { select: { name: true } },
        },
      },
    },
    orderBy: [{ plannedStartAt: { sort: 'asc', nulls: 'last' } }],
  });

  const rows: BoardVisit[] = visits.map((visit) => ({
    id: visit.id,
    jobId: visit.jobId,
    jobReference: visit.job.reference,
    jobTitle: visit.job.title,
    priority: visit.job.priority,
    status: visit.status,
    plannedStartAt: visit.plannedStartAt,
    plannedEndAt: visit.plannedEndAt,
    arrivedAt: visit.arrivedAt,
    departedAt: visit.departedAt,
    siteName: visit.job.site.name,
    sitePostcode: visit.job.site.postcode,
    clientName: visit.job.client.name,
    userIds: visit.assignments.flatMap((a) => (a.userId ? [a.userId] : [])),
    subcontractorIds: visit.assignments.flatMap((a) => (a.subcontractorId ? [a.subcontractorId] : [])),
    attendees: visit.assignments.map(
      (a) => a.user?.name ?? a.user?.email ?? a.subcontractor?.name ?? 'unknown',
    ),
    fixDueAt: visit.job.fixDueAt,
    fixState: slaState(visit.job.fixDueAt, visit.job.fixedAt, now),
  }));

  // Who could take the work: active ENGINEER memberships and approved subcontractors.
  // Office roles are deliberately excluded — a dispatcher is not a resource, and a board
  // row for one is a row that is always empty. Competency and insurance are checked at
  // assignment time by the service, not here: the board offers, the service refuses.
  const [users, subcontractors] = await Promise.all([
    db.membership.findMany({
      where: { orgId: ctx.orgId, isActive: true, role: 'ENGINEER' },
      select: { userId: true, user: { select: { name: true, email: true } } },
      orderBy: { user: { name: 'asc' } },
    }),
    db.subcontractor.findMany({
      where: { orgId: ctx.orgId, archivedAt: null },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
  ]);

  const resources: BoardResource[] = [
    ...users.map((m) => ({
      id: m.userId,
      name: m.user.name ?? m.user.email,
      kind: 'USER' as const,
    })),
    ...subcontractors.map((s) => ({ id: s.id, name: s.name, kind: 'SUBCONTRACTOR' as const })),
  ];

  return {
    from,
    to,
    visits: rows,
    resources,
    unassigned: rows.filter((v) => v.userIds.length === 0 && v.subcontractorIds.length === 0),
  };
}

/** Jobs with no visit at all — what the board exists to clear. */
export async function unscheduledJobs(db: TenantDb, ctx: RequestContext, now: Date = new Date()) {
  const jobs = await db.job.findMany({
    where: {
      orgId: ctx.orgId,
      status: { in: ['OPEN', 'ACKNOWLEDGED'] },
      visits: { none: {} },
      ...visibilityFilter(ctx),
    },
    select: {
      id: true, reference: true, title: true, priority: true,
      fixDueAt: true, fixedAt: true,
      site: { select: { name: true, postcode: true } },
      client: { select: { name: true } },
    },
    orderBy: [{ fixDueAt: { sort: 'asc', nulls: 'last' } }],
    take: 50,
  });

  return jobs.map((job) => ({
    id: job.id,
    reference: job.reference,
    title: job.title,
    priority: job.priority,
    siteName: job.site.name,
    sitePostcode: job.site.postcode,
    clientName: job.client.name,
    fixDueAt: job.fixDueAt,
    fixState: slaState(job.fixDueAt, job.fixedAt, now),
  }));
}
