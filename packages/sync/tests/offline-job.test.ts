import { describe, expect, it } from 'vitest';
import { SyncEngine } from '../src/engine';
import { MemorySyncStorage } from '../src/memory-storage';
import type { BlobKey, StoredEntry, SyncStorage } from '../src/types';
import { FakeServer, clock, mutation, upload } from './support';

/**
 * The Phase 2 exit criterion, from the blueprint:
 *
 *   *Airplane mode, complete a full job including a form, four photos and a signature,
 *   force-quit the app, reconnect, and lose nothing. Run that as a CI test.*
 *
 * This is that test. It is the claim the product's positioning rests on — reliability is
 * the largest complaint category in field service reviews — so it is written to fail
 * loudly rather than to pass easily.
 *
 * A force-quit is modelled by throwing the engine away and building a new one over the
 * same storage. That is exactly what the queue sees when iOS kills a backgrounded app:
 * the disk survives, everything the process was holding does not.
 */

const JOB = 'job-7f21';

/** Everything an engineer does on one job, in the order they do it. */
function aFullJobsWork() {
  return [
    mutation('m-01', JOB, 'visit.travel', { visitId: 'v1' }, '2026-12-16T08:12:00.000Z'),
    mutation(
      'm-02',
      JOB,
      'visit.arrive',
      { visitId: 'v1', latitude: 53.7997, longitude: -1.5492 },
      '2026-12-16T08:47:00.000Z',
    ),
    mutation('m-03', JOB, 'task.complete', { taskId: 't1' }, '2026-12-16T09:05:00.000Z'),
    mutation('m-04', JOB, 'task.complete', { taskId: 't2' }, '2026-12-16T09:20:00.000Z'),

    upload('photo-1', JOB, 2_412_880, '2026-12-16T09:22:00.000Z'),
    upload('photo-2', JOB, 3_104_552, '2026-12-16T09:23:00.000Z'),
    upload('photo-3', JOB, 2_890_117, '2026-12-16T09:24:00.000Z'),
    upload('photo-4', JOB, 1_998_430, '2026-12-16T09:25:00.000Z'),

    mutation(
      'm-05',
      JOB,
      'form.submit',
      {
        // The server dedupes on this; the schema already carries it as
        // FormResponse.clientMutationId, unique per organisation.
        clientMutationId: 'm-05',
        templateId: 'fra-v3',
        answers: {
          panelType: 'Advanced MxPro 5',
          zonesTested: 4,
          faultsFound: 'Zone 4 detector head contaminated',
          passed: false,
        },
        photos: [
          { $blob: 'photo-1' },
          { $blob: 'photo-2' },
          { $blob: 'photo-3' },
          { $blob: 'photo-4' },
        ],
      },
      '2026-12-16T09:31:00.000Z',
    ),

    upload('signature-1', JOB, 48_221, '2026-12-16T09:40:00.000Z'),
    mutation(
      'm-06',
      JOB,
      'visit.sign',
      {
        visitId: 'v1',
        signedByName: 'A. Okonkwo',
        signedByRole: 'Store Manager',
        storageKey: { $blob: 'signature-1' },
        filename: 'signature.png',
        mimeType: 'image/png',
        sizeBytes: 48_221,
      },
      '2026-12-16T09:41:00.000Z',
    ),
    mutation(
      'm-07',
      JOB,
      'visit.complete',
      { visitId: 'v1', outcome: 'FIXED', outcomeNotes: 'Head replaced, zone retested' },
      '2026-12-16T09:45:00.000Z',
    ),
  ];
}

describe('a full job done in airplane mode', () => {
  it('loses nothing across a force-quit, and lands in order', async () => {
    const disk = new MemorySyncStorage();
    const server = new FakeServer({ offline: true });
    const time = clock();

    // ---- In the plant room, no signal. ----
    const app = new SyncEngine({ storage: disk, transport: server, now: time.now });
    for (const entry of aFullJobsWork()) await app.enqueue(entry);

    await app.flush();

    expect(server.applied, 'nothing can reach a server that is not there').toHaveLength(0);
    expect(disk.size, 'but every piece of it is on the device').toBe(12);

    const beforeQuit = await app.state();
    expect(beforeQuit.pending).toBe(12);
    expect(beforeQuit.streams[0]?.oldestOccurredAt).toBe('2026-12-16T08:12:00.000Z');

    // ---- Force-quit. Everything the process held is gone; the disk is not. ----
    const restarted = new SyncEngine({
      storage: disk,
      transport: server,
      now: clock().now,
    });

    // ---- Back in the van, signal returns. ----
    server.offline = false;
    await restarted.resume();
    const report = await restarted.flush();

    expect(report.delivered).toBe(12);
    expect(report.settled).toBe(true);
    expect(disk.size, 'the queue is empty because the work is safe, not to look tidy').toBe(0);
    expect(await restarted.state()).toEqual({ pending: 0, parked: 0, streams: [] });

    // Everything arrived, once each, in the order the engineer did it.
    expect(server.applied.map((a) => a.id)).toEqual([
      'm-01',
      'm-02',
      'm-03',
      'm-04',
      'photo-1',
      'photo-2',
      'photo-3',
      'photo-4',
      'm-05',
      'signature-1',
      'm-06',
      'm-07',
    ]);
  });

  it('attaches the four photos and the signature to what they belong to', async () => {
    const disk = new MemorySyncStorage();
    const server = new FakeServer({ offline: true });

    const app = new SyncEngine({ storage: disk, transport: server, now: clock().now });
    for (const entry of aFullJobsWork()) await app.enqueue(entry);
    await app.flush();

    server.offline = false;
    const restarted = new SyncEngine({ storage: disk, transport: server, now: clock().now });
    await restarted.resume();
    await restarted.flush();

    const form = server.applied.find((a) => a.id === 'm-05');
    expect(form?.payload).toMatchObject({
      photos: [
        's3://evidence/photo-1',
        's3://evidence/photo-2',
        's3://evidence/photo-3',
        's3://evidence/photo-4',
      ],
    });

    const signed = server.applied.find((a) => a.id === 'm-06');
    expect(signed?.payload).toMatchObject({
      storageKey: 's3://evidence/signature-1',
      signedByName: 'A. Okonkwo',
    });

    // And the answers the engineer typed are exactly what the server received.
    expect(form?.payload).toMatchObject({
      answers: {
        panelType: 'Advanced MxPro 5',
        zonesTested: 4,
        faultsFound: 'Zone 4 detector head contaminated',
        passed: false,
      },
    });
  });

  it('survives losing signal part-way through the upload', async () => {
    const disk = new MemorySyncStorage();
    // The van pulls out of the yard mid-upload: the third photo times out twice.
    const server = new FakeServer({ flakyFor: { 'photo-3': 2 } });
    const time = clock();

    const app = new SyncEngine({ storage: disk, transport: server, now: time.now });
    for (const entry of aFullJobsWork()) await app.enqueue(entry);

    await app.flush();
    expect(server.applied.map((a) => a.id)).toEqual([
      'm-01',
      'm-02',
      'm-03',
      'm-04',
      'photo-1',
      'photo-2',
    ]);

    time.advance(60_000);
    await app.flush();
    time.advance(60_000);
    const report = await app.flush();

    expect(report.settled).toBe(true);
    expect(disk.size).toBe(0);
    expect(server.applied).toHaveLength(12);
    // The form still carries the right key for the photo that had to be retried.
    expect(server.applied.find((a) => a.id === 'm-05')?.payload).toMatchObject({
      photos: [
        's3://evidence/photo-1',
        's3://evidence/photo-2',
        's3://evidence/photo-3',
        's3://evidence/photo-4',
      ],
    });
  });
});

/**
 * Storage that stops accepting writes at a chosen point, the rest of the device carrying
 * on regardless. This is the nastiest ordinary failure: the server took the work, and the
 * device died before it could record that it had.
 */
class DiskThatDies implements SyncStorage {
  #dead = false;
  #writesLeft: number;

  constructor(
    private readonly inner: MemorySyncStorage,
    writesBeforeDeath: number,
  ) {
    this.#writesLeft = writesBeforeDeath;
  }

  #tick(): boolean {
    if (this.#dead) return false;
    this.#writesLeft -= 1;
    if (this.#writesLeft < 0) {
      this.#dead = true;
      return false;
    }
    return true;
  }

  async nextSequence(): Promise<number> {
    return this.inner.nextSequence();
  }
  async append(record: StoredEntry): Promise<void> {
    if (this.#tick()) await this.inner.append(record);
  }
  async pending(): Promise<readonly StoredEntry[]> {
    return this.inner.pending();
  }
  async patch(
    id: string,
    changes: Partial<Omit<StoredEntry, 'entry' | 'sequence'>>,
  ): Promise<void> {
    if (this.#tick()) await this.inner.patch(id, changes);
  }
  async remove(id: string): Promise<void> {
    if (this.#tick()) await this.inner.remove(id);
  }
  // A write like any other: the disk is dead for this too, which is what makes the
  // replay honest. Recording where a file landed and then dying is the whole point.
  async rememberBlobKey(key: BlobKey): Promise<void> {
    if (this.#tick()) await this.inner.rememberBlobKey(key);
  }
  async blobKeys(stream: string): Promise<readonly BlobKey[]> {
    return this.inner.blobKeys(stream);
  }
  async forgetBlobKeys(stream: string): Promise<void> {
    if (this.#tick()) await this.inner.forgetBlobKeys(stream);
  }
}

describe('killed in the middle of syncing', () => {
  it('replays what it cannot prove it delivered, and the server applies it once', async () => {
    const disk = new MemorySyncStorage();
    const server = new FakeServer();

    // Queue the work while the disk is healthy.
    const loader = new SyncEngine({ storage: disk, transport: server, now: clock().now });
    for (const entry of aFullJobsWork()) await loader.enqueue(entry);

    // Now the process dies four writes into the flush: the server has taken those
    // entries, but the device will never record that they went.
    const dying = new SyncEngine({
      storage: new DiskThatDies(disk, 4),
      transport: server,
      now: clock().now,
    });
    await dying.flush();

    expect(server.applied.length).toBeGreaterThan(0);
    expect(disk.size, 'the device still thinks work is outstanding').toBeGreaterThan(0);

    // Restart on the healthy disk and let it finish.
    const restarted = new SyncEngine({ storage: disk, transport: server, now: clock().now });
    const report = await restarted.flush();

    expect(report.settled).toBe(true);
    expect(disk.size).toBe(0);

    // The engine re-sent entries it could not prove had landed — at-least-once is the
    // honest guarantee — and the server applied each exactly once on its mutation id.
    expect(server.attempts.length).toBeGreaterThan(server.applied.length);
    expect(server.applied).toHaveLength(12);
    expect(new Set(server.applied.map((a) => a.id)).size).toBe(12);
  });
});
