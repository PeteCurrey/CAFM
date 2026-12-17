import { beforeEach, describe, expect, it } from 'vitest';
import { adminDb, withTenant, type TenantDb } from '../../src/server/db';
import type { RequestContext } from '../../src/server/auth';
import { pullAssignedWork } from '../../src/server/queries/handset';

/**
 * What a handset is allowed to download, and what it must be told to forget.
 *
 * The scope tests matter for the obvious reason. The manifest test matters for a less
 * obvious one: an incremental pull cannot describe a row that stopped matching its
 * filter, so without `visitIds` a reassigned job would sit on an engineer's phone until
 * someone wiped the app.
 *
 * 14 January 2027 is a Thursday, as in work.test.ts.
 */

const ORG = '11111111-1111-1111-1111-111111111111';
const OTHER_ORG = '22222222-2222-2222-2222-222222222222';

const NOW = new Date('2027-01-14T09:00:00Z');
const DAY = 86_400_000;

let dave: RequestContext;
let fixture: {
  daveUserId: string;
  samUserId: string;
  todayVisitId: string;
  samVisitId: string;
  beyondHorizonVisitId: string;
  justFinishedVisitId: string;
  longFinishedVisitId: string;
  cancelledVisitId: string;
  unscheduledVisitId: string;
  otherOrgVisitId: string;
  assetId: string;
  identifierId: string;
  taskId: string;
  todayJobId: string;
};

async function seed() {
  await adminDb.$executeRawUnsafe('TRUNCATE organisation, "user" RESTART IDENTITY CASCADE');

  await adminDb.organisation.createMany({
    data: [
      { id: ORG, slug: 'entirefm', name: 'EntireFM', status: 'ACTIVE', refPrefix: 'EFM' },
      { id: OTHER_ORG, slug: 'rival-fm', name: 'Rival FM', status: 'ACTIVE', refPrefix: 'RFM' },
    ],
  });

  const daveUser = await adminDb.user.create({
    data: { email: 'dave@entirefm.co.uk', name: 'Dave Mills' },
  });
  const samUser = await adminDb.user.create({
    data: { email: 'sam@entirefm.co.uk', name: 'Sam Okafor' },
  });
  for (const user of [daveUser, samUser]) {
    await adminDb.membership.create({
      data: { orgId: ORG, userId: user.id, role: 'ENGINEER', joinedAt: NOW },
    });
  }
  // The same person works for the rival too. Isolation must not depend on who they are.
  await adminDb.membership.create({
    data: { orgId: OTHER_ORG, userId: daveUser.id, role: 'ENGINEER', joinedAt: NOW },
  });

  const client = await adminDb.client.create({
    data: { orgId: ORG, name: 'Northgate Retail Group' },
  });
  const site = await adminDb.site.create({
    data: {
      orgId: ORG, clientId: client.id, name: 'Leeds Central',
      addressLine1: '42 Briggate', postcode: 'LS1 6ER',
      accessNotes: 'Key safe C1842, left of the loading bay.',
    },
  });

  const asset = await adminDb.asset.create({
    data: {
      orgId: ORG, siteId: site.id, name: 'AHU-01 (roof plant)',
      assetTag: 'AHU-01', categoryCode: 'ahu', isStatutory: false,
    },
  });
  const identifier = await adminDb.assetIdentifier.create({
    data: {
      orgId: ORG, assetId: asset.id, kind: 'CLIENT_TAG',
      value: 'AHU-01', normalisedValue: 'AHU-01', isPrimary: true,
    },
  });

  let reference = 0;
  const makeJob = async (orgId: string, clientId: string, siteId: string, over: {
    status?: 'OPEN' | 'CANCELLED';
    assetId?: string;
  } = {}) =>
    adminDb.job.create({
      data: {
        orgId, clientId, siteId,
        reference: `EFM-J-2027-${String(++reference).padStart(5, '0')}`,
        title: 'Fire alarm zone 4 fault',
        description: 'Panel showing a fault on zone 4.',
        priority: 'P2_URGENT',
        status: over.status ?? 'OPEN',
        slaStartAt: NOW,
        attendDueAt: new Date(NOW.getTime() + 8 * 3_600_000),
        ...(over.assetId ? { assetId: over.assetId } : {}),
      },
    });

  const makeVisit = async (
    orgId: string,
    jobId: string,
    over: {
      plannedStartAt?: Date | null;
      status?: 'PLANNED' | 'COMPLETED';
      departedAt?: Date;
      userId?: string;
    },
  ) => {
    const visit = await adminDb.visit.create({
      data: {
        orgId, jobId, sequence: 1,
        status: over.status ?? 'PLANNED',
        plannedStartAt: over.plannedStartAt === undefined ? NOW : over.plannedStartAt,
        ...(over.departedAt ? { departedAt: over.departedAt } : {}),
      },
    });
    if (over.userId) {
      await adminDb.visitAssignment.create({
        data: { orgId, visitId: visit.id, userId: over.userId, isPrimary: true },
      });
    }
    return visit;
  };

  const todayJob = await makeJob(ORG, client.id, site.id, { assetId: asset.id });
  const today = await makeVisit(ORG, todayJob.id, { userId: daveUser.id });
  const task = await adminDb.task.create({
    data: {
      orgId: ORG, jobId: todayJob.id, visitId: today.id, assetId: asset.id,
      sequence: 1, title: 'Test zone 4 devices', instructions: 'Per BS 5839-1.',
    },
  });

  const samJob = await makeJob(ORG, client.id, site.id);
  const samVisit = await makeVisit(ORG, samJob.id, { userId: samUser.id });

  const beyondJob = await makeJob(ORG, client.id, site.id);
  const beyond = await makeVisit(ORG, beyondJob.id, {
    plannedStartAt: new Date(NOW.getTime() + 30 * DAY), userId: daveUser.id,
  });

  const justFinishedJob = await makeJob(ORG, client.id, site.id);
  const justFinished = await makeVisit(ORG, justFinishedJob.id, {
    status: 'COMPLETED', departedAt: new Date(NOW.getTime() - DAY),
    plannedStartAt: new Date(NOW.getTime() - DAY), userId: daveUser.id,
  });

  const longFinishedJob = await makeJob(ORG, client.id, site.id);
  const longFinished = await makeVisit(ORG, longFinishedJob.id, {
    status: 'COMPLETED', departedAt: new Date(NOW.getTime() - 5 * DAY),
    plannedStartAt: new Date(NOW.getTime() - 5 * DAY), userId: daveUser.id,
  });

  const cancelledJob = await makeJob(ORG, client.id, site.id, { status: 'CANCELLED' });
  const cancelled = await makeVisit(ORG, cancelledJob.id, { userId: daveUser.id });

  const unscheduledJob = await makeJob(ORG, client.id, site.id);
  const unscheduled = await makeVisit(ORG, unscheduledJob.id, {
    plannedStartAt: null, userId: daveUser.id,
  });

  const rivalClient = await adminDb.client.create({
    data: { orgId: OTHER_ORG, name: 'Rival client' },
  });
  const rivalSite = await adminDb.site.create({
    data: {
      orgId: OTHER_ORG, clientId: rivalClient.id, name: 'Rival site',
      addressLine1: '1 Elsewhere', postcode: 'M1 1AA',
    },
  });
  const rivalJob = await makeJob(OTHER_ORG, rivalClient.id, rivalSite.id);
  const rivalVisit = await makeVisit(OTHER_ORG, rivalJob.id, { userId: daveUser.id });

  dave = {
    membershipId: 'm', userId: daveUser.id, orgId: ORG, role: 'ENGINEER', scopes: [],
    clientId: null, subcontractorId: null, email: daveUser.email,
  };

  fixture = {
    daveUserId: daveUser.id, samUserId: samUser.id,
    todayVisitId: today.id, samVisitId: samVisit.id,
    beyondHorizonVisitId: beyond.id,
    justFinishedVisitId: justFinished.id, longFinishedVisitId: longFinished.id,
    cancelledVisitId: cancelled.id, unscheduledVisitId: unscheduled.id,
    otherOrgVisitId: rivalVisit.id,
    assetId: asset.id, identifierId: identifier.id,
    taskId: task.id, todayJobId: todayJob.id,
  };
}

const run = <T>(fn: (db: TenantDb) => Promise<T>) => withTenant(ORG, fn);

/** A photograph as the upload endpoint and `attachEvidence` would have left it. */
let photographs = 0;
async function addPhoto(where: { visitId?: string; taskId?: string }): Promise<void> {
  photographs += 1;
  await adminDb.evidence.create({
    data: {
      orgId: ORG,
      kind: 'PHOTO',
      storageKey: `evidence/${ORG}/handset-test-${photographs}.jpg`,
      filename: `handset-test-${photographs}.jpg`,
      mimeType: 'image/jpeg',
      sizeBytes: 1_024,
      jobId: fixture.todayJobId,
      ...(where.visitId === undefined ? {} : { visitId: where.visitId }),
      ...(where.taskId === undefined ? {} : { taskId: where.taskId }),
    },
  });
}

/**
 * The database's clock, not this process's.
 *
 * `updatedAt` is stamped by Postgres, so a test that reasons about watermarks has to ask
 * Postgres what time it is. Taking it from Node would make these tests sensitive to a
 * skew the production code deliberately absorbs.
 */
async function dbNow(): Promise<Date> {
  const [row] = await adminDb.$queryRaw<{ now: Date }[]>`SELECT now() AS now`;
  if (!row) throw new Error('no clock');
  return row.now;
}
const pull = (since?: Date | null) =>
  run((db) => pullAssignedWork(db, dave, { since: since ?? null, now: NOW }));

beforeEach(seed);

describe('what is in scope', () => {
  it('carries the work assigned to this engineer', async () => {
    const result = await pull();
    expect(result.visitIds).toContain(fixture.todayVisitId);
    expect(result.visits.map((visit) => visit.id)).toContain(fixture.todayVisitId);
  });

  it("never carries another engineer's visit", async () => {
    const result = await pull();
    expect(result.visitIds).not.toContain(fixture.samVisitId);
    expect(result.visits.map((visit) => visit.id)).not.toContain(fixture.samVisitId);
  });

  it('never crosses a tenant boundary, even for the same person', async () => {
    const result = await pull();
    expect(result.visitIds).not.toContain(fixture.otherOrgVisitId);
  });

  it('keeps unfinished work with no date, because it is still owed', async () => {
    expect((await pull()).visitIds).toContain(fixture.unscheduledVisitId);
  });

  it('stops at the horizon, because beyond it is planning rather than work', async () => {
    expect((await pull()).visitIds).not.toContain(fixture.beyondHorizonVisitId);
  });

  it('keeps a visit finished yesterday, and drops one finished last week', async () => {
    const result = await pull();
    expect(result.visitIds).toContain(fixture.justFinishedVisitId);
    expect(result.visitIds).not.toContain(fixture.longFinishedVisitId);
  });

  it('drops a cancelled job, which is not work', async () => {
    expect((await pull()).visitIds).not.toContain(fixture.cancelledVisitId);
  });
});

describe('what the device is told to forget', () => {
  it('drops a reassigned visit from the manifest', async () => {
    expect((await pull()).visitIds).toContain(fixture.todayVisitId);

    // The dispatcher gives the job to Sam instead.
    await adminDb.visitAssignment.updateMany({
      where: { visitId: fixture.todayVisitId },
      data: { userId: fixture.samUserId },
    });

    const after = await pull();
    expect(after.visitIds).not.toContain(fixture.todayVisitId);
  });

  it('still reports the full manifest on an incremental pull, so stale work cannot survive', async () => {
    const first = await pull();
    expect(first.visits.length).toBeGreaterThan(0);

    await adminDb.visitAssignment.updateMany({
      where: { visitId: fixture.todayVisitId },
      data: { userId: fixture.samUserId },
    });

    // Nothing Dave holds has *changed*, so an incremental pull past the overlap details
    // nothing at all — which is precisely why the manifest has to be unconditional. The
    // second assertion is the one the tombstone-free design rests on: the manifest still
    // lists the work that is live, so a device can safely delete everything absent from
    // it. Build the manifest from the detail rows instead and this is what breaks.
    const second = await pull(await dbNow());
    expect(second.visits).toHaveLength(0);
    expect(second.visitIds).not.toContain(fixture.todayVisitId);
    expect(second.visitIds).toContain(fixture.unscheduledVisitId);
  });
});

describe('pulling only what changed', () => {
  it('details nothing when nothing has moved', async () => {
    const first = await pull();
    // Past the overlap, so the seed's own writes are behind the watermark.
    const second = await pull(await dbNow());
    expect(second.visits).toHaveLength(0);
    expect(second.visitIds).toEqual(first.visitIds);
  });

  it('re-sends what the overlap covers, which is the point of having one', async () => {
    // `syncedAt` is deliberately a few seconds behind the read, so a row committed in
    // that gap is never stranded. The cost is re-sending rows written just before the
    // pull — which is exactly what the seed did.
    const first = await pull();
    const second = await pull(new Date(first.syncedAt));
    expect(second.visits.length).toBe(first.visits.length);
  });

  it('re-sends a visit whose own row changed', async () => {
    // The mark is taken before the change and past the seed, so the only thing that can
    // bring this visit back is the change itself.
    const mark = await dbNow();
    await adminDb.visit.update({
      where: { id: fixture.todayVisitId },
      data: { status: 'DISPATCHED' },
    });

    const second = await pull(mark);
    expect(second.visits.map((visit) => visit.id)).toEqual([fixture.todayVisitId]);
  });

  it('re-sends a visit when only its asset was re-labelled', async () => {
    const mark = await dbNow();

    // A new barcode on the same unit. Touches `asset_identifier` and nothing else: not
    // the visit, not the job, not the asset. A device that missed this scans the new
    // label against an old normalised value and matches nothing at all.
    await adminDb.assetIdentifier.update({
      where: { id: fixture.identifierId },
      data: { value: 'AHU-01-NEW', normalisedValue: 'AHU-01-NEW' },
    });

    const second = await pull(mark);
    expect(second.visits.map((visit) => visit.id)).toEqual([fixture.todayVisitId]);
    expect(second.visits[0]?.assets[0]?.identifiers[0]?.normalisedValue).toBe('AHU-01-NEW');
  });

  it('re-sends a visit when a photograph was filed against it', async () => {
    // Evidence is append-only and has no `updatedAt`, so nothing on the visit, the job or
    // the task moves when a photograph lands. Without the `createdAt` clause the count
    // would be right on a first pull and frozen from then on — the engineer would watch
    // "3 on file" never change and conclude their uploads had stopped.
    const mark = await dbNow();
    await addPhoto({ visitId: fixture.todayVisitId });

    const second = await pull(mark);
    expect(second.visits.map((visit) => visit.id)).toEqual([fixture.todayVisitId]);
    expect(second.visits[0]?.evidenceCount).toBe(1);
  });

  it('re-sends a visit when a photograph was filed against one of its tasks', async () => {
    const mark = await dbNow();
    await addPhoto({ taskId: fixture.taskId });

    const second = await pull(mark);
    expect(second.visits.map((visit) => visit.id)).toEqual([fixture.todayVisitId]);
    expect(second.visits[0]?.tasks[0]?.evidenceCount).toBe(1);
  });

  it('re-sends a visit when only its job changed', async () => {
    const mark = await dbNow();
    await adminDb.job.updateMany({
      where: { visits: { some: { id: fixture.todayVisitId } } },
      data: { priority: 'P1_EMERGENCY' },
    });

    const second = await pull(mark);
    expect(second.visits.map((visit) => visit.id)).toEqual([fixture.todayVisitId]);
    expect(second.visits[0]?.job.priority).toBe('P1_EMERGENCY');
  });

  it('hands back a watermark that overlaps, rather than one that could strand a commit', async () => {
    const result = await pull();
    expect(new Date(result.syncedAt).getTime()).toBeLessThan(NOW.getTime());
  });
});

describe('what a visit carries', () => {
  it('carries the access notes, which are worthless until there is no signal', async () => {
    const result = await pull();
    const visit = result.visits.find((candidate) => candidate.id === fixture.todayVisitId);
    expect(visit?.site.accessNotes).toBe('Key safe C1842, left of the loading bay.');
  });

  it('carries the normalised identifier, so a scan can resolve offline', async () => {
    const result = await pull();
    const visit = result.visits.find((candidate) => candidate.id === fixture.todayVisitId);
    expect(visit?.assets).toHaveLength(1);
    expect(visit?.assets[0]?.identifiers).toEqual([
      { kind: 'CLIENT_TAG', value: 'AHU-01', normalisedValue: 'AHU-01', isPrimary: true },
    ]);
  });

  it('carries the tasks in order, with their instructions', async () => {
    const result = await pull();
    const visit = result.visits.find((candidate) => candidate.id === fixture.todayVisitId);
    expect(visit?.tasks).toHaveLength(1);
    expect(visit?.tasks[0]?.title).toBe('Test zone 4 devices');
    expect(visit?.tasks[0]?.instructions).toBe('Per BS 5839-1.');
  });

  it('counts the evidence the office holds, rather than sending the files', async () => {
    await addPhoto({ visitId: fixture.todayVisitId });
    await addPhoto({ visitId: fixture.todayVisitId, taskId: fixture.taskId });

    const result = await pull();
    const visit = result.visits.find((candidate) => candidate.id === fixture.todayVisitId);

    expect(visit?.evidenceCount).toBe(2);
    expect(visit?.tasks[0]?.evidenceCount).toBe(1);

    // A count, and nothing that would let a lost handset reach the bytes.
    expect(JSON.stringify(result)).not.toContain('evidence/');
  });

  it('carries nothing commercial', async () => {
    const result = await pull();
    const payload = JSON.stringify(result);
    for (const word of ['cost', 'rate', 'margin', 'invoice', 'charge', 'price']) {
      expect(payload.toLowerCase()).not.toContain(word);
    }
  });
});
