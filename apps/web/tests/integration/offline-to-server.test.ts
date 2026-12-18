import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { SyncEngine, MemorySyncStorage } from '@cafm/sync';
import type { Mutation, SendOutcome, SyncTransport, Upload } from '@cafm/sync';
import { membershipHas, type Permission } from '@cafm/domain/permissions';
import { applyIntents } from '@cafm/domain/handset-intent';
import type { HandsetVisit } from '@cafm/domain/handset';
import { pullAssignedWork } from '../../src/server/queries/handset';
import { adminDb, withTenant } from '../../src/server/db';
import type { RequestContext, SyncSession } from '../../src/server/auth';
import { createJob } from '../../src/server/services/jobs';
import { scheduleVisit } from '../../src/server/services/visits';
import { applyMutation } from '../../src/server/sync/dispatch';
import {
  FilesystemEvidenceStore,
  evidenceKey,
  sha256,
} from '../../src/server/storage/evidence-store';

/**
 * The Phase 2 exit criterion, end to end:
 *
 *   *Airplane mode, complete a full job including a form, four photos and a signature,
 *   force-quit the app, reconnect, and lose nothing.*
 *
 * `packages/sync` proves this against a fake server. This proves it against the real
 * services, the real schema and a real Postgres with row-level security on — which is
 * where the claim either holds or does not.
 *
 * Files go through the real evidence store, pointed at a temporary directory, so the
 * bytes are written, checksummed and keyed by the same code the upload endpoint uses.
 * The only thing not exercised is HTTP itself.
 */

const ORG = '11111111-1111-1111-1111-111111111111';

let engineerCtx: RequestContext;
let fixture: {
  jobId: string;
  visitId: string;
  taskOneId: string;
  taskTwoId: string;
  templateId: string;
};

/**
 * The transport the engineer app will use, minus HTTP.
 *
 * It calls the same `applyMutation` the route calls, so what is under test is the whole
 * path from the queue to the database. `offline` is the aeroplane.
 */
class ServerTransport implements SyncTransport {
  offline = false;
  /** Every mutation that reached the dispatcher, retries included. */
  readonly attempts: string[] = [];
  readonly stored: string[] = [];

  constructor(
    private readonly session: SyncSession,
    private readonly store: FilesystemEvidenceStore,
  ) {}

  async sendMutation(mutation: Mutation): Promise<SendOutcome> {
    if (this.offline) return { status: 'unavailable', message: 'No network connection' };
    this.attempts.push(mutation.id);

    const outcome = await applyMutation(
      this.session,
      {
        id: mutation.id,
        stream: mutation.stream,
        name: mutation.name,
        payload: mutation.payload,
        occurredAt: mutation.occurredAt,
      },
      'device-callum-iphone',
    );

    if (outcome.status === 'accepted') return { status: 'accepted' };
    if (outcome.status === 'rejected') {
      return { status: 'rejected', code: outcome.code, message: outcome.message };
    }
    return { status: 'unavailable', message: 'message' in outcome ? outcome.message : 'failed' };
  }

  /**
   * What the upload endpoint does, minus the HTTP: the server derives the key, writes
   * the bytes and checksums them. The device never chooses where its file goes.
   */
  async sendUpload(upload: Upload): Promise<SendOutcome> {
    if (this.offline) return { status: 'unavailable', message: 'No network connection' };
    this.attempts.push(upload.id);

    const bytes = new Uint8Array(upload.byteLength).fill(upload.id.length);
    const key = evidenceKey({
      orgId: this.session.ctx.orgId,
      deviceId: 'device-callum-iphone',
      blobId: upload.id,
      contentType: upload.contentType,
    });
    const result = await this.store.putIfAbsent(key, bytes, upload.contentType);
    if (result.checksum !== sha256(bytes)) {
      return { status: 'rejected', code: 'content_differs', message: 'A different file is stored here' };
    }

    this.stored.push(result.storageKey);
    return { status: 'accepted', storageKey: result.storageKey };
  }
}

async function seed() {
  await adminDb.$executeRawUnsafe('TRUNCATE organisation, "user" RESTART IDENTITY CASCADE');

  await adminDb.organisation.create({
    data: { id: ORG, slug: 'entirefm', name: 'EntireFM', status: 'ACTIVE', refPrefix: 'EFM' },
  });

  const engineer = await adminDb.user.create({
    data: { email: 'callum@entirefm.co.uk', name: 'Callum Hughes' },
  });
  await adminDb.membership.create({
    data: { orgId: ORG, userId: engineer.id, role: 'ENGINEER', joinedAt: new Date() },
  });
  const owner = await adminDb.user.create({
    data: { email: 'pete@entirefm.co.uk', name: 'Pete Currey' },
  });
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
  const ownerCtx: RequestContext = {
    membershipId: 'm-owner', userId: owner.id, orgId: ORG, role: 'OWNER',
    scopes: [], clientId: null, subcontractorId: null, email: owner.email,
  };

  const job = await withTenant(ORG, (db) =>
    createJob(db, ownerCtx, {
      clientId: client.id, siteId: site.id,
      title: 'Fire alarm panel showing zone 4 fault', priority: 'P2_URGENT',
    }),
  );
  const visit = await withTenant(ORG, (db) =>
    scheduleVisit(db, ownerCtx, { jobId: job.id, assignees: [{ userId: engineer.id }] }),
  );
  const taskOne = await adminDb.task.create({
    data: { orgId: ORG, jobId: job.id, visitId: visit.id, sequence: 1, title: 'Test zone 4 detector head' },
  });
  const taskTwo = await adminDb.task.create({
    data: { orgId: ORG, jobId: job.id, visitId: visit.id, sequence: 2, title: 'Replace contaminated head' },
  });

  fixture = {
    jobId: job.id, visitId: visit.id,
    taskOneId: taskOne.id, taskTwoId: taskTwo.id, templateId: template.id,
  };
}

function sessionFor(ctx: RequestContext): SyncSession {
  return {
    ctx,
    allows: (permission: Permission) =>
      membershipHas({ role: ctx.role, scopes: ctx.scopes }, permission),
    run: (fn) => withTenant(ctx.orgId, (db) => fn(db, ctx)),
  };
}

/** Everything Callum does on the job, in the order he does it, with no signal. */
function aFullJobsWork(): (Mutation | Upload)[] {
  const stream = fixture.jobId;
  const photo = (n: number, bytes: number, at: string): Upload => ({
    type: 'upload',
    id: `photo-${n}`,
    stream,
    localUri: `file:///var/mobile/photo-${n}.jpg`,
    contentType: 'image/jpeg',
    byteLength: bytes,
    capturedAt: at,
  });
  const attach = (n: number, at: string): Mutation => ({
    type: 'mutation',
    id: `m-photo-${n}`,
    stream,
    name: 'evidence.attach',
    occurredAt: at,
    payload: {
      kind: 'PHOTO',
      storageKey: { $blob: `photo-${n}` },
      filename: `photo-${n}.jpg`,
      mimeType: 'image/jpeg',
      sizeBytes: 2_000_000 + n,
      jobId: fixture.jobId,
      visitId: fixture.visitId,
      capturedAt: at,
    },
  });

  return [
    { type: 'mutation', id: 'm-01', stream, name: 'visit.travel', occurredAt: '2026-12-16T08:12:00.000Z', payload: { visitId: fixture.visitId } },
    { type: 'mutation', id: 'm-02', stream, name: 'visit.arrive', occurredAt: '2026-12-16T08:47:00.000Z', payload: { visitId: fixture.visitId, latitude: 53.7997, longitude: -1.5492, accuracyM: 14, mocked: false } },
    { type: 'mutation', id: 'm-03', stream, name: 'task.complete', occurredAt: '2026-12-16T09:05:00.000Z', payload: { taskId: fixture.taskOneId } },
    { type: 'mutation', id: 'm-04', stream, name: 'task.complete', occurredAt: '2026-12-16T09:20:00.000Z', payload: { taskId: fixture.taskTwoId } },

    photo(1, 2_412_880, '2026-12-16T09:22:00.000Z'),
    attach(1, '2026-12-16T09:22:00.000Z'),
    photo(2, 3_104_552, '2026-12-16T09:23:00.000Z'),
    attach(2, '2026-12-16T09:23:00.000Z'),
    photo(3, 2_890_117, '2026-12-16T09:24:00.000Z'),
    attach(3, '2026-12-16T09:24:00.000Z'),
    photo(4, 1_998_430, '2026-12-16T09:25:00.000Z'),
    attach(4, '2026-12-16T09:25:00.000Z'),

    {
      type: 'mutation', id: 'm-form', stream, name: 'form.submit',
      occurredAt: '2026-12-16T09:31:00.000Z',
      payload: {
        clientMutationId: 'm-form',
        templateId: fixture.templateId,
        jobId: fixture.jobId,
        visitId: fixture.visitId,
        answers: {
          panelType: 'Advanced MxPro 5',
          zonesTested: 4,
          faultsFound: 'Zone 4 detector head contaminated',
          passed: false,
        },
      },
    },

    {
      type: 'upload', id: 'signature-1', stream,
      localUri: 'file:///var/mobile/signature-1.png',
      contentType: 'image/png', byteLength: 48_221,
      capturedAt: '2026-12-16T09:40:00.000Z',
    },
    {
      type: 'mutation', id: 'm-sign', stream, name: 'visit.sign',
      occurredAt: '2026-12-16T09:41:00.000Z',
      payload: {
        visitId: fixture.visitId,
        signedByName: 'A. Okonkwo',
        signedByRole: 'Site Manager',
        storageKey: { $blob: 'signature-1' },
        filename: 'signature-1.png',
        mimeType: 'image/png',
        sizeBytes: 48_221,
      },
    },

    {
      type: 'mutation', id: 'm-complete', stream, name: 'visit.complete',
      occurredAt: '2026-12-16T09:45:00.000Z',
      payload: {
        visitId: fixture.visitId,
        outcome: 'FIXED',
        outcomeNotes: 'Head replaced, zone retested and clear',
      },
    },
  ];
}

async function freshStore(): Promise<FilesystemEvidenceStore> {
  return new FilesystemEvidenceStore(await mkdtemp(join(tmpdir(), 'cafm-e2e-evidence-')));
}

const clock = () => {
  let t = 1_765_000_000_000;
  return { now: () => t, advance: (ms: number) => { t += ms; } };
};

beforeEach(seed);

describe('a full job done offline, then synced for real', () => {
  it('loses nothing across a force-quit and lands in the database', async () => {
    const disk = new MemorySyncStorage();
    const transport = new ServerTransport(sessionFor(engineerCtx), await freshStore());
    transport.offline = true;

    // ---- In the plant room. ----
    const app = new SyncEngine({ storage: disk, transport, now: clock().now });
    const work = aFullJobsWork();
    for (const entry of work) await app.enqueue(entry);
    await app.flush();

    expect(disk.size, 'all of it is on the handset').toBe(work.length);
    expect(await adminDb.syncMutation.count({ where: { orgId: ORG } })).toBe(0);
    const untouched = await adminDb.visit.findFirstOrThrow({ where: { id: fixture.visitId } });
    expect(untouched.status).toBe('PLANNED');

    // ---- Force-quit: the process is gone, the disk is not. ----
    const restarted = new SyncEngine({ storage: disk, transport, now: clock().now });

    // ---- Back in the van. ----
    transport.offline = false;
    await restarted.resume();
    const report = await restarted.flush();

    expect(report.settled).toBe(true);
    expect(report.delivered).toBe(work.length);
    expect(disk.size, 'the queue is empty because the work is safe').toBe(0);

    // ---- What the office sees. ----
    const visit = await adminDb.visit.findFirstOrThrow({ where: { id: fixture.visitId } });
    expect(visit.status).toBe('COMPLETED');
    expect(visit.outcome).toBe('FIXED');
    expect(visit.travelStartedAt?.toISOString()).toBe('2026-12-16T08:12:00.000Z');
    expect(visit.arrivedAt?.toISOString()).toBe('2026-12-16T08:47:00.000Z');
    expect(visit.arrivalLatitude).toBeCloseTo(53.7997, 4);

    const job = await adminDb.job.findFirstOrThrow({ where: { id: fixture.jobId } });
    expect(job.attendedAt?.toISOString(), 'attendance is derived from the visit').toBe(
      '2026-12-16T08:47:00.000Z',
    );

    const tasks = await adminDb.task.findMany({ where: { orgId: ORG }, orderBy: { sequence: 'asc' } });
    expect(tasks.map((t) => t.status)).toEqual(['COMPLETED', 'COMPLETED']);
    expect(tasks[0]?.completedAt?.toISOString()).toBe('2026-12-16T09:05:00.000Z');

    const forms = await adminDb.formResponse.findMany({ where: { orgId: ORG } });
    expect(forms).toHaveLength(1);
    expect(forms[0]?.answers).toEqual({
      panelType: 'Advanced MxPro 5',
      zonesTested: 4,
      faultsFound: 'Zone 4 detector head contaminated',
      passed: false,
    });

    const evidence = await adminDb.evidence.findMany({
      where: { orgId: ORG },
      orderBy: { capturedAt: 'asc' },
    });
    expect(evidence.map((e) => e.kind)).toEqual([
      'PHOTO', 'PHOTO', 'PHOTO', 'PHOTO', 'SIGNATURE',
    ]);
    // Every photo points at a file that is actually in the store, by the key the server
    // chose — not by anything the handset made up.
    for (const item of evidence) {
      expect(item.storageKey).toMatch(new RegExp(`^evidence/${ORG}/[0-9a-f]{40}\\.`));
      expect(item.visitId).toBe(fixture.visitId);
    }
    expect(new Set(transport.stored).size, 'five distinct files were written').toBe(5);
  });

  it('applies each mutation once even when the handset re-sends the lot', async () => {
    const disk = new MemorySyncStorage();
    const transport = new ServerTransport(sessionFor(engineerCtx), await freshStore());

    const app = new SyncEngine({ storage: disk, transport, now: clock().now });
    const work = aFullJobsWork();
    for (const entry of work) await app.enqueue(entry);
    await app.flush();

    const evidenceAfterFirst = await adminDb.evidence.count({ where: { orgId: ORG } });
    const auditAfterFirst = await adminDb.auditEvent.count({ where: { orgId: ORG } });

    // The device never recorded that any of it landed — a crash between the server
    // committing and the queue being cleared — so it sends everything again.
    const second = new SyncEngine({ storage: new MemorySyncStorage(), transport, now: clock().now });
    for (const entry of work) await second.enqueue(entry);
    const report = await second.flush();

    expect(report.delivered).toBe(work.length);
    expect(await adminDb.evidence.count({ where: { orgId: ORG } })).toBe(evidenceAfterFirst);
    expect(await adminDb.formResponse.count({ where: { orgId: ORG } })).toBe(1);
    expect(await adminDb.task.count({ where: { orgId: ORG, status: 'COMPLETED' } })).toBe(2);
    expect(
      await adminDb.auditEvent.count({ where: { orgId: ORG } }),
      'a replay writes no new audit events',
    ).toBe(auditAfterFirst);
  });

  it('parks the job and keeps the rest when the server refuses something', async () => {
    const disk = new MemorySyncStorage();
    const transport = new ServerTransport(sessionFor(engineerCtx), await freshStore());
    const app = new SyncEngine({ storage: disk, transport, now: clock().now });

    // Completing a visit that was never arrived at is refused on its merits.
    await app.enqueue({
      type: 'mutation', id: 'bad-1', stream: fixture.jobId, name: 'visit.complete',
      occurredAt: '2026-12-16T09:45:00.000Z',
      payload: { visitId: fixture.visitId, outcome: 'FIXED' },
    });
    await app.enqueue({
      type: 'mutation', id: 'after-1', stream: fixture.jobId, name: 'task.complete',
      occurredAt: '2026-12-16T09:50:00.000Z',
      payload: { taskId: fixture.taskOneId },
    });

    const report = await app.flush();

    expect(report.parked).toBe(2);
    expect(report.delivered).toBe(0);

    const state = await app.state();
    expect(state.streams[0]?.rejection?.code).toBe('visit_transition_invalid');

    // Nothing was half-applied, and the queue still holds the work for the engineer.
    expect(await adminDb.task.count({ where: { orgId: ORG, status: 'COMPLETED' } })).toBe(0);
    expect(await adminDb.syncMutation.count({ where: { orgId: ORG } })).toBe(0);
    expect(disk.size).toBe(2);
  });
});

/**
 * What the engineer saw while offline, against what the office ended up with.
 *
 * The handset renders a mirrored visit with its unsent queue laid over it, so the overlay
 * is a second implementation of what each mutation means. If the two disagree, an engineer
 * reads one story on the phone and the client reads another on the certificate — and the
 * disagreement would never surface in a test of either side alone.
 *
 * So: take one mutation sequence, apply it both ways, and require the same answer.
 */
describe('what the screen promised and what the server recorded', () => {
  const AT = new Date('2026-12-16T12:00:00Z');

  const visible = (visit: HandsetVisit) => ({
    status: visit.status,
    travelStartedAt: visit.travelStartedAt,
    arrivedAt: visit.arrivedAt,
    // The position too: `applyIntents` lays it over the mirror itself, so it is a second
    // implementation of the same rule and exactly the kind of thing this test exists for.
    arrivalLatitude: visit.arrivalLatitude,
    arrivalLongitude: visit.arrivalLongitude,
    arrivalAccuracyM: visit.arrivalAccuracyM,
    arrivalMocked: visit.arrivalMocked,
    departedAt: visit.departedAt,
    outcome: visit.outcome,
    outcomeNotes: visit.outcomeNotes,
    recommendation: visit.recommendation,
    signedByName: visit.signedByName,
    signedByRole: visit.signedByRole,
    signedAt: visit.signedAt,
    tasks: visit.tasks.map((task) => ({
      id: task.id,
      status: task.status,
      completedAt: task.completedAt,
      skippedReason: task.skippedReason,
    })),
  });

  const pull = () =>
    withTenant(ORG, (db) => pullAssignedWork(db, engineerCtx, { now: AT }));

  const mirrored = async (): Promise<HandsetVisit> => {
    const result = await pull();
    const visit = result.visits.find((candidate) => candidate.id === fixture.visitId);
    if (!visit) throw new Error('the engineer cannot see their own visit');
    return visit;
  };

  it('agrees once the queue has drained', async () => {
    const before = await mirrored();
    const work = aFullJobsWork();
    const intents = work
      .filter((entry): entry is Mutation => entry.type === 'mutation')
      .map((entry) => ({
        name: entry.name,
        payload: entry.payload,
        occurredAt: entry.occurredAt,
      }));

    // What the handset showed in the plant room, with nothing sent.
    const promised = applyIntents(before, intents);
    expect(promised.status).toBe('COMPLETED');

    // Now actually send it.
    const transport = new ServerTransport(sessionFor(engineerCtx), await freshStore());
    const app = new SyncEngine({
      storage: new MemorySyncStorage(),
      transport,
      now: clock().now,
    });
    for (const entry of work) await app.enqueue(entry);
    await app.flush();

    const recorded = await mirrored();

    expect(visible(promised)).toEqual(visible(recorded));
  });

  it('agrees about a task that could not be done', async () => {
    const before = await mirrored();
    const stream = fixture.jobId;
    const work: Mutation[] = [
      {
        type: 'mutation', id: 's-01', stream, name: 'visit.arrive',
        occurredAt: '2026-12-16T08:47:00.000Z',
        payload: { visitId: fixture.visitId },
      },
      {
        type: 'mutation', id: 's-02', stream, name: 'task.skip',
        occurredAt: '2026-12-16T09:05:00.000Z',
        payload: { taskId: fixture.taskOneId, reason: 'No access' },
      },
    ];

    const promised = applyIntents(
      before,
      work.map((entry) => ({
        name: entry.name,
        payload: entry.payload,
        occurredAt: entry.occurredAt,
      })),
    );

    const transport = new ServerTransport(sessionFor(engineerCtx), await freshStore());
    const app = new SyncEngine({
      storage: new MemorySyncStorage(),
      transport,
      now: clock().now,
    });
    for (const entry of work) await app.enqueue(entry);
    await app.flush();

    expect(visible(promised)).toEqual(visible(await mirrored()));
  });
});
