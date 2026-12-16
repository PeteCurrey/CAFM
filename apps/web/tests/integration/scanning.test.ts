import { beforeAll, describe, expect, it } from 'vitest';
import { adminDb, withTenant } from '../../src/server/db';
import type { RequestContext } from '../../src/server/auth';
import {
  addAssetIdentifier,
  archiveAssetIdentifier,
  resolveScan,
  type ScanResolution,
} from '../../src/server/services/scanning';
import type { RawScan } from '@cafm/domain/scanning';

/**
 * Resolving a scan against real data.
 *
 * The decoding itself is covered exhaustively in `packages/domain/tests/scanning.test.ts`.
 * What is proved here is the part that needs a database: that one scan costs one query,
 * that ambiguity is reported rather than guessed at, that a site narrows it, and that none
 * of it reaches across tenants.
 */

const ORG = '11111111-1111-1111-1111-111111111111';
const RIVAL = '22222222-2222-2222-2222-222222222222';

const base = { membershipId: 'm', scopes: [], clientId: null, subcontractorId: null };

let owner: RequestContext;
let rivalOwner: RequestContext;
let engineer: RequestContext;
let ids: {
  leedsId: string;
  yorkId: string;
  panelId: string;
  liftId: string;
  ahuLeedsId: string;
  ahuYorkId: string;
  retiredIdentifierId: string;
};

function imager(data: string): RawScan {
  return { data, transport: 'HARDWARE_IMAGER' };
}

/** The shape the office and the engineer app both consume. */
async function scan(ctx: RequestContext, data: string, siteId?: string): Promise<ScanResolution> {
  return withTenant(ctx.orgId, (db) =>
    resolveScan(db, ctx, { scan: imager(data), ...(siteId === undefined ? {} : { siteId }) }),
  );
}

beforeAll(async () => {
  await adminDb.$executeRawUnsafe('TRUNCATE organisation, "user" RESTART IDENTITY CASCADE');

  await adminDb.organisation.createMany({
    data: [
      { id: ORG, slug: 'entirefm', name: 'EntireFM', status: 'ACTIVE', refPrefix: 'EFM' },
      { id: RIVAL, slug: 'rival-fm', name: 'Rival FM', status: 'ACTIVE', refPrefix: 'RFM' },
    ],
  });

  const mk = async (orgId: string, email: string, name: string, role: RequestContext['role']) => {
    const user = await adminDb.user.create({ data: { email, name } });
    await adminDb.membership.create({
      data: { orgId, userId: user.id, role, joinedAt: new Date() },
    });
    return { ...base, orgId, userId: user.id, role, email } as RequestContext;
  };

  owner = await mk(ORG, 'pete@entirefm.co.uk', 'Pete Currey', 'OWNER');
  engineer = await mk(ORG, 'dave@entirefm.co.uk', 'Dave Mills', 'ENGINEER');
  rivalOwner = await mk(RIVAL, 'boss@rival.example', 'Rival Boss', 'OWNER');

  const client = await adminDb.client.create({ data: { orgId: ORG, name: 'Northgate Retail' } });
  const leeds = await adminDb.site.create({
    data: {
      orgId: ORG, clientId: client.id, name: 'Leeds Central',
      addressLine1: '42 Briggate', postcode: 'LS1 6ER',
    },
  });
  const york = await adminDb.site.create({
    data: {
      orgId: ORG, clientId: client.id, name: 'York Retail Park',
      addressLine1: '1 Monks Cross', postcode: 'YO32 9GX',
    },
  });

  const mkAsset = async (siteId: string, name: string, categoryCode: string, assetTag: string) =>
    adminDb.asset.create({
      data: { orgId: ORG, siteId, name, categoryCode, assetTag, isStatutory: true },
    });

  const panel = await mkAsset(leeds.id, 'Fire alarm panel', 'fire-alarm-system', 'NRG-LDS-FA-01');
  const lift = await mkAsset(leeds.id, 'Passenger lift', 'passenger-lift', 'NRG-LDS-LIFT-01');
  // Two identical AHUs on different sites: the product-code ambiguity that site narrowing
  // is there to resolve.
  const ahuLeeds = await mkAsset(leeds.id, 'AHU 1', 'air-handling-unit', 'NRG-LDS-AHU-01');
  const ahuYork = await mkAsset(york.id, 'AHU 1', 'air-handling-unit', 'NRG-YRK-AHU-01');

  const mkIdentifier = async (
    assetId: string,
    kind: 'QR_TOKEN' | 'CLIENT_TAG' | 'BARCODE' | 'NFC_TAG' | 'SERIAL' | 'GTIN',
    value: string,
    extra: Record<string, unknown> = {},
  ) =>
    adminDb.assetIdentifier.create({
      data: {
        orgId: ORG, assetId, kind, value,
        normalisedValue: value.toUpperCase(), ...extra,
      },
    });

  await mkIdentifier(panel.id, 'CLIENT_TAG', 'NRG-LDS-FA-01', { isPrimary: true });
  await mkIdentifier(panel.id, 'QR_TOKEN', 'efm-nrg-lds-fa-01');
  await mkIdentifier(panel.id, 'NFC_TAG', '04A2B3C4D5E680');
  const retired = await mkIdentifier(panel.id, 'CLIENT_TAG', 'OLD-FA-0001', {
    archivedAt: new Date('2025-03-01T00:00:00Z'),
  });

  await mkIdentifier(lift.id, 'CLIENT_TAG', 'NRG-LDS-LIFT-01', { isPrimary: true });
  await mkIdentifier(lift.id, 'SERIAL', 'KM-2019-884213');

  // The same GTIN on both AHUs — legitimate, and must never silently pick one.
  await mkIdentifier(ahuLeeds.id, 'CLIENT_TAG', 'NRG-LDS-AHU-01', { isPrimary: true });
  await mkIdentifier(ahuLeeds.id, 'GTIN', '05012345678900');
  await mkIdentifier(ahuYork.id, 'CLIENT_TAG', 'NRG-YRK-AHU-01', { isPrimary: true });
  await mkIdentifier(ahuYork.id, 'GTIN', '05012345678900');

  // The rival tenant uses the same tag text, which must stay invisible from EntireFM.
  const rivalClient = await adminDb.client.create({ data: { orgId: RIVAL, name: 'Rival Client' } });
  const rivalSite = await adminDb.site.create({
    data: {
      orgId: RIVAL, clientId: rivalClient.id, name: 'Rival Site',
      addressLine1: '9 Elsewhere', postcode: 'M1 1AA',
    },
  });
  const rivalAsset = await adminDb.asset.create({
    data: {
      orgId: RIVAL, siteId: rivalSite.id, name: 'Rival Panel',
      categoryCode: 'fire-alarm-system', assetTag: 'NRG-LDS-FA-01',
    },
  });
  await adminDb.assetIdentifier.create({
    data: {
      orgId: RIVAL, assetId: rivalAsset.id, kind: 'CLIENT_TAG',
      value: 'NRG-LDS-FA-01', normalisedValue: 'NRG-LDS-FA-01',
    },
  });

  ids = {
    leedsId: leeds.id, yorkId: york.id, panelId: panel.id, liftId: lift.id,
    ahuLeedsId: ahuLeeds.id, ahuYorkId: ahuYork.id, retiredIdentifierId: retired.id,
  };
});

describe('resolveScan', () => {
  it('resolves a plain client tag', async () => {
    const result = await scan(owner, 'NRG-LDS-FA-01');
    expect(result.outcome).toBe('RESOLVED');
    if (result.outcome !== 'RESOLVED') return;
    expect(result.match.asset.id).toBe(ids.panelId);
    expect(result.match.asset.siteName).toBe('Leeds Central');
    expect(result.match.identifier.kind).toBe('CLIENT_TAG');
  });

  it('resolves a tag scanned in upper case off a Code 39 label', async () => {
    // The stored token is lower case; a 1D symbology can only carry upper.
    const result = await scan(owner, 'EFM-NRG-LDS-FA-01');
    expect(result.outcome).toBe('RESOLVED');
    if (result.outcome !== 'RESOLVED') return;
    expect(result.match.asset.id).toBe(ids.panelId);
  });

  it('resolves our own QR when scanned as a URL', async () => {
    const result = await scan(owner, 'https://app.entirefm.co.uk/a/efm-nrg-lds-fa-01');
    expect(result.outcome).toBe('RESOLVED');
    if (result.outcome !== 'RESOLVED') return;
    expect(result.match.asset.id).toBe(ids.panelId);
    expect(result.match.identifier.kind).toBe('QR_TOKEN');
    expect(result.match.source).toBe('URL_PATH');
  });

  it('strips the terminator DataWedge appends', async () => {
    expect((await scan(owner, 'NRG-LDS-FA-01\r\n')).outcome).toBe('RESOLVED');
  });

  it('resolves an NFC tag UID', async () => {
    const result = await scan(owner, '04a2b3c4d5e680');
    expect(result.outcome).toBe('RESOLVED');
    if (result.outcome !== 'RESOLVED') return;
    expect(result.match.identifier.kind).toBe('NFC_TAG');
  });

  it('resolves a GS1 serial out of a manufacturer DataMatrix', async () => {
    // The plate carries a product code and a serial; only the serial names this lift.
    const result = await scan(owner, '(01)05012345678900(21)KM-2019-884213');
    expect(result.outcome).toBe('RESOLVED');
    if (result.outcome !== 'RESOLVED') return;
    expect(result.match.asset.id).toBe(ids.liftId);
    expect(result.match.source).toBe('GS1_AI_21');
  });

  it('reports a shared product code as ambiguous rather than picking one', async () => {
    const result = await scan(owner, '05012345678900');
    expect(result.outcome).toBe('AMBIGUOUS');
    if (result.outcome !== 'AMBIGUOUS') return;
    expect(result.matches.map((m) => m.asset.id).sort()).toEqual(
      [ids.ahuLeedsId, ids.ahuYorkId].sort(),
    );
  });

  it('narrows a shared product code to the site being attended', async () => {
    // This is what makes ambiguity rare in the field rather than constant.
    const result = await scan(owner, '05012345678900', ids.leedsId);
    expect(result.outcome).toBe('RESOLVED');
    if (result.outcome !== 'RESOLVED') return;
    expect(result.match.asset.id).toBe(ids.ahuLeedsId);
  });

  it('still finds an asset filed against another site', async () => {
    // A unit that is not where the records say it is has been found, not hidden.
    const result = await scan(owner, 'NRG-YRK-AHU-01', ids.leedsId);
    expect(result.outcome).toBe('RESOLVED');
    if (result.outcome !== 'RESOLVED') return;
    expect(result.match.asset.id).toBe(ids.ahuYorkId);
    expect(result.match.asset.siteName).toBe('York Retail Park');
  });

  it('resolves a retired label and says which one it was', async () => {
    // Better than "no such asset": it tells the engineer the tag needs replacing.
    const result = await scan(owner, 'OLD-FA-0001');
    expect(result.outcome).toBe('RESOLVED');
    if (result.outcome !== 'RESOLVED') return;
    expect(result.match.asset.id).toBe(ids.panelId);
    expect(result.match.identifier.archivedAt).not.toBeNull();
  });

  it('reports a miss with the keys it tried', async () => {
    const result = await scan(owner, 'NOT-A-REAL-TAG');
    expect(result.outcome).toBe('NOT_FOUND');
    if (result.outcome !== 'NOT_FOUND') return;
    expect(result.triedKeys).toContain('NOT-A-REAL-TAG');
  });

  it('rejects a misread too short to be an identifier', async () => {
    const result = await scan(owner, 'A');
    expect(result.outcome).toBe('IMPLAUSIBLE');
  });

  it('costs one lookup however many ways the scan reads', async () => {
    // The engineer is waiting on one bar of signal in a basement. This GS1 string decodes
    // to three candidates — serial, product code, whole payload — and resolving them must
    // still be a single round trip, not one per candidate.
    const result = await withTenant(ORG, async (db) => {
      let lookups = 0;
      const counting = new Proxy(db, {
        get(target, property, receiver) {
          if (property === 'assetIdentifier') {
            const model = Reflect.get(target, property, receiver) as {
              findMany: (...args: unknown[]) => Promise<unknown>;
            };
            return {
              ...model,
              findMany: (...args: unknown[]) => {
                lookups += 1;
                return model.findMany(...args);
              },
            };
          }
          return Reflect.get(target, property, receiver) as unknown;
        },
      });

      const resolution = await resolveScan(counting, owner, {
        scan: imager('(01)05012345678900(21)KM-2019-884213'),
      });
      return { resolution, lookups };
    });

    expect(result.resolution.outcome).toBe('RESOLVED');
    expect(result.lookups).toBe(1);
  });
});

describe('resolveScan — tenancy', () => {
  it('does not see another tenant\'s identifier with the same text', async () => {
    const result = await scan(rivalOwner, 'NRG-LDS-FA-01');
    expect(result.outcome).toBe('RESOLVED');
    if (result.outcome !== 'RESOLVED') return;
    // Resolves to Rival's own panel, never EntireFM's.
    expect(result.match.asset.id).not.toBe(ids.panelId);
    expect(result.match.asset.name).toBe('Rival Panel');
  });

  it('resolves to our own asset when both tenants use the tag', async () => {
    const result = await scan(owner, 'NRG-LDS-FA-01');
    expect(result.outcome).toBe('RESOLVED');
    if (result.outcome !== 'RESOLVED') return;
    expect(result.match.asset.id).toBe(ids.panelId);
  });

  it('lets an engineer resolve a scan', async () => {
    // ENGINEER holds asset.read; scanning is the engineer's primary way in.
    const result = await scan(engineer, 'NRG-LDS-FA-01');
    expect(result.outcome).toBe('RESOLVED');
  });
});

describe('addAssetIdentifier', () => {
  it('registers a tag found on the plant and makes it resolvable', async () => {
    await withTenant(ORG, (db) =>
      addAssetIdentifier(db, owner, {
        assetId: ids.liftId, kind: 'BARCODE', value: 'legacy-lift-7',
      }),
    );

    const result = await scan(owner, 'LEGACY-LIFT-7');
    expect(result.outcome).toBe('RESOLVED');
    if (result.outcome !== 'RESOLVED') return;
    expect(result.match.asset.id).toBe(ids.liftId);
  });

  it('normalises on the way in, so the caller cannot get it wrong', async () => {
    await withTenant(ORG, (db) =>
      addAssetIdentifier(db, owner, {
        assetId: ids.liftId, kind: 'BARCODE', value: '  mixed Case-9  ',
      }),
    );

    const row = await adminDb.assetIdentifier.findFirstOrThrow({
      where: { orgId: ORG, assetId: ids.liftId, value: '  mixed Case-9  ' },
    });
    expect(row.normalisedValue).toBe('MIXED CASE-9');
  });

  it('refuses a unique-by-nature identifier already on another asset', async () => {
    // Allowing it would hand every later engineer a CONFLICT.
    await expect(
      withTenant(ORG, (db) =>
        addAssetIdentifier(db, owner, {
          assetId: ids.liftId, kind: 'CLIENT_TAG', value: 'NRG-LDS-FA-01',
        }),
      ),
    ).rejects.toThrow(/already registered/i);
  });

  it('allows a shared product code, because a GTIN names a model', async () => {
    await expect(
      withTenant(ORG, (db) =>
        addAssetIdentifier(db, owner, {
          assetId: ids.panelId, kind: 'GTIN', value: '05012345678900',
        }),
      ),
    ).resolves.toBeTruthy();
  });

  it('is idempotent, so a re-scan of the same label is harmless', async () => {
    const first = await withTenant(ORG, (db) =>
      addAssetIdentifier(db, owner, {
        assetId: ids.panelId, kind: 'BARCODE', value: 'REPEATED-1',
      }),
    );
    const second = await withTenant(ORG, (db) =>
      addAssetIdentifier(db, owner, {
        assetId: ids.panelId, kind: 'BARCODE', value: 'REPEATED-1',
      }),
    );
    expect(second.id).toBe(first.id);
  });

  it('revives a retired label when it is scanned again', async () => {
    await withTenant(ORG, (db) =>
      addAssetIdentifier(db, owner, {
        assetId: ids.panelId, kind: 'CLIENT_TAG', value: 'OLD-FA-0001',
      }),
    );
    const row = await adminDb.assetIdentifier.findUniqueOrThrow({
      where: { id: ids.retiredIdentifierId },
    });
    expect(row.archivedAt).toBeNull();
  });

  it('records an audit event', async () => {
    await withTenant(ORG, (db) =>
      addAssetIdentifier(db, owner, {
        assetId: ids.panelId, kind: 'BARCODE', value: 'AUDITED-1',
      }),
    );
    const events = await adminDb.auditEvent.findMany({
      where: { orgId: ORG, action: 'asset.identifier.added' },
    });
    expect(events.length).toBeGreaterThan(0);
  });

  it('refuses an asset in another tenant', async () => {
    await expect(
      withTenant(RIVAL, (db) =>
        addAssetIdentifier(db, rivalOwner, {
          assetId: ids.panelId, kind: 'BARCODE', value: 'CROSS-TENANT-1',
        }),
      ),
    ).rejects.toThrow(/not found/i);
  });
});

describe('archiveAssetIdentifier', () => {
  it('retires a label without losing it', async () => {
    const created = await withTenant(ORG, (db) =>
      addAssetIdentifier(db, owner, {
        assetId: ids.liftId, kind: 'BARCODE', value: 'TO-RETIRE-1',
      }),
    );

    await withTenant(ORG, (db) =>
      archiveAssetIdentifier(db, owner, created.id, new Date('2026-12-16T12:00:00Z')),
    );

    const row = await adminDb.assetIdentifier.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.archivedAt).not.toBeNull();
    // Still there, because scan history refers to it.
    expect(row.value).toBe('TO-RETIRE-1');
  });

  it('is idempotent', async () => {
    const created = await withTenant(ORG, (db) =>
      addAssetIdentifier(db, owner, {
        assetId: ids.liftId, kind: 'BARCODE', value: 'TO-RETIRE-2',
      }),
    );
    const at = new Date('2026-12-16T12:00:00Z');
    await withTenant(ORG, (db) => archiveAssetIdentifier(db, owner, created.id, at));
    await withTenant(ORG, (db) => archiveAssetIdentifier(db, owner, created.id, new Date()));

    const row = await adminDb.assetIdentifier.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.archivedAt?.toISOString()).toBe(at.toISOString());
  });
});
