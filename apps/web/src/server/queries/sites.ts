import 'server-only';
import { ppmState, toDateOnly, type PpmState } from '@cafm/domain/ppm';
import type { JobStatus } from '../../../generated/prisma/enums';
import type { TenantDb } from '../db';
import type { RequestContext } from '../auth';

/**
 * Sites and the estate under them.
 *
 * A CLIENT membership may only see its own sites; every other role sees the tenant's.
 * `visibilityFilter` is shaped for jobs, so site narrowing is spelled out here rather than
 * bent to fit — the one it would produce for an ENGINEER ("sites with a visit assigned to
 * me") is not what a site list means.
 */
function siteScope(ctx: RequestContext) {
  if (ctx.role === 'CLIENT') {
    return { clientId: ctx.clientId ?? '00000000-0000-0000-0000-000000000000' };
  }
  return {};
}

export interface SiteListRow {
  id: string;
  name: string;
  reference: string | null;
  clientName: string;
  addressLine1: string;
  city: string | null;
  postcode: string;
  assetCount: number;
  openJobCount: number;
}

const OPEN_STATUSES: JobStatus[] = [
  'OPEN', 'ACKNOWLEDGED', 'SCHEDULED', 'IN_PROGRESS', 'ON_HOLD',
];

export async function listSites(
  db: TenantDb,
  ctx: RequestContext,
  search?: string,
): Promise<SiteListRow[]> {
  const sites = await db.site.findMany({
    where: {
      orgId: ctx.orgId,
      archivedAt: null,
      ...siteScope(ctx),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' as const } },
              { postcode: { contains: search, mode: 'insensitive' as const } },
              { city: { contains: search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    },
    select: {
      id: true, name: true, reference: true, addressLine1: true, city: true, postcode: true,
      client: { select: { name: true } },
      _count: { select: { assets: true } },
      jobs: { where: { status: { in: OPEN_STATUSES } }, select: { id: true } },
    },
    orderBy: [{ client: { name: 'asc' } }, { name: 'asc' }],
    take: 200,
  });

  return sites.map((site) => ({
    id: site.id,
    name: site.name,
    reference: site.reference,
    clientName: site.client.name,
    addressLine1: site.addressLine1,
    city: site.city,
    postcode: site.postcode,
    assetCount: site._count.assets,
    openJobCount: site.jobs.length,
  }));
}

export interface SiteDetail {
  id: string;
  name: string;
  reference: string | null;
  clientName: string;
  address: string[];
  postcode: string;
  accessNotes: string | null;
  assets: {
    id: string;
    name: string;
    assetTag: string | null;
    categoryCode: string;
    locationNote: string | null;
    /// 1 (as new) to 5 (end of life).
    conditionGrade: number | null;
    criticality: string;
    isStatutory: boolean;
  }[];
  openJobs: {
    id: string;
    reference: string;
    title: string;
    priority: string;
    status: string;
    fixDueAt: Date | null;
  }[];
  ppm: {
    id: string;
    name: string;
    frequency: string;
    nextDueOn: Date | null;
    lastCompletedOn: Date | null;
    state: PpmState | null;
  }[];
}

export async function getSiteDetail(
  db: TenantDb,
  ctx: RequestContext,
  siteId: string,
  today: Date = new Date(),
): Promise<SiteDetail | null> {
  const site = await db.site.findFirst({
    where: { id: siteId, orgId: ctx.orgId, archivedAt: null, ...siteScope(ctx) },
    select: {
      id: true, name: true, reference: true, accessNotes: true,
      addressLine1: true, addressLine2: true, city: true, postcode: true,
      client: { select: { name: true } },
      assets: {
        where: { archivedAt: null },
        select: {
          id: true, name: true, assetTag: true, categoryCode: true,
          locationNote: true, conditionGrade: true, criticality: true, isStatutory: true,
        },
        orderBy: [{ categoryCode: 'asc' }, { name: 'asc' }],
        take: 500,
      },
      jobs: {
        where: { status: { in: OPEN_STATUSES } },
        select: {
          id: true, reference: true, title: true, priority: true, status: true, fixDueAt: true,
        },
        orderBy: [{ fixDueAt: { sort: 'asc', nulls: 'last' } }],
        take: 50,
      },
      ppmSchedules: {
        where: { isActive: true },
        select: {
          id: true, frequency: true, nextDueOn: true, lastCompletedOn: true,
          toleranceDays: true,
          regime: { select: { name: true, code: true } },
        },
        orderBy: [{ nextDueOn: { sort: 'asc', nulls: 'last' } }],
        take: 100,
      },
    },
  });

  if (!site) return null;

  return {
    id: site.id,
    name: site.name,
    reference: site.reference,
    clientName: site.client.name,
    address: [site.addressLine1, site.addressLine2, site.city].filter(
      (line): line is string => Boolean(line),
    ),
    postcode: site.postcode,
    accessNotes: site.accessNotes,
    assets: site.assets,
    openJobs: site.jobs,
    ppm: site.ppmSchedules.map((schedule) => ({
      id: schedule.id,
      name: schedule.regime.name,
      frequency: schedule.frequency,
      nextDueOn: schedule.nextDueOn,
      lastCompletedOn: schedule.lastCompletedOn,
      // `lastCompletedOn` is the *previous* occurrence, so it is deliberately not passed
      // as `completedOn`: a schedule completed last month is not "completed", it is due
      // again. The question this answers is where the next occurrence stands today.
      state: schedule.nextDueOn
        ? ppmState(toDateOnly(schedule.nextDueOn), null, schedule.toleranceDays, toDateOnly(today))
        : null,
    })),
  };
}
