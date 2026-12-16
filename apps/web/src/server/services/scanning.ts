import {
  IDENTIFIES_ONE_ASSET,
  decodeScan,
  isPlausibleIdentifier,
  normaliseIdentifier,
  type CandidateSource,
  type IdentifierKind,
  type RawScan,
} from '@cafm/domain/scanning';
import type { AssetIdentifierKind, AssetStatus, Criticality } from '../../../generated/prisma/enums';
import type { TenantDb } from '../db';
import type { RequestContext } from '../auth';
import { recordAudit } from '../audit';
import { DomainError } from './jobs';

/**
 * Turning a scan into an asset.
 *
 * The engineer pulls the trigger once and waits. In a basement plant room on one bar of
 * signal that wait is the whole experience, so resolution is **one** database round trip
 * however many ways the scanned string could be read — the candidates from
 * `decodeScan` are resolved together and ranked in memory, never queried one by one.
 *
 * The answer is deliberately not a single asset. A product code shared by fifty identical
 * fan-coil units is a real scan with a real ambiguity, and the honest response is to ask
 * which one rather than to pick the first row and send an engineer to the wrong floor.
 */

export interface ScannedAsset {
  id: string;
  name: string;
  assetTag: string | null;
  categoryCode: string;
  status: AssetStatus;
  criticality: Criticality;
  isStatutory: boolean;
  siteId: string;
  siteName: string;
  buildingName: string | null;
  spaceName: string | null;
  locationNote: string | null;
  /** Set where the asset itself has been archived, so a scan explains rather than denies. */
  archivedAt: Date | null;
}

export interface ScanMatch {
  asset: ScannedAsset;
  identifier: {
    id: string;
    kind: AssetIdentifierKind;
    value: string;
    /** Set where the label is retired — painted over, replaced, fell off. */
    archivedAt: Date | null;
  };
  /** How the scanned string was read to reach this. */
  source: CandidateSource;
}

export type ScanResolution =
  | { outcome: 'RESOLVED'; value: string; match: ScanMatch }
  /** Several assets, legitimately: a product code or a repeated serial. Ask the engineer. */
  | { outcome: 'AMBIGUOUS'; value: string; matches: ScanMatch[] }
  /**
   * Several assets through an identifier that is supposed to name one. A data fault, not a
   * question for the engineer — reported loudly so it gets fixed.
   */
  | { outcome: 'CONFLICT'; value: string; matches: ScanMatch[] }
  | { outcome: 'NOT_FOUND'; value: string; triedKeys: string[] }
  /** Too short or too long to be a real identifier. An imager misreading a damaged label. */
  | { outcome: 'IMPLAUSIBLE'; value: string };

export interface ResolveScanInput {
  scan: RawScan;
  /**
   * The site the engineer is attending, where one is known.
   *
   * This is what makes ambiguity rare in practice. Fifty identical units share a product
   * code across the portfolio but only two or three sit on any one site, so narrowing to
   * the visit's site usually turns an ambiguous scan into a resolved one for free.
   */
  siteId?: string | undefined;
}

type IdentifierRow = {
  id: string;
  kind: AssetIdentifierKind;
  value: string;
  normalisedValue: string;
  archivedAt: Date | null;
  asset: {
    id: string;
    name: string;
    assetTag: string | null;
    categoryCode: string;
    status: AssetStatus;
    criticality: Criticality;
    isStatutory: boolean;
    siteId: string;
    locationNote: string | null;
    archivedAt: Date | null;
    site: { name: string };
    building: { name: string } | null;
    space: { name: string } | null;
  };
};

export async function resolveScan(
  db: TenantDb,
  ctx: RequestContext,
  input: ResolveScanInput,
): Promise<ScanResolution> {
  const decoded = decodeScan(input.scan);

  if (!isPlausibleIdentifier(decoded.value)) {
    return { outcome: 'IMPLAUSIBLE', value: decoded.value };
  }

  const candidates = decoded.candidates;
  if (candidates.length === 0) {
    return { outcome: 'NOT_FOUND', value: decoded.value, triedKeys: [] };
  }

  const keys = [...new Set(candidates.map((candidate) => candidate.key))];

  // One round trip for every reading of the scan. Archived identifiers and archived assets
  // are included: an engineer scanning a retired label should be told it is retired, which
  // is a better answer than "no such asset" and is how bad labelling gets found.
  const rows = (await db.assetIdentifier.findMany({
    where: { orgId: ctx.orgId, normalisedValue: { in: keys } },
    select: {
      id: true,
      kind: true,
      value: true,
      normalisedValue: true,
      archivedAt: true,
      asset: {
        select: {
          id: true,
          name: true,
          assetTag: true,
          categoryCode: true,
          status: true,
          criticality: true,
          isStatutory: true,
          siteId: true,
          locationNote: true,
          archivedAt: true,
          site: { select: { name: true } },
          building: { select: { name: true } },
          space: { select: { name: true } },
        },
      },
    },
    // A live label beats a retired one for the same key without a second query.
    orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { isPrimary: 'desc' }],
  })) as IdentifierRow[];

  if (rows.length === 0) {
    return { outcome: 'NOT_FOUND', value: decoded.value, triedKeys: keys };
  }

  // Candidates arrive most-specific-first. The first one that matches anything wins, so a
  // QR token or a GIAI is never beaten by the whole payload matching some other asset's tag.
  for (const candidate of candidates) {
    const matched = rows.filter(
      (row) =>
        row.normalisedValue === candidate.key &&
        (candidate.kind === null || row.kind === (candidate.kind as AssetIdentifierKind)),
    );
    if (matched.length === 0) continue;

    const narrowed = narrowToSite(matched, input.siteId);
    const matches = toMatches(narrowed, candidate.source);

    if (matches.length === 1) {
      return { outcome: 'RESOLVED', value: decoded.value, match: matches[0]! };
    }

    return {
      outcome: isDataFault(narrowed) ? 'CONFLICT' : 'AMBIGUOUS',
      value: decoded.value,
      matches,
    };
  }

  return { outcome: 'NOT_FOUND', value: decoded.value, triedKeys: keys };
}

/**
 * Prefer identifiers on the site being attended.
 *
 * Only when something actually matches there — an engineer who scans a unit that turns out
 * to belong to another site has found a misfiled asset, and hiding it would be worse than
 * showing it.
 */
function narrowToSite(rows: readonly IdentifierRow[], siteId: string | undefined): IdentifierRow[] {
  if (siteId === undefined) return [...rows];
  const onSite = rows.filter((row) => row.asset.siteId === siteId);
  return onSite.length > 0 ? onSite : [...rows];
}

/**
 * Collapse to one match per asset, keeping the best identifier for each.
 *
 * One key can match several rows on the same asset — a tag recorded both as the client's
 * and as a plain barcode. That is one answer, not an ambiguity. Rows arrive live-first, so
 * the first seen for an asset is the one to keep.
 */
function toMatches(rows: readonly IdentifierRow[], source: CandidateSource): ScanMatch[] {
  const byAsset = new Map<string, ScanMatch>();
  for (const row of rows) {
    if (byAsset.has(row.asset.id)) continue;
    byAsset.set(row.asset.id, {
      asset: {
        id: row.asset.id,
        name: row.asset.name,
        assetTag: row.asset.assetTag,
        categoryCode: row.asset.categoryCode,
        status: row.asset.status,
        criticality: row.asset.criticality,
        isStatutory: row.asset.isStatutory,
        siteId: row.asset.siteId,
        siteName: row.asset.site.name,
        buildingName: row.asset.building?.name ?? null,
        spaceName: row.asset.space?.name ?? null,
        locationNote: row.asset.locationNote,
        archivedAt: row.asset.archivedAt,
      },
      identifier: {
        id: row.id,
        kind: row.kind,
        value: row.value,
        archivedAt: row.archivedAt,
      },
      source,
    });
  }
  return [...byAsset.values()];
}

/**
 * Whether several matches represent a fault rather than a question.
 *
 * Two assets behind one QR token is broken data. Two assets behind one product code is
 * Tuesday. Where the matches span kinds it is a question: a string that is one asset's
 * client tag and another's serial is genuinely ambiguous and nobody has made a mistake.
 */
function isDataFault(rows: readonly IdentifierRow[]): boolean {
  const assets = new Set(rows.map((row) => row.asset.id));
  if (assets.size < 2) return false;

  const kinds = new Set(rows.map((row) => row.kind));
  if (kinds.size !== 1) return false;

  const [kind] = kinds;
  return IDENTIFIES_ONE_ASSET[kind as IdentifierKind];
}

export interface AddIdentifierInput {
  assetId: string;
  kind: AssetIdentifierKind;
  /** As printed. Normalisation is this service's job, never the caller's. */
  value: string;
  symbology?: string | null;
  isPrimary?: boolean;
  notes?: string | null;
}

/**
 * Register something scannable against an asset.
 *
 * This is how a survey absorbs a client's existing labelling: an engineer scans the tag
 * already on the plant and it becomes a way back to the asset for everyone afterwards.
 *
 * Refuses to attach a unique-by-nature identifier that already belongs to a different
 * asset, because the alternative is a `CONFLICT` for every engineer who scans it later.
 */
export async function addAssetIdentifier(
  db: TenantDb,
  ctx: RequestContext,
  input: AddIdentifierInput,
): Promise<{ id: string; normalisedValue: string }> {
  const normalisedValue = normaliseIdentifier(input.value);

  if (!isPlausibleIdentifier(normalisedValue)) {
    throw new DomainError('That is too short to be an identifier', 'identifier_implausible');
  }

  const asset = await db.asset.findFirst({
    where: { orgId: ctx.orgId, id: input.assetId },
    select: { id: true },
  });
  if (!asset) throw new DomainError('Asset not found', 'asset_not_found');

  if (IDENTIFIES_ONE_ASSET[input.kind as IdentifierKind]) {
    const clash = await db.assetIdentifier.findFirst({
      where: {
        orgId: ctx.orgId,
        kind: input.kind,
        normalisedValue,
        assetId: { not: input.assetId },
        archivedAt: null,
      },
      select: { asset: { select: { name: true, assetTag: true } } },
    });
    if (clash) {
      const label = clash.asset.assetTag ?? clash.asset.name;
      throw new DomainError(
        `That identifier is already registered to ${label}`,
        'identifier_already_registered',
      );
    }
  }

  // One label can only be primary once.
  if (input.isPrimary === true) {
    await db.assetIdentifier.updateMany({
      where: { orgId: ctx.orgId, assetId: input.assetId, isPrimary: true },
      data: { isPrimary: false },
    });
  }

  const created = await db.assetIdentifier.upsert({
    where: {
      orgId_kind_normalisedValue_assetId: {
        orgId: ctx.orgId,
        kind: input.kind,
        normalisedValue,
        assetId: input.assetId,
      },
    },
    // Re-scanning a label already on the asset is a no-op that revives it if it was
    // retired, so an engineer re-tagging plant does not have to care whether it is new.
    update: {
      value: input.value,
      symbology: input.symbology ?? null,
      archivedAt: null,
      ...(input.isPrimary === undefined ? {} : { isPrimary: input.isPrimary }),
      ...(input.notes === undefined ? {} : { notes: input.notes }),
    },
    create: {
      orgId: ctx.orgId,
      assetId: input.assetId,
      kind: input.kind,
      value: input.value,
      normalisedValue,
      symbology: input.symbology ?? null,
      isPrimary: input.isPrimary ?? false,
      notes: input.notes ?? null,
    },
    select: { id: true, normalisedValue: true },
  });

  await recordAudit(db, ctx, {
    action: 'asset.identifier.added',
    entityType: 'AssetIdentifier',
    entityId: created.id,
    changes: { assetId: input.assetId, kind: input.kind, value: input.value },
  });

  return created;
}

/**
 * Retire a label without losing it.
 *
 * A tag that was painted over still explains why a scan stopped working, and scan history
 * refers to it. Archive, never delete.
 */
export async function archiveAssetIdentifier(
  db: TenantDb,
  ctx: RequestContext,
  identifierId: string,
  at: Date,
): Promise<void> {
  const existing = await db.assetIdentifier.findFirst({
    where: { orgId: ctx.orgId, id: identifierId },
    select: { id: true, assetId: true, value: true, archivedAt: true },
  });
  if (!existing) throw new DomainError('Identifier not found', 'identifier_not_found');
  if (existing.archivedAt !== null) return;

  await db.assetIdentifier.update({
    where: { id: identifierId },
    data: { archivedAt: at, isPrimary: false },
  });

  await recordAudit(db, ctx, {
    action: 'asset.identifier.archived',
    entityType: 'AssetIdentifier',
    entityId: identifierId,
    changes: { assetId: existing.assetId, value: existing.value },
  });
}
