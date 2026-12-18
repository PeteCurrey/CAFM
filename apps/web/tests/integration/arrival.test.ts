import { beforeEach, describe, expect, it } from 'vitest';
import { adminDb, withTenant, type TenantDb } from '../../src/server/db';
import type { RequestContext } from '../../src/server/auth';
import { createJob } from '../../src/server/services/jobs';
import { scheduleVisit, transitionVisit } from '../../src/server/services/visits';
import { getJobDetail } from '../../src/server/queries/jobs';

/**
 * Where the handset was when the engineer said they had arrived.
 *
 * The governing rule is ADR 0008: a location corroborates an attendance and never gates
 * one. So most of what is asserted here is what the system *declines* to do — refuse an
 * arrival without a position, move a stored position on a replay, or read a rough fix as
 * a damning one.
 */

const ORG = '11111111-1111-1111-1111-111111111111';

/** The site's recorded position: Leeds city centre, near enough. */
const SITE = { latitude: 53.7965, longitude: -1.5429 };

/** Roughly 55 m north of it — across a car park. */
const AT_SITE = { latitude: 53.7970, longitude: -1.5429 };

/** Roughly 1.1 km north — another building entirely. */
const AWAY = { latitude: 53.8065, longitude: -1.5429 };

let ctx: RequestContext;
let fixture: { clientId: string; siteId: string; unlocatedSiteId: string; userId: string };

async function seed() {
  await adminDb.$executeRawUnsafe('TRUNCATE organisation, "user" RESTART IDENTITY CASCADE');

  await adminDb.organisation.create({
    data: { id: ORG, slug: 'entirefm', name: 'EntireFM', status: 'ACTIVE', refPrefix: 'EFM' },
  });

  const owner = await adminDb.user.create({
    data: {
      email: 'pete@entirefm.co.uk', name: 'Pete Currey',
      memberships: { create: { orgId: ORG, role: 'OWNER' } },
    },
  });

  const client = await adminDb.client.create({ data: { orgId: ORG, name: 'Northgate Retail' } });
  const site = await adminDb.site.create({
    data: {
      orgId: ORG, clientId: client.id, name: 'Leeds Central',
      addressLine1: '42 Briggate', postcode: 'LS1 6ER',
      latitude: SITE.latitude, longitude: SITE.longitude,
    },
  });
  // A site nobody geocoded — the ordinary case for a new client, and the reason the
  // verdict has a `site_not_located` arm rather than treating the absence as distance.
  const unlocated = await adminDb.site.create({
    data: {
      orgId: ORG, clientId: client.id, name: 'Wakefield Depot',
      addressLine1: 'Unit 4, Calder Park', postcode: 'WF4 3BA',
    },
  });

  ctx = {
    membershipId: 'm', userId: owner.id, orgId: ORG, role: 'OWNER', scopes: [],
    clientId: null, subcontractorId: null, email: owner.email,
  };
  fixture = { clientId: client.id, siteId: site.id, unlocatedSiteId: unlocated.id, userId: owner.id };
}

const run = <T>(fn: (db: TenantDb) => Promise<T>) => withTenant(ORG, fn);

beforeEach(seed);

async function visitAt(siteId: string = fixture.siteId): Promise<string> {
  const job = await run((db) =>
    createJob(db, ctx, { clientId: fixture.clientId, siteId, title: 'Fire alarm fault' }),
  );
  const visit = await run((db) =>
    scheduleVisit(db, ctx, {
      jobId: job.id,
      plannedStartAt: new Date('2027-01-15T09:00:00Z'),
      assignees: [{ userId: fixture.userId }],
    }),
  );
  return visit.id;
}

const ARRIVED_AT = new Date('2027-01-15T09:05:00Z');

describe('recording an arrival position', () => {
  it('accepts an arrival with no position at all', async () => {
    const visitId = await visitAt();
    await run((db) => transitionVisit(db, ctx, visitId, 'ON_SITE', ARRIVED_AT));

    const row = await adminDb.visit.findFirstOrThrow({ where: { id: visitId } });
    expect(row.arrivedAt?.toISOString()).toBe(ARRIVED_AT.toISOString());
    expect(row.arrivalLatitude).toBeNull();
    expect(row.arrivalLongitude).toBeNull();
    expect(row.arrivalAccuracyM).toBeNull();
    expect(row.arrivalMocked).toBeNull();
  });

  it('stores the position, its accuracy and the mock flag', async () => {
    const visitId = await visitAt();
    await run((db) =>
      transitionVisit(db, ctx, visitId, 'ON_SITE', ARRIVED_AT, {
        ...AT_SITE, accuracyM: 12, mocked: false,
      }),
    );

    const row = await adminDb.visit.findFirstOrThrow({ where: { id: visitId } });
    expect(row.arrivalLatitude).toBeCloseTo(AT_SITE.latitude, 6);
    expect(row.arrivalLongitude).toBeCloseTo(AT_SITE.longitude, 6);
    expect(row.arrivalAccuracyM).toBe(12);
    expect(row.arrivalMocked).toBe(false);
  });

  it('records nothing about mocking where the device said nothing', async () => {
    const visitId = await visitAt();
    await run((db) =>
      transitionVisit(db, ctx, visitId, 'ON_SITE', ARRIVED_AT, { ...AT_SITE, accuracyM: 12 }),
    );

    // Null, not false. An older build, or one whose platform does not report it, must not
    // read as a clean bill of health on a screen beside one that does.
    const row = await adminDb.visit.findFirstOrThrow({ where: { id: visitId } });
    expect(row.arrivalMocked).toBeNull();
  });

  it('treats a nonsense accuracy as no accuracy rather than a perfect one', async () => {
    const visitId = await visitAt();
    await run((db) =>
      transitionVisit(db, ctx, visitId, 'ON_SITE', ARRIVED_AT, { ...AT_SITE, accuracyM: -1 }),
    );

    const row = await adminDb.visit.findFirstOrThrow({ where: { id: visitId } });
    expect(row.arrivalLatitude).not.toBeNull();
    expect(row.arrivalAccuracyM).toBeNull();
  });

  it('refuses a position that is not on Earth', async () => {
    const visitId = await visitAt();
    await expect(
      run((db) =>
        transitionVisit(db, ctx, visitId, 'ON_SITE', ARRIVED_AT, {
          latitude: 91, longitude: -1.5429,
        }),
      ),
    ).rejects.toThrow(/position on Earth/);

    const row = await adminDb.visit.findFirstOrThrow({ where: { id: visitId } });
    expect(row.arrivedAt).toBeNull();
  });

  it('keeps the first arrival position when the handset replays the mutation', async () => {
    const visitId = await visitAt();
    await run((db) =>
      transitionVisit(db, ctx, visitId, 'ON_SITE', ARRIVED_AT, { ...AT_SITE, accuracyM: 12 }),
    );
    // The same tap, re-sent an hour later from the car park with a crisp sky view. The
    // arrival must not move and neither must the position it was recorded with.
    //
    // What stops it is the status guard at the top of `transitionVisit` — a visit that is
    // already ON_SITE cannot be moved there again, and `TRANSITIONS` offers no way back
    // into the state either. The `!visit.arrivedAt` check around the position is belt to
    // that brace, and deliberately: the cost of it being wrong is a certificate that
    // places an engineer somewhere they were not.
    await run((db) =>
      transitionVisit(db, ctx, visitId, 'ON_SITE', new Date('2027-01-15T10:05:00Z'), {
        ...AWAY, accuracyM: 5,
      }),
    );

    const row = await adminDb.visit.findFirstOrThrow({ where: { id: visitId } });
    expect(row.arrivedAt?.toISOString()).toBe(ARRIVED_AT.toISOString());
    expect(row.arrivalLatitude).toBeCloseTo(AT_SITE.latitude, 6);
    expect(row.arrivalAccuracyM).toBe(12);
  });

  it('records the position in the audit event, so a later edit is visible', async () => {
    const visitId = await visitAt();
    await run((db) =>
      transitionVisit(db, ctx, visitId, 'ON_SITE', ARRIVED_AT, { ...AT_SITE, accuracyM: 12 }),
    );

    const event = await adminDb.auditEvent.findFirstOrThrow({
      where: { orgId: ORG, entityId: visitId, action: 'visit.on_site' },
      orderBy: { occurredAt: 'desc' },
    });
    expect(event.changes).toMatchObject({
      latitude: AT_SITE.latitude, longitude: AT_SITE.longitude, accuracyM: 12,
    });
  });
});

describe('what the office is told about it', () => {
  async function verdictFor(
    location: Parameters<typeof transitionVisit>[5],
    siteId?: string,
  ) {
    const visitId = await visitAt(siteId);
    const { jobId } = await adminDb.visit.findFirstOrThrow({
      where: { id: visitId }, select: { jobId: true },
    });
    await run((db) => transitionVisit(db, ctx, visitId, 'ON_SITE', ARRIVED_AT, location));
    const detail = await run((db) => getJobDetail(db, ctx, jobId));
    return detail?.visits[0]?.arrival;
  }

  it('says nothing was recorded where nothing was', async () => {
    expect(await verdictFor(undefined)).toEqual({ kind: 'not_recorded' });
  });

  it('corroborates a close fix', async () => {
    expect(await verdictFor({ ...AT_SITE, accuracyM: 10 })).toMatchObject({ kind: 'at_site' });
  });

  it('contradicts a distant fix that is precise enough to be believed', async () => {
    expect(await verdictFor({ ...AWAY, accuracyM: 10 })).toMatchObject({ kind: 'away' });
  });

  it('refuses to contradict a distant fix that is too rough to support it', async () => {
    // A kilometre out, give or take a kilometre and a half. That is the device admitting
    // it does not know, and reading it as "away" would be our error, not the engineer's.
    expect(await verdictFor({ ...AWAY, accuracyM: 1_500 })).toMatchObject({ kind: 'uncertain' });
  });

  it('says so where the site itself has no coordinates', async () => {
    const verdict = await verdictFor({ ...AT_SITE, accuracyM: 10 }, fixture.unlocatedSiteId);
    expect(verdict).toEqual({ kind: 'site_not_located' });
  });
});
