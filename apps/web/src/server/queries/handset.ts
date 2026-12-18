import type {
  HandsetAsset,
  HandsetPull,
  HandsetVisit,
} from '@cafm/domain/handset';
import type {
  AssetIdentifierKind,
  AssetStatus,
  Criticality,
  JobPriority,
  JobStatus,
  JobType,
  TaskStatus,
  VisitOutcome,
  VisitStatus,
} from '../../../generated/prisma/enums';
import type { Prisma } from '../../../generated/prisma/client';
import type { TenantDb } from '../db';
import type { RequestContext } from '../auth';
import { assignedVisitFilter } from '../auth';

/**
 * What a handset may download, and how it knows what to throw away.
 *
 * The office read models answer "what should this screen show now". This one answers a
 * harder question: "what must this device still be able to do with no signal at all".
 * The difference drives every decision below.
 *
 * The shapes it returns are defined in `@cafm/domain/handset`, because the device
 * compiles them too. Returning that contract rather than a local interface is what makes
 * a schema change visible: Prisma's enums are assigned into the contract's string unions,
 * so adding a `VisitStatus` and forgetting the handset fails to compile here.
 *
 * Deliberately absent: anything commercial. No rates, no cost lines, no margin, no
 * invoice state. An engineer does not need them to do the work, `cost.read` is withheld
 * from the role for exactly that reason, and a handset is the single most likely device
 * in the estate to be lost in a plant room. The cache should not be worth stealing.
 */

/** How far ahead a device caches. Beyond this is planning, not work. */
const HORIZON_DAYS = 14;

/**
 * How long a finished visit stays on the device.
 *
 * An engineer who closed a job at 17:00 may still need to show what they recorded, and a
 * failed upload has to stay visible until it lands. Two days covers a weekend edge.
 */
const KEEP_FINISHED_DAYS = 2;

/**
 * Subtracted from the returned watermark, so consecutive pulls overlap.
 *
 * `updatedAt` is stamped when a row is written, not when its transaction commits. A row
 * written at 10:00:00.1 inside a transaction that commits at 10:00:02 is invisible to a
 * pull at 10:00:01 and carries a timestamp *before* that pull's watermark, so a strict
 * `updatedAt > watermark` would never send it again. It would be lost from the device
 * permanently.
 *
 * Overlapping instead re-sends a handful of rows per pull. The cache is keyed by id and
 * applies by upsert, so a duplicate costs bytes; a gap costs an engineer the instruction
 * that told them the panel is live.
 */
const OVERLAP_MS = 5_000;

/**
 * Most visits one pull will detail.
 *
 * Reached only if a dispatcher has assigned someone an implausible fortnight. See
 * `truncated` for what happens then.
 */
const MAX_VISITS = 500;

export interface HandsetPullOptions {
  /** The previous `syncedAt`. Absent for a first pull, or after a cache wipe. */
  since?: Date | null;
  /**
   * The window's "now" — how far ahead to cache, and how long to keep finished work.
   *
   * Injected so tests do not depend on the wall clock. Note that this does *not* set the
   * watermark: see `syncedAt` below for why that one comes from elsewhere.
   */
  now?: Date;
}

export async function pullAssignedWork(
  db: TenantDb,
  ctx: RequestContext,
  options: HandsetPullOptions = {},
): Promise<HandsetPull> {
  const now = options.now ?? new Date();
  const since = options.since ?? null;

  // The watermark is read from the database, not from this process.
  //
  // Every `updatedAt` it will be compared against was stamped by Postgres, so the two
  // must come from the same clock. An app server running a few seconds fast would
  // otherwise hand back a watermark in the database's future, and every row written in
  // that gap would be older than the next pull's `since` — gone from the device for
  // good. The window above can afford the app clock because it is measured in days; a
  // watermark cannot.
  const [clock] = await db.$queryRaw<{ now: Date }[]>`SELECT now() AS now`;
  const readAt = clock?.now ?? now;

  const scope = inScope(ctx, now);

  // The manifest and the detail must agree exactly, or the device deletes live work: it
  // trusts `visitIds` to be complete. Both start from `scope`; only the detail narrows
  // further, by what has changed.
  const inScopeIds = await db.visit.findMany({
    where: scope,
    select: { id: true },
  });

  const rows = await db.visit.findMany({
    where: since ? { AND: [scope, changedSince(since)] } : scope,
    orderBy: [{ plannedStartAt: 'asc' }, { sequence: 'asc' }],
    take: MAX_VISITS + 1,
    include: {
      job: {
        include: {
          site: { include: { client: { select: { name: true } } } },
          asset: { include: { identifiers: { where: { archivedAt: null } } } },
        },
      },
      tasks: {
        orderBy: { sequence: 'asc' },
        include: {
          requiredSkill: { select: { name: true } },
          asset: { include: { identifiers: { where: { archivedAt: null } } } },
          _count: { select: { evidence: true } },
        },
      },
      // A count, never the files. See `HandsetVisit.evidenceCount`.
      _count: { select: { evidence: true } },
    },
  });

  const truncated = rows.length > MAX_VISITS;
  const visits = truncated ? rows.slice(0, MAX_VISITS) : rows;

  return {
    // Held back on truncation: advancing past work we did not send would strand it.
    syncedAt: (truncated && since
      ? since
      : new Date(readAt.getTime() - OVERLAP_MS)
    ).toISOString(),
    since: since ? since.toISOString() : null,
    visitIds: inScopeIds.map((row) => row.id),
    visits: visits.map(toVisit),
    truncated,
  };
}

/**
 * The visits this caller should be carrying, by assignment and by time.
 *
 * Unfinished work is included whatever its date. A visit planned for last Tuesday that
 * nobody closed is still owed, and dropping it off the device because it is old would
 * hide the one job most likely to be in trouble.
 */
function inScope(ctx: RequestContext, now: Date): Prisma.VisitWhereInput {
  const horizon = new Date(now.getTime() + HORIZON_DAYS * 86_400_000);
  const keepFinishedFrom = new Date(now.getTime() - KEEP_FINISHED_DAYS * 86_400_000);

  return {
    ...assignedVisitFilter(ctx),
    // A cancelled job is not work. It stays in the office read models for the audit
    // trail; it has no business on a handset.
    job: { status: { not: 'CANCELLED' } },
    AND: [
      {
        OR: [
          { status: { notIn: ['COMPLETED', 'ABORTED'] } },
          { departedAt: { gte: keepFinishedFrom } },
        ],
      },
      { OR: [{ plannedStartAt: null }, { plannedStartAt: { lte: horizon } }] },
    ],
  };
}

/**
 * Whether anything the device was told about this visit has moved.
 *
 * A visit's own `updatedAt` is not enough, and the gap is not academic: re-labelling an
 * asset writes `asset_identifier`, touches neither the visit nor the job, and is exactly
 * the change a scan depends on. A device that missed it scans a new barcode against an
 * old `normalisedValue` and silently matches nothing — non-negotiable 11's failure mode,
 * arrived at by omission rather than by a hand-written value.
 *
 * So every table the payload embeds is checked. The cost is a handful of joins over one
 * engineer's fortnight; the alternative is a cache that is quietly wrong.
 */
function changedSince(since: Date): Prisma.VisitWhereInput {
  const changed = { updatedAt: { gte: since } };
  const assetChanged = {
    OR: [changed, { identifiers: { some: { updatedAt: { gte: since } } } }],
  };

  // Evidence is append-only and carries no `updatedAt`, so a photograph arriving is a
  // `createdAt` and nothing else. Without these two clauses the counts would be correct
  // on a first pull and then frozen, which is worse than not sending them: an engineer
  // would see "3 on file" for the rest of the week and conclude the uploads had stopped.
  const evidenceAdded = { evidence: { some: { createdAt: { gte: since } } } };

  return {
    OR: [
      changed,
      { job: changed },
      { job: { site: changed } },
      { job: { asset: assetChanged } },
      { tasks: { some: changed } },
      { tasks: { some: { asset: assetChanged } } },
      evidenceAdded,
      { tasks: { some: evidenceAdded } },
    ],
  };
}

function toVisit(row: {
  id: string;
  sequence: number;
  status: VisitStatus;
  plannedStartAt: Date | null;
  plannedEndAt: Date | null;
  travelStartedAt: Date | null;
  arrivedAt: Date | null;
  arrivalLatitude: number | null;
  arrivalLongitude: number | null;
  arrivalAccuracyM: number | null;
  arrivalMocked: boolean | null;
  departedAt: Date | null;
  outcome: VisitOutcome | null;
  outcomeNotes: string | null;
  recommendation: string | null;
  signedByName: string | null;
  signedByRole: string | null;
  signedAt: Date | null;
  job: {
    id: string;
    reference: string;
    title: string;
    description: string | null;
    type: JobType;
    priority: JobPriority;
    status: JobStatus;
    attendDueAt: Date | null;
    fixDueAt: Date | null;
    site: {
      id: string;
      name: string;
      reference: string | null;
      addressLine1: string;
      addressLine2: string | null;
      city: string | null;
      postcode: string;
      latitude: number | null;
      longitude: number | null;
      accessNotes: string | null;
      client: { name: string };
    };
    asset: AssetRow | null;
  };
  tasks: {
    id: string;
    sequence: number;
    title: string;
    instructions: string | null;
    status: TaskStatus;
    assetId: string | null;
    completedAt: Date | null;
    skippedReason: string | null;
    requiredSkill: { name: string } | null;
    asset: AssetRow | null;
    _count: { evidence: number };
  }[];
  _count: { evidence: number };
}): HandsetVisit {
  const assets = new Map<string, HandsetAsset>();
  for (const asset of [row.job.asset, ...row.tasks.map((task) => task.asset)]) {
    if (asset && !assets.has(asset.id)) assets.set(asset.id, toAsset(asset));
  }

  return {
    id: row.id,
    sequence: row.sequence,
    status: row.status,
    plannedStartAt: iso(row.plannedStartAt),
    plannedEndAt: iso(row.plannedEndAt),
    travelStartedAt: iso(row.travelStartedAt),
    arrivedAt: iso(row.arrivedAt),
    arrivalLatitude: row.arrivalLatitude,
    arrivalLongitude: row.arrivalLongitude,
    arrivalAccuracyM: row.arrivalAccuracyM,
    arrivalMocked: row.arrivalMocked,
    departedAt: iso(row.departedAt),
    outcome: row.outcome,
    outcomeNotes: row.outcomeNotes,
    recommendation: row.recommendation,
    signedByName: row.signedByName,
    signedByRole: row.signedByRole,
    signedAt: iso(row.signedAt),
    job: {
      id: row.job.id,
      reference: row.job.reference,
      title: row.job.title,
      description: row.job.description,
      type: row.job.type,
      priority: row.job.priority,
      status: row.job.status,
      attendDueAt: iso(row.job.attendDueAt),
      fixDueAt: iso(row.job.fixDueAt),
    },
    site: {
      id: row.job.site.id,
      name: row.job.site.name,
      reference: row.job.site.reference,
      addressLine1: row.job.site.addressLine1,
      addressLine2: row.job.site.addressLine2,
      city: row.job.site.city,
      postcode: row.job.site.postcode,
      latitude: row.job.site.latitude,
      longitude: row.job.site.longitude,
      accessNotes: row.job.site.accessNotes,
      clientName: row.job.site.client.name,
    },
    tasks: row.tasks.map((task) => ({
      id: task.id,
      sequence: task.sequence,
      title: task.title,
      instructions: task.instructions,
      status: task.status,
      assetId: task.assetId,
      requiredSkillName: task.requiredSkill?.name ?? null,
      completedAt: iso(task.completedAt),
      skippedReason: task.skippedReason,
      evidenceCount: task._count.evidence,
    })),
    assets: [...assets.values()],
    evidenceCount: row._count.evidence,
  };
}

interface AssetRow {
  id: string;
  name: string;
  assetTag: string | null;
  categoryCode: string;
  make: string | null;
  model: string | null;
  serialNumber: string | null;
  locationNote: string | null;
  criticality: Criticality;
  isStatutory: boolean;
  status: AssetStatus;
  identifiers: {
    kind: AssetIdentifierKind;
    value: string;
    normalisedValue: string;
    isPrimary: boolean;
  }[];
}

function toAsset(row: AssetRow): HandsetAsset {
  return {
    id: row.id,
    name: row.name,
    assetTag: row.assetTag,
    categoryCode: row.categoryCode,
    make: row.make,
    model: row.model,
    serialNumber: row.serialNumber,
    locationNote: row.locationNote,
    criticality: row.criticality,
    isStatutory: row.isStatutory,
    status: row.status,
    identifiers: row.identifiers.map((identifier) => ({
      kind: identifier.kind,
      value: identifier.value,
      normalisedValue: identifier.normalisedValue,
      isPrimary: identifier.isPrimary,
    })),
  };
}

/**
 * Timestamps cross the wire as ISO strings.
 *
 * Non-negotiable 7 keeps dates and instants apart, and everything here is an instant: a
 * visit's planned start is a moment, not a day. JSON has no date type, so the boundary is
 * where the distinction would otherwise be lost.
 */
function iso(at: Date | null): string | null {
  return at ? at.toISOString() : null;
}
