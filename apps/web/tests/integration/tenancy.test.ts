import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminDb, withTenant } from '../../src/server/db';
import { nextReference } from '../../src/server/references';

/**
 * Tenant isolation, proved against a real Postgres rather than asserted.
 *
 * The application's data-access layer writes `where orgId` by hand; these tests check the
 * second line of defence — that a query which *forgets* it returns nothing instead of
 * another tenant's data. Every future aggregate should be added to the "forgotten where"
 * test below.
 */

const ENTIREFM = '11111111-1111-1111-1111-111111111111';
const RIVAL = '22222222-2222-2222-2222-222222222222';

async function reset() {
  // Owner connection: bypasses RLS, which is exactly why nothing serving a request uses it.
  await adminDb.$executeRawUnsafe(
    `TRUNCATE organisation, "user" RESTART IDENTITY CASCADE`,
  );
}

beforeAll(async () => {
  await reset();

  await adminDb.organisation.createMany({
    data: [
      { id: ENTIREFM, slug: 'entirefm', name: 'EntireFM', refPrefix: 'EFM' },
      { id: RIVAL, slug: 'rival-fm', name: 'Rival FM', refPrefix: 'RFM' },
    ],
  });

  for (const [orgId, label] of [[ENTIREFM, 'EntireFM'], [RIVAL, 'Rival']] as const) {
    const client = await adminDb.client.create({
      data: { orgId, name: `${label} Client`, paymentTermsDays: 30 },
    });
    const site = await adminDb.site.create({
      data: {
        orgId, clientId: client.id, name: `${label} Site`,
        addressLine1: '1 Test Street', postcode: 'AB1 2CD',
      },
    });
    const asset = await adminDb.asset.create({
      data: {
        orgId, siteId: site.id, name: `${label} Fire Panel`,
        categoryCode: 'fire-alarm-system', isStatutory: true,
      },
    });
    // Both tenants deliberately use the same tag text: scanning it must never cross over.
    await adminDb.assetIdentifier.create({
      data: {
        orgId, assetId: asset.id, kind: 'CLIENT_TAG',
        value: 'FA-01', normalisedValue: 'FA-01',
      },
    });
    const job = await adminDb.job.create({
      data: {
        orgId, clientId: client.id, siteId: site.id, reference: `${label}-J-1`,
        title: `${label} job`, slaStartAt: new Date('2026-01-08T08:00:00Z'),
      },
    });
    // Both tenants use the same client mutation id, as two handsets easily could. One
    // tenant's sync record must never be mistaken for another's.
    await adminDb.syncMutation.create({
      data: {
        orgId, clientMutationId: 'mut-1', name: 'visit.arrive',
        occurredAt: new Date('2026-01-08T09:00:00Z'), result: { jobId: job.id },
      },
    });
  }
});

afterAll(async () => {
  await reset();
  await adminDb.$disconnect();
});

describe('withTenant', () => {
  it('shows a tenant only its own rows', async () => {
    const ours = await withTenant(ENTIREFM, (db) => db.client.findMany());
    expect(ours).toHaveLength(1);
    expect(ours[0]!.name).toBe('EntireFM Client');

    const theirs = await withTenant(RIVAL, (db) => db.client.findMany());
    expect(theirs).toHaveLength(1);
    expect(theirs[0]!.name).toBe('Rival Client');
  });

  it('returns nothing when a query forgets its orgId filter', async () => {
    // The failure mode this guards: a developer writes `db.job.findMany()` with no
    // tenant predicate. Without RLS that is a cross-tenant leak; with it, the query is
    // simply empty of other tenants' rows.
    for (const model of [
      'client', 'site', 'asset', 'assetIdentifier', 'job', 'syncMutation',
    ] as const) {
      const rows = (await withTenant(ENTIREFM, (db) =>
        (db[model] as { findMany: () => Promise<{ orgId: string }[]> }).findMany(),
      )) as { orgId: string }[];
      expect(rows, `${model} leaked across tenants`).toHaveLength(1);
      expect(rows[0]!.orgId).toBe(ENTIREFM);
    }
  });

  it('cannot read another tenant\'s row even by its primary key', async () => {
    const rivalJob = await adminDb.job.findFirstOrThrow({ where: { orgId: RIVAL } });
    const found = await withTenant(ENTIREFM, (db) => db.job.findUnique({ where: { id: rivalJob.id } }));
    expect(found).toBeNull();
  });

  it('refuses a write that carries another tenant\'s orgId', async () => {
    await expect(
      withTenant(ENTIREFM, (db) =>
        db.client.create({ data: { orgId: RIVAL, name: 'Smuggled' } }),
      ),
    ).rejects.toThrow(/row-level security/i);

    // And nothing was written.
    expect(await adminDb.client.count({ where: { name: 'Smuggled' } })).toBe(0);
  });

  it('refuses to update a row belonging to another tenant', async () => {
    const rivalClient = await adminDb.client.findFirstOrThrow({ where: { orgId: RIVAL } });
    const result = await withTenant(ENTIREFM, (db) =>
      db.client.updateMany({ where: { id: rivalClient.id }, data: { name: 'Renamed' } }),
    );
    expect(result.count).toBe(0);
    expect((await adminDb.client.findUniqueOrThrow({ where: { id: rivalClient.id } })).name)
      .toBe('Rival Client');
  });

  it('reaches child tables only through their own tenant', async () => {
    const ourClient = await adminDb.client.findFirstOrThrow({ where: { orgId: ENTIREFM } });
    await adminDb.clientContact.create({
      data: { clientId: ourClient.id, name: 'Jo Bloggs', isPrimary: true },
    });

    expect(await withTenant(ENTIREFM, (db) => db.clientContact.findMany())).toHaveLength(1);
    // client_contact carries no orgId of its own; its policy resolves through the parent.
    expect(await withTenant(RIVAL, (db) => db.clientContact.findMany())).toHaveLength(0);
  });

  it('rejects an orgId that is not a uuid', async () => {
    await expect(withTenant("' OR 1=1 --", async () => null)).rejects.toThrow(/uuid/);
  });

  it('does not leak the tenant setting between transactions', async () => {
    await withTenant(RIVAL, (db) => db.client.findMany());
    const after = await withTenant(ENTIREFM, (db) => db.client.findMany());
    expect(after[0]!.orgId).toBe(ENTIREFM);
  });
});

describe('audit trail', () => {
  it('can be appended to but not altered', async () => {
    await withTenant(ENTIREFM, (db) =>
      db.auditEvent.create({
        data: { orgId: ENTIREFM, action: 'job.created', entityType: 'Job', actorKind: 'WEB' },
      }),
    );

    await expect(
      withTenant(ENTIREFM, (db) =>
        db.auditEvent.updateMany({ where: { orgId: ENTIREFM }, data: { action: 'tampered' } }),
      ),
    ).rejects.toThrow(/permission denied/i);

    await expect(
      withTenant(ENTIREFM, (db) => db.auditEvent.deleteMany({ where: { orgId: ENTIREFM } })),
    ).rejects.toThrow(/permission denied/i);
  });
});

describe('nextReference', () => {
  it('allocates sequentially per tenant', async () => {
    const refs = await withTenant(ENTIREFM, async (db) => [
      await nextReference(db, ENTIREFM, 'JOB', { prefix: 'EFM', year: 2026 }),
      await nextReference(db, ENTIREFM, 'JOB', { prefix: 'EFM', year: 2026 }),
      await nextReference(db, ENTIREFM, 'JOB', { prefix: 'EFM', year: 2026 }),
    ]);
    expect(refs).toEqual(['EFM-J-2026-00001', 'EFM-J-2026-00002', 'EFM-J-2026-00003']);
  });

  it('keeps each tenant\'s sequence separate', async () => {
    const ref = await withTenant(RIVAL, (db) =>
      nextReference(db, RIVAL, 'JOB', { prefix: 'RFM', year: 2026 }),
    );
    expect(ref).toBe('RFM-J-2026-00001');
  });

  it('keeps each document kind separate', async () => {
    const ref = await withTenant(ENTIREFM, (db) =>
      nextReference(db, ENTIREFM, 'INVOICE', { prefix: 'EFM', year: 2026 }),
    );
    expect(ref).toBe('EFM-I-2026-00001');
  });

  it('issues no duplicates under concurrency', async () => {
    // The bug this replaces: `count(*) + 1` hands the same number to two concurrent
    // creations, and renumbers from the start after any deletion.
    const refs = await Promise.all(
      Array.from({ length: 25 }, () =>
        withTenant(ENTIREFM, (db) => nextReference(db, ENTIREFM, 'QUOTE', { prefix: 'EFM', year: 2026 })),
      ),
    );
    expect(new Set(refs).size).toBe(25);
  });

  it('starts a new sequence each year', async () => {
    const ref = await withTenant(ENTIREFM, (db) =>
      nextReference(db, ENTIREFM, 'JOB', { prefix: 'EFM', year: 2027 }),
    );
    expect(ref).toBe('EFM-J-2027-00001');
  });
});
