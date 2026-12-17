import { beforeEach, describe, expect, it } from 'vitest';
import { adminDb, withTenant } from '../../src/server/db';
import type { RequestContext, SyncSession } from '../../src/server/auth';
import type { Permission } from '@cafm/domain/permissions';
import { membershipHas } from '@cafm/domain/permissions';
import { createJob } from '../../src/server/services/jobs';
import { scheduleVisit } from '../../src/server/services/visits';
import { applyBatch, applyMutation, type IncomingMutation } from '../../src/server/sync/dispatch';

/**
 * The sync endpoint against a real database: deduplication, refusal, ordering and
 * tenancy. The cookie-reading part of `openSyncSession` is not exercised here — the
 * session is built by hand, exactly as the other integration tests build a context — so
 * what is under test is the dispatch, which is where the mistakes would be expensive.
 */

const ORG = '11111111-1111-1111-1111-111111111111';
const OTHER_ORG = '22222222-2222-2222-2222-222222222222';

let engineerCtx: RequestContext;
let otherOrgCtx: RequestContext;
let fixture: { jobId: string; visitId: string; taskId: string; templateId: string };

function sessionFor(ctx: RequestContext): SyncSession {
  return {
    ctx,
    allows: (permission: Permission) =>
      membershipHas({ role: ctx.role, scopes: ctx.scopes }, permission),
    run: (fn) => withTenant(ctx.orgId, (db) => fn(db, ctx)),
  };
}

async function seed() {
  await adminDb.$executeRawUnsafe('TRUNCATE organisation, "user" RESTART IDENTITY CASCADE');

  await adminDb.organisation.createMany({
    data: [
      { id: ORG, slug: 'entirefm', name: 'EntireFM', status: 'ACTIVE', refPrefix: 'EFM' },
      { id: OTHER_ORG, slug: 'rival-fm', name: 'Rival FM', status: 'ACTIVE', refPrefix: 'RFM' },
    ],
  });

  const engineer = await adminDb.user.create({
    data: { email: 'callum@entirefm.co.uk', name: 'Callum Hughes' },
  });
  await adminDb.membership.create({
    data: { orgId: ORG, userId: engineer.id, role: 'ENGINEER', joinedAt: new Date() },
  });

  const rival = await adminDb.user.create({ data: { email: 'eng@rivalfm.co.uk', name: 'Someone Else' } });
  await adminDb.membership.create({
    data: { orgId: OTHER_ORG, userId: rival.id, role: 'ENGINEER', joinedAt: new Date() },
  });

  const owner = await adminDb.user.create({ data: { email: 'pete@entirefm.co.uk', name: 'Pete Currey' } });
  await adminDb.membership.create({
    data: { orgId: ORG, userId: owner.id, role: 'OWNER', joinedAt: new Date() },
  });

  const client = await adminDb.client.create({ data: { orgId: ORG, name: 'Northgate Retail Group' } });
  const site = await adminDb.site.create({
    data: {
      orgId: ORG, clientId: client.id, name: 'Leeds Central',
      addressLine1: '42 Briggate', postcode: 'LS1 6ER',
    },
  });

  const template = await adminDb.formTemplate.create({
    data: {
      orgId: ORG, code: 'FIRE-ALARM-SERVICE', name: 'Fire alarm service record',
      version: 3, definition: { fields: [] }, isPublished: true, publishedAt: new Date(),
    },
  });

  engineerCtx = {
    membershipId: 'm-engineer', userId: engineer.id, orgId: ORG, role: 'ENGINEER',
    scopes: [], clientId: null, subcontractorId: null, email: engineer.email,
  };
  otherOrgCtx = {
    membershipId: 'm-rival', userId: rival.id, orgId: OTHER_ORG, role: 'ENGINEER',
    scopes: [], clientId: null, subcontractorId: null, email: rival.email,
  };

  const ownerCtx: RequestContext = {
    membershipId: 'm-owner', userId: owner.id, orgId: ORG, role: 'OWNER',
    scopes: [], clientId: null, subcontractorId: null, email: owner.email,
  };

  const job = await withTenant(ORG, (db) =>
    createJob(db, ownerCtx, {
      clientId: client.id, siteId: site.id, title: 'Fire alarm zone 4 fault', priority: 'P2_URGENT',
    }),
  );
  const visit = await withTenant(ORG, (db) =>
    scheduleVisit(db, ownerCtx, { jobId: job.id, assignees: [{ userId: engineer.id }] }),
  );
  const task = await adminDb.task.create({
    data: { orgId: ORG, jobId: job.id, visitId: visit.id, title: 'Test zone 4 detector head' },
  });

  fixture = { jobId: job.id, visitId: visit.id, taskId: task.id, templateId: template.id };
}

function m(
  id: string,
  name: string,
  payload: unknown,
  occurredAt = '2026-12-16T09:00:00.000Z',
  stream = 'job-1',
): IncomingMutation {
  return { id, stream, name, payload, occurredAt };
}

beforeEach(seed);

describe('applying one mutation', () => {
  it('does the work and records the mutation id', async () => {
    const result = await applyMutation(
      sessionFor(engineerCtx),
      m('mut-1', 'visit.arrive', { visitId: fixture.visitId }),
      'device-a',
    );

    expect(result.status).toBe('accepted');

    const visit = await adminDb.visit.findFirstOrThrow({ where: { id: fixture.visitId } });
    expect(visit.status).toBe('ON_SITE');
    expect(visit.arrivedAt?.toISOString()).toBe('2026-12-16T09:00:00.000Z');

    const record = await adminDb.syncMutation.findFirstOrThrow({
      where: { orgId: ORG, clientMutationId: 'mut-1' },
    });
    expect(record.name).toBe('visit.arrive');
    expect(record.deviceId).toBe('device-a');
  });

  it('records when the engineer did it, not when it arrived', async () => {
    await applyMutation(
      sessionFor(engineerCtx),
      m('mut-1', 'visit.arrive', { visitId: fixture.visitId }, '2026-12-16T08:47:00.000Z'),
      null,
    );

    const visit = await adminDb.visit.findFirstOrThrow({ where: { id: fixture.visitId } });
    expect(visit.arrivedAt?.toISOString()).toBe('2026-12-16T08:47:00.000Z');
  });

  it('refuses a mutation this server does not handle', async () => {
    const result = await applyMutation(
      sessionFor(engineerCtx),
      m('mut-1', 'job.delete', { jobId: fixture.jobId }),
      null,
    );

    expect(result).toMatchObject({ status: 'rejected', code: 'unknown_mutation' });
    expect(await adminDb.syncMutation.count({ where: { orgId: ORG } })).toBe(0);
  });

  it.each(['__proto__', 'constructor', 'toString'])(
    'refuses %s, which a bare index would have resolved to something inherited',
    async (name) => {
      // Looked up with `Object.hasOwn`, so these are names rather than reachable members.
      // A bare index returns a truthy non-handler, and the dispatcher would treat the
      // resulting crash as a retryable failure: the entry would sit at the head of the
      // stream retrying for ever, blocking every mutation behind it.
      const result = await applyMutation(
        sessionFor(engineerCtx),
        m('mut-1', name, { visitId: fixture.visitId }),
        null,
      );

      expect(result).toMatchObject({ status: 'rejected', code: 'unknown_mutation' });
      expect(await adminDb.syncMutation.count({ where: { orgId: ORG } })).toBe(0);
    },
  );

  it('refuses a payload that is not what the mutation expects', async () => {
    const result = await applyMutation(
      sessionFor(engineerCtx),
      m('mut-1', 'visit.arrive', { visitId: 'not-a-uuid' }),
      null,
    );

    expect(result).toMatchObject({ status: 'rejected', code: 'invalid_payload' });
  });

  it('refuses a mutation the membership has no permission for', async () => {
    const withoutPermission: SyncSession = { ...sessionFor(engineerCtx), allows: () => false };

    const result = await applyMutation(
      withoutPermission,
      m('mut-1', 'visit.arrive', { visitId: fixture.visitId }),
      null,
    );

    expect(result).toMatchObject({ status: 'rejected', code: 'forbidden' });
    const visit = await adminDb.visit.findFirstOrThrow({ where: { id: fixture.visitId } });
    expect(visit.status).toBe('PLANNED');
  });
});

describe('the same mutation arriving twice', () => {
  it('applies it once and returns the first answer again', async () => {
    const session = sessionFor(engineerCtx);
    const mutation = m('mut-1', 'task.complete', { taskId: fixture.taskId });

    const first = await applyMutation(session, mutation, null);
    const second = await applyMutation(session, mutation, null);

    expect(first).toMatchObject({ status: 'accepted', replayed: false });
    expect(second).toMatchObject({ status: 'accepted', replayed: true });
    if (first.status === 'accepted' && second.status === 'accepted') {
      expect(second.result).toEqual(first.result);
    }

    expect(await adminDb.syncMutation.count({ where: { orgId: ORG } })).toBe(1);
    // One audit event, not two: the replay did not re-run the handler.
    expect(
      await adminDb.auditEvent.count({ where: { orgId: ORG, action: 'task.completed' } }),
    ).toBe(1);
  });

  it('does not move a timestamp later when the device re-sends', async () => {
    const session = sessionFor(engineerCtx);

    await applyMutation(
      session,
      m('mut-1', 'visit.arrive', { visitId: fixture.visitId }, '2026-12-16T08:47:00.000Z'),
      null,
    );
    // A different mutation id for the same real-world event — the pathological case,
    // where the dedupe table cannot help and the service itself has to hold the line.
    await applyMutation(
      session,
      m('mut-2', 'visit.arrive', { visitId: fixture.visitId }, '2026-12-16T11:30:00.000Z'),
      null,
    );

    const visit = await adminDb.visit.findFirstOrThrow({ where: { id: fixture.visitId } });
    expect(visit.arrivedAt?.toISOString()).toBe('2026-12-16T08:47:00.000Z');
  });

  it('keeps mutation ids separate between tenants', async () => {
    await applyMutation(
      sessionFor(engineerCtx),
      m('shared-id', 'visit.arrive', { visitId: fixture.visitId }),
      null,
    );

    // The same id from another organisation is a different mutation entirely, and must
    // not be swallowed as a duplicate.
    const result = await applyMutation(
      sessionFor(otherOrgCtx),
      m('shared-id', 'visit.arrive', { visitId: fixture.visitId }),
      null,
    );

    // Rejected because the visit is not theirs — but reached the handler, which is the
    // point: it was not mistaken for a replay.
    expect(result.status).toBe('rejected');
    expect(await adminDb.syncMutation.count({ where: { clientMutationId: 'shared-id' } })).toBe(1);
  });
});

describe('a refusal leaves nothing behind', () => {
  it('rolls the mutation record back, so the engineer can fix it and send again', async () => {
    const session = sessionFor(engineerCtx);

    // A visit cannot be completed before it has started.
    const refused = await applyMutation(
      session,
      m('mut-1', 'visit.complete', { visitId: fixture.visitId, outcome: 'FIXED' }),
      null,
    );
    expect(refused.status).toBe('rejected');
    expect(await adminDb.syncMutation.count({ where: { orgId: ORG } })).toBe(0);

    // The engineer arrives properly, then re-sends the same completion. It must work:
    // had the refusal been recorded, this would come back as a replay and never run.
    await applyMutation(session, m('mut-0', 'visit.arrive', { visitId: fixture.visitId }), null);
    const accepted = await applyMutation(
      session,
      m('mut-1', 'visit.complete', { visitId: fixture.visitId, outcome: 'FIXED' }),
      null,
    );

    expect(accepted.status).toBe('accepted');
    const visit = await adminDb.visit.findFirstOrThrow({ where: { id: fixture.visitId } });
    expect(visit.outcome).toBe('FIXED');
  });
});

describe('a batch', () => {
  it('stops a job at the first entry that does not go through', async () => {
    const results = await applyBatch(
      sessionFor(engineerCtx),
      [
        // Completing before arriving is refused, so the task behind it is not attempted.
        m('b1', 'visit.complete', { visitId: fixture.visitId, outcome: 'FIXED' }, undefined, 'job-1'),
        m('b2', 'task.complete', { taskId: fixture.taskId }, undefined, 'job-1'),
      ],
      null,
    );

    expect(results[0]).toMatchObject({ status: 'rejected' });
    expect(results[1]).toMatchObject({ status: 'skipped' });

    const task = await adminDb.task.findFirstOrThrow({ where: { id: fixture.taskId } });
    expect(task.status).toBe('PENDING');
  });

  it('does not let one job hold up another', async () => {
    const results = await applyBatch(
      sessionFor(engineerCtx),
      [
        m('b1', 'visit.complete', { visitId: fixture.visitId, outcome: 'FIXED' }, undefined, 'job-1'),
        m('b2', 'task.complete', { taskId: fixture.taskId }, undefined, 'job-2'),
      ],
      null,
    );

    expect(results[0]).toMatchObject({ status: 'rejected' });
    expect(results[1]).toMatchObject({ status: 'accepted' });
  });

  it('answers in the order it was asked', async () => {
    const results = await applyBatch(
      sessionFor(engineerCtx),
      [
        m('b1', 'visit.travel', { visitId: fixture.visitId }, undefined, 'job-1'),
        m('b2', 'visit.arrive', { visitId: fixture.visitId }, undefined, 'job-1'),
        m('b3', 'task.complete', { taskId: fixture.taskId }, undefined, 'job-1'),
      ],
      null,
    );

    expect(results.map((r) => r.id)).toEqual(['b1', 'b2', 'b3']);
    expect(results.every((r) => r.status === 'accepted')).toBe(true);
  });
});

describe('forms and evidence', () => {
  it('records a submitted form against the job, once', async () => {
    const session = sessionFor(engineerCtx);
    const payload = {
      clientMutationId: 'form-1',
      templateId: fixture.templateId,
      jobId: fixture.jobId,
      visitId: fixture.visitId,
      answers: { panelType: 'Advanced MxPro 5', zonesTested: 4, passed: false },
    };

    await applyMutation(session, m('mut-1', 'form.submit', payload), null);
    // Same work, a different mutation id — the device regenerated it after a crash.
    // `FormResponse.clientMutationId` is what stops this becoming two records.
    await applyMutation(session, m('mut-2', 'form.submit', payload), null);

    const responses = await adminDb.formResponse.findMany({ where: { orgId: ORG } });
    expect(responses).toHaveLength(1);
    expect(responses[0]?.answers).toEqual({
      panelType: 'Advanced MxPro 5',
      zonesTested: 4,
      passed: false,
    });
    expect(responses[0]?.submittedByUserId).toBe(engineerCtx.userId);
  });

  it('attaches a photo to the job and will not attach the same file twice', async () => {
    const session = sessionFor(engineerCtx);
    const payload = {
      kind: 'PHOTO',
      storageKey: 'evidence/org-1/photo-1.jpg',
      filename: 'photo-1.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 2_412_880,
      jobId: fixture.jobId,
      visitId: fixture.visitId,
      caption: 'Burnt contactor',
    };

    await applyMutation(session, m('mut-1', 'evidence.attach', payload), null);
    await applyMutation(session, m('mut-2', 'evidence.attach', payload), null);

    const evidence = await adminDb.evidence.findMany({ where: { orgId: ORG } });
    expect(evidence).toHaveLength(1);
    expect(evidence[0]?.kind).toBe('PHOTO');
    expect(evidence[0]?.caption).toBe('Burnt contactor');
  });

  it('refuses evidence that belongs to nothing', async () => {
    const result = await applyMutation(
      sessionFor(engineerCtx),
      m('mut-1', 'evidence.attach', {
        kind: 'PHOTO',
        storageKey: 'evidence/loose.jpg',
        filename: 'loose.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 1_000,
      }),
      null,
    );

    expect(result).toMatchObject({ status: 'rejected', code: 'evidence_unattached' });
  });
});
