import 'server-only';
import type { EvidenceKind } from '../../../generated/prisma/enums';
import type { Prisma } from '../../../generated/prisma/client';
import type { TenantDb } from '../db';
import type { RequestContext } from '../auth';
import { visibilityFilter } from '../auth';

/**
 * Evidence, for the office.
 *
 * The bytes are not here. This returns what a photograph *is* — when it was taken, by
 * whom, against which visit and task — and the id the download route will serve it
 * under. Pages render metadata and ask for the image separately, which is what lets a
 * job with forty photographs render immediately and fill in.
 */

export interface EvidenceItem {
  id: string;
  kind: EvidenceKind;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  caption: string | null;
  capturedAt: Date | null;
  uploadedAt: Date;
  uploadedByName: string | null;
  visitId: string | null;
  visitSequence: number | null;
  taskId: string | null;
  taskTitle: string | null;
  /** Corroborates attendance where the device sent it. */
  latitude: number | null;
  longitude: number | null;
}

/**
 * Which evidence rows this membership may reach.
 *
 * Narrowed through the job, because that is where visibility is defined: a CLIENT sees
 * its own client's jobs, a SUBCONTRACTOR the ones it was assigned, an ENGINEER the ones
 * they attended. A row can hang off a job, a visit or a task, so all three routes are
 * checked — an evidence row reachable by none of them is not reachable at all.
 *
 * RLS pins the tenant underneath this. Both are needed: row-level security cannot
 * express "the jobs this engineer attended", and this cannot be trusted to be the only
 * `where` in the application.
 */
export function evidenceVisibility(ctx: RequestContext): Prisma.EvidenceWhereInput {
  // The job's own `orgId` is pinned as well as the evidence row's, and it has to be:
  // `visibilityFilter` is `{}` for an office role, and Prisma *drops* an empty relation
  // filter inside an `OR` rather than reading it as "any related row". The `{ job: {} }`
  // disjunct would therefore contribute nothing instead of everything, and every
  // photograph hung directly off a job — the ones the office attaches itself — would
  // silently disappear from the screen. Adding a predicate that is always true of a
  // reachable job keeps all three routes well-formed for every role, and tightens the
  // tenant check rather than weakening it.
  const job = { ...visibilityFilter(ctx), orgId: ctx.orgId };
  return {
    orgId: ctx.orgId,
    OR: [{ job }, { visit: { job } }, { task: { job } }],
  };
}

export async function getJobEvidence(
  db: TenantDb,
  ctx: RequestContext,
  jobId: string,
): Promise<EvidenceItem[]> {
  const rows = await db.evidence.findMany({
    where: {
      AND: [
        evidenceVisibility(ctx),
        { OR: [{ jobId }, { visit: { jobId } }, { task: { jobId } }] },
      ],
    },
    select: {
      id: true, kind: true, filename: true, mimeType: true, sizeBytes: true,
      caption: true, capturedAt: true, createdAt: true,
      capturedLatitude: true, capturedLongitude: true,
      uploadedBy: { select: { name: true } },
      visit: { select: { id: true, sequence: true } },
      task: { select: { id: true, title: true } },
    },
    // Taken-at, falling back to filed-at: the order an engineer worked in, which is the
    // order the photographs make sense in. A handset with no signal files them hours
    // later and out of order relative to another device's.
    orderBy: [{ capturedAt: 'asc' }, { createdAt: 'asc' }],
    take: 200,
  });

  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    filename: row.filename,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    caption: row.caption,
    capturedAt: row.capturedAt,
    uploadedAt: row.createdAt,
    uploadedByName: row.uploadedBy?.name ?? null,
    visitId: row.visit?.id ?? null,
    visitSequence: row.visit?.sequence ?? null,
    taskId: row.task?.id ?? null,
    taskTitle: row.task?.title ?? null,
    latitude: row.capturedLatitude,
    longitude: row.capturedLongitude,
  }));
}

/** Where the bytes are, for the one row this caller is allowed to read. */
export async function getEvidenceFile(
  db: TenantDb,
  ctx: RequestContext,
  evidenceId: string,
): Promise<{ storageKey: string; filename: string; mimeType: string } | null> {
  return db.evidence.findFirst({
    where: { AND: [{ id: evidenceId }, evidenceVisibility(ctx)] },
    select: { storageKey: true, filename: true, mimeType: true },
  });
}
