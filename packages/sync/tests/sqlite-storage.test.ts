import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SyncEngine } from '../src/engine';
import { SqliteSyncStorage } from '../src/sqlite-storage';
import { NodeSqlDriver } from './sqlite-driver';
import { FakeServer, clock, mutation, upload } from './support';

/**
 * The durable queue, against real SQLite.
 *
 * `MemorySyncStorage` lets the engine tests model a force-quit by discarding the engine
 * and keeping the store. This goes further: the database file is *closed and reopened*,
 * which is the only way to find out whether what the engineer was told was saved is
 * actually on the disk.
 */

let directory: string;
let drivers: NodeSqlDriver[] = [];

function openDriver(): NodeSqlDriver {
  const driver = new NodeSqlDriver(join(directory, 'queue.db'));
  drivers.push(driver);
  return driver;
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'cafm-queue-'));
  drivers = [];
});

afterEach(() => {
  for (const driver of drivers) {
    try {
      driver.close();
    } catch {
      // Already closed by the test.
    }
  }
});

describe('the queue on disk', () => {
  it('holds an entry that was enqueued before the process died', async () => {
    const first = openDriver();
    const storage = await SqliteSyncStorage.open(first);
    const engine = new SyncEngine({
      storage,
      transport: new FakeServer({ offline: true }),
      now: clock().now,
    });

    await engine.enqueue(mutation('m1', 'job-1', 'visit.arrive'));
    // The app is killed. Not closed politely — but SQLite's write-ahead log does not
    // need politeness, which is exactly why it is the right choice here.
    first.close();

    const reopened = await SqliteSyncStorage.open(openDriver());
    const pending = await reopened.pending();

    expect(pending).toHaveLength(1);
    expect(pending[0]?.entry.id).toBe('m1');
    expect(pending[0]?.entry.type).toBe('mutation');
  });

  it('keeps the order the work was done in, across a restart', async () => {
    const storage = await SqliteSyncStorage.open(openDriver());
    const engine = new SyncEngine({
      storage,
      transport: new FakeServer({ offline: true }),
      now: clock().now,
    });

    for (const id of ['m1', 'm2', 'm3', 'm4']) {
      await engine.enqueue(mutation(id, 'job-1', 'task.complete'));
    }
    drivers[0]!.close();

    const reopened = await SqliteSyncStorage.open(openDriver());
    expect((await reopened.pending()).map((e) => e.entry.id)).toEqual(['m1', 'm2', 'm3', 'm4']);
  });

  it('never reuses a sequence number, even after the queue has drained', async () => {
    const storage = await SqliteSyncStorage.open(openDriver());
    const server = new FakeServer();
    const engine = new SyncEngine({ storage, transport: server, now: clock().now });

    await engine.enqueue(mutation('m1', 'job-1', 'visit.arrive'));
    await engine.flush();
    expect(await storage.pending()).toHaveLength(0);

    // `max(sequence) + 1` would hand out 1 again here, and the new entry would sort
    // ahead of anything still queued from before.
    await engine.enqueue(mutation('m2', 'job-1', 'visit.complete'));
    const pending = await storage.pending();
    expect(pending[0]?.sequence).toBe(2);
  });

  it('remembers backoff and the reason across a restart', async () => {
    const storage = await SqliteSyncStorage.open(openDriver());
    const engine = new SyncEngine({
      storage,
      transport: new FakeServer({ offline: true }),
      now: clock().now,
    });

    await engine.enqueue(mutation('m1', 'job-1', 'visit.arrive'));
    await engine.flush();
    drivers[0]!.close();

    const reopened = await SqliteSyncStorage.open(openDriver());
    const [record] = await reopened.pending();

    expect(record?.state).toBe('waiting');
    expect(record?.attempts).toBe(1);
    expect(record?.notBefore).toBeGreaterThan(0);
    expect(record?.lastError).toBe('The Internet connection appears to be offline.');
  });

  it('remembers why a stream is parked, so the app can still say so', async () => {
    const storage = await SqliteSyncStorage.open(openDriver());
    const engine = new SyncEngine({
      storage,
      transport: new FakeServer({
        reject: { m1: { code: 'competency_missing', message: 'No valid FGas certificate' } },
      }),
      now: clock().now,
    });

    await engine.enqueue(mutation('m1', 'job-1', 'visit.complete'));
    await engine.flush();
    drivers[0]!.close();

    const reopened = await SqliteSyncStorage.open(openDriver());
    const resumed = new SyncEngine({
      storage: reopened,
      transport: new FakeServer(),
      now: clock().now,
    });

    const state = await resumed.state();
    expect(state.parked).toBe(1);
    expect(state.streams[0]?.rejection).toEqual({
      code: 'competency_missing',
      message: 'No valid FGas certificate',
    });
  });

  it('keeps an uploaded file\'s key after the entry has gone', async () => {
    const storage = await SqliteSyncStorage.open(openDriver());
    await storage.rememberBlobKey({
      blobId: 'photo-1',
      stream: 'job-1',
      storageKey: 'evidence/org/abc.jpg',
    });
    drivers[0]!.close();

    const reopened = await SqliteSyncStorage.open(openDriver());
    expect(await reopened.blobKeys('job-1')).toEqual([
      { blobId: 'photo-1', stream: 'job-1', storageKey: 'evidence/org/abc.jpg' },
    ]);
    expect(await reopened.blobKeys('job-2')).toEqual([]);
  });

  it('ignores a second append of the same entry', async () => {
    const storage = await SqliteSyncStorage.open(openDriver());
    const record = {
      entry: mutation('m1', 'job-1', 'visit.arrive'),
      state: 'ready' as const,
      attempts: 0,
      notBefore: 0,
      lastError: null,
      rejection: null,
      sequence: 1,
    };

    await storage.append(record);
    await storage.append({ ...record, sequence: 99, attempts: 7 });

    const pending = await storage.pending();
    expect(pending).toHaveLength(1);
    expect(pending[0]?.attempts, 'the first write stands').toBe(0);
  });
});

describe('the exit criterion, on the storage the handset actually ships', () => {
  it('loses nothing when the database is closed and reopened mid-job', async () => {
    const server = new FakeServer({ offline: true });
    const storage = await SqliteSyncStorage.open(openDriver());
    const app = new SyncEngine({ storage, transport: server, now: clock().now });

    const work = [
      mutation('m-01', 'job-1', 'visit.travel', {}, '2026-12-16T08:12:00.000Z'),
      mutation('m-02', 'job-1', 'visit.arrive', {}, '2026-12-16T08:47:00.000Z'),
      mutation('m-03', 'job-1', 'task.complete', {}, '2026-12-16T09:05:00.000Z'),
      upload('photo-1', 'job-1', 2_412_880, '2026-12-16T09:22:00.000Z'),
      upload('photo-2', 'job-1', 3_104_552, '2026-12-16T09:23:00.000Z'),
      upload('photo-3', 'job-1', 2_890_117, '2026-12-16T09:24:00.000Z'),
      upload('photo-4', 'job-1', 1_998_430, '2026-12-16T09:25:00.000Z'),
      mutation(
        'm-form',
        'job-1',
        'form.submit',
        {
          answers: { panelType: 'Advanced MxPro 5', passed: false },
          photos: [
            { $blob: 'photo-1' },
            { $blob: 'photo-2' },
            { $blob: 'photo-3' },
            { $blob: 'photo-4' },
          ],
        },
        '2026-12-16T09:31:00.000Z',
      ),
      upload('signature-1', 'job-1', 48_221, '2026-12-16T09:40:00.000Z'),
      mutation(
        'm-sign',
        'job-1',
        'visit.sign',
        { signature: { $blob: 'signature-1' } },
        '2026-12-16T09:41:00.000Z',
      ),
      mutation('m-done', 'job-1', 'visit.complete', {}, '2026-12-16T09:45:00.000Z'),
    ];
    for (const entry of work) await app.enqueue(entry);
    await app.flush();

    // Force-quit, for real: the file is closed with eleven pieces of work in it.
    drivers[0]!.close();

    const reopened = await SqliteSyncStorage.open(openDriver());
    const restarted = new SyncEngine({ storage: reopened, transport: server, now: clock().now });

    server.offline = false;
    await restarted.resume();
    const report = await restarted.flush();

    expect(report.delivered).toBe(work.length);
    expect(report.settled).toBe(true);
    expect(await reopened.pending()).toHaveLength(0);
    expect(server.applied.map((a) => a.id)).toEqual(work.map((w) => w.id));

    // The form that was queued before any photo had a key still went up with all four.
    expect(server.applied.find((a) => a.id === 'm-form')?.payload).toMatchObject({
      photos: [
        's3://evidence/photo-1',
        's3://evidence/photo-2',
        's3://evidence/photo-3',
        's3://evidence/photo-4',
      ],
    });
  });
});
