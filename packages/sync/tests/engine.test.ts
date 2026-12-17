import { describe, expect, it } from 'vitest';
import { SyncEngine, exponentialBackoff } from '../src/engine';
import { MemorySyncStorage } from '../src/memory-storage';
import { FakeServer, clock, mutation, upload } from './support';

function engine(server: FakeServer, storage = new MemorySyncStorage(), time = clock()) {
  return {
    engine: new SyncEngine({
      storage,
      transport: server,
      now: time.now,
      random: () => 0.5,
    }),
    storage,
    time,
  };
}

describe('delivery', () => {
  it('delivers a stream in the order the engineer did the work', async () => {
    const server = new FakeServer();
    const { engine: sync } = engine(server);

    await sync.enqueue(mutation('m1', 'job-1', 'visit.travel'));
    await sync.enqueue(mutation('m2', 'job-1', 'visit.arrive'));
    await sync.enqueue(mutation('m3', 'job-1', 'visit.complete'));

    const report = await sync.flush();

    expect(report.delivered).toBe(3);
    expect(report.settled).toBe(true);
    expect(server.applied.map((a) => a.name)).toEqual([
      'visit.travel',
      'visit.arrive',
      'visit.complete',
    ]);
  });

  it('empties the queue only for what actually landed', async () => {
    const server = new FakeServer();
    const { engine: sync, storage } = engine(server);

    await sync.enqueue(mutation('m1', 'job-1', 'visit.arrive'));
    expect(storage.size).toBe(1);

    await sync.flush();
    expect(storage.size).toBe(0);
  });

  it('holds everything when there is no signal, and loses none of it', async () => {
    const server = new FakeServer({ offline: true });
    const { engine: sync, storage } = engine(server);

    await sync.enqueue(mutation('m1', 'job-1', 'visit.arrive'));
    await sync.enqueue(mutation('m2', 'job-1', 'task.complete'));

    const report = await sync.flush();

    expect(report.delivered).toBe(0);
    expect(report.deferred).toBe(2);
    expect(report.settled).toBe(false);
    expect(storage.size).toBe(2);
    expect(server.applied).toHaveLength(0);
  });
});

describe('ordering within a stream', () => {
  it('stops at the first entry it cannot send rather than skipping it', async () => {
    // The arrival is refused; the completion behind it must not overtake it, because a
    // visit that completes before it starts is not a thing the server should ever see.
    const server = new FakeServer({
      reject: { m1: { code: 'visit_transition_invalid', message: 'Visit is already closed' } },
    });
    const { engine: sync } = engine(server);

    await sync.enqueue(mutation('m1', 'job-1', 'visit.arrive'));
    await sync.enqueue(mutation('m2', 'job-1', 'visit.complete'));

    await sync.flush();

    expect(server.applied.map((a) => a.name)).toEqual([]);
  });

  it('does not let one stuck job hold up any other job', async () => {
    const server = new FakeServer({
      reject: { a1: { code: 'forbidden', message: 'Not your job' } },
    });
    const { engine: sync } = engine(server);

    await sync.enqueue(mutation('a1', 'job-a', 'visit.arrive'));
    await sync.enqueue(mutation('b1', 'job-b', 'visit.arrive'));
    await sync.enqueue(mutation('b2', 'job-b', 'visit.complete'));

    const report = await sync.flush();

    expect(report.parked).toBe(1);
    expect(report.delivered).toBe(2);
    expect(server.applied.map((a) => a.id)).toEqual(['b1', 'b2']);
  });
});

describe('a server that says no', () => {
  it('parks the entry instead of retrying a refusal for ever', async () => {
    const server = new FakeServer({
      reject: { m1: { code: 'competency_missing', message: 'No valid FGas certificate' } },
    });
    const { engine: sync } = engine(server);

    await sync.enqueue(mutation('m1', 'job-1', 'visit.complete'));

    await sync.flush();
    await sync.flush();
    await sync.flush();

    expect(server.attempts).toHaveLength(1);

    const state = await sync.state();
    expect(state.parked).toBe(1);
    expect(state.streams[0]?.rejection).toEqual({
      code: 'competency_missing',
      message: 'No valid FGas certificate',
    });
  });

  it('moves again once a person has dealt with the reason', async () => {
    const rejecting = new FakeServer({
      reject: { m1: { code: 'competency_missing', message: 'No valid FGas certificate' } },
    });
    const { engine: sync, storage } = engine(rejecting);

    await sync.enqueue(mutation('m1', 'job-1', 'visit.complete'));
    await sync.flush();
    expect((await sync.state()).parked).toBe(1);

    // The certificate is now on file; the engineer retries.
    const forgiving = new FakeServer();
    const resumed = new SyncEngine({
      storage,
      transport: forgiving,
      now: clock().now,
    });
    await resumed.retry('m1');
    const report = await resumed.flush();

    expect(report.delivered).toBe(1);
    expect(forgiving.applied.map((a) => a.id)).toEqual(['m1']);
  });

  it('lets the engineer abandon work they have decided against', async () => {
    const server = new FakeServer({
      reject: { m1: { code: 'job_cancelled', message: 'That job was cancelled' } },
    });
    const { engine: sync, storage } = engine(server);

    await sync.enqueue(mutation('m1', 'job-1', 'visit.complete'));
    await sync.flush();
    await sync.discard('m1');

    expect(storage.size).toBe(0);
    expect((await sync.state()).pending).toBe(0);
  });
});

describe('a server that is simply unreachable', () => {
  it('backs off, and will not try again before the backoff is up', async () => {
    const server = new FakeServer({ offline: true });
    const { engine: sync, time } = engine(server);

    await sync.enqueue(mutation('m1', 'job-1', 'visit.arrive'));

    await sync.flush();
    const attemptsAfterFirst = server.attempts.length;

    // Straight away: too soon, so the transport is not even asked.
    await sync.flush();
    expect(server.attempts).toHaveLength(attemptsAfterFirst);

    // After the backoff, it tries again.
    server.offline = false;
    time.advance(60_000);
    const report = await sync.flush();

    expect(report.delivered).toBe(1);
  });

  it('gives up slower each time rather than hammering a struggling server', async () => {
    const policy = exponentialBackoff(1_000, 60_000);
    const delays = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => policy.delayFor(n));

    expect(delays).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000]);
  });

  it('treats a transport that throws as unreachable, not as a refusal', async () => {
    const throwing = {
      async sendMutation() {
        throw new Error('Network request failed');
      },
      async sendUpload() {
        throw new Error('Network request failed');
      },
    };
    const storage = new MemorySyncStorage();
    const sync = new SyncEngine({ storage, transport: throwing, now: clock().now });

    await sync.enqueue(mutation('m1', 'job-1', 'visit.arrive'));
    const report = await sync.flush();

    expect(report.deferred).toBe(1);
    expect(report.parked).toBe(0);
    expect(storage.size).toBe(1);

    const state = await sync.state();
    expect(state.streams[0]?.lastError).toBe('Network request failed');
  });

  it('recovers on its own once the flakiness passes', async () => {
    const server = new FakeServer({ flakyFor: { m1: 2 } });
    const { engine: sync, time } = engine(server);

    await sync.enqueue(mutation('m1', 'job-1', 'visit.arrive'));

    await sync.flush();
    time.advance(60_000);
    await sync.flush();
    time.advance(60_000);
    const report = await sync.flush();

    expect(report.delivered).toBe(1);
    expect(server.applied.map((a) => a.id)).toEqual(['m1']);
  });
});

describe('files', () => {
  it('uploads the file before the report that refers to it', async () => {
    const server = new FakeServer();
    const { engine: sync } = engine(server);

    await sync.enqueue(upload('photo-1', 'job-1'));
    await sync.enqueue(
      mutation('m1', 'job-1', 'evidence.attach', { photo: { $blob: 'photo-1' } }),
    );

    await sync.flush();

    expect(server.applied.map((a) => a.kind)).toEqual(['upload', 'mutation']);
  });

  it('substitutes the storage key the server gave back', async () => {
    const server = new FakeServer();
    const { engine: sync } = engine(server);

    await sync.enqueue(upload('photo-1', 'job-1'));
    await sync.enqueue(
      mutation('m1', 'job-1', 'evidence.attach', {
        caption: 'Burnt contactor',
        photo: { $blob: 'photo-1' },
        nested: [{ also: { $blob: 'photo-1' } }],
      }),
    );

    await sync.flush();

    const attached = server.applied.find((a) => a.id === 'm1');
    expect(attached?.payload).toEqual({
      caption: 'Burnt contactor',
      photo: 's3://evidence/photo-1',
      nested: [{ also: 's3://evidence/photo-1' }],
    });
  });

  it('holds the report back while the photo is still going up', async () => {
    const server = new FakeServer({ flakyFor: { 'photo-1': 1 } });
    const { engine: sync, time } = engine(server);

    await sync.enqueue(upload('photo-1', 'job-1'));
    await sync.enqueue(
      mutation('m1', 'job-1', 'evidence.attach', { photo: { $blob: 'photo-1' } }),
    );

    await sync.flush();
    expect(server.applied).toHaveLength(0);

    time.advance(60_000);
    await sync.flush();

    expect(server.applied.map((a) => a.id)).toEqual(['photo-1', 'm1']);
  });
});

describe('what the engineer is shown', () => {
  it('reports pending work per job, oldest first', async () => {
    const server = new FakeServer({ offline: true });
    const { engine: sync } = engine(server);

    await sync.enqueue(mutation('a1', 'job-a', 'visit.arrive', {}, '2026-12-16T08:00:00.000Z'));
    await sync.enqueue(mutation('a2', 'job-a', 'task.complete', {}, '2026-12-16T08:30:00.000Z'));
    await sync.enqueue(mutation('b1', 'job-b', 'visit.arrive', {}, '2026-12-16T11:00:00.000Z'));

    await sync.flush();
    const state = await sync.state();

    expect(state.pending).toBe(3);
    expect(state.parked).toBe(0);
    expect(state.streams).toHaveLength(2);
    expect(state.streams[0]).toMatchObject({
      stream: 'job-a',
      pending: 2,
      oldestOccurredAt: '2026-12-16T08:00:00.000Z',
    });
    expect(state.streams[0]?.lastError).toBe(
      'The Internet connection appears to be offline.',
    );
  });

  it('says nothing is pending when nothing is', async () => {
    const server = new FakeServer();
    const { engine: sync } = engine(server);

    await sync.enqueue(mutation('m1', 'job-1', 'visit.arrive'));
    await sync.flush();

    expect(await sync.state()).toEqual({ pending: 0, parked: 0, streams: [] });
  });
});

describe('the network coming back', () => {
  it('makes waiting work due at once, without waiting out the backoff', async () => {
    const server = new FakeServer({ offline: true });
    const { engine: sync } = engine(server);

    await sync.enqueue(mutation('m1', 'job-1', 'visit.arrive'));
    await sync.flush();
    expect((await sync.state()).pending).toBe(1);

    // The engineer walks out of the basement. No clock advance at all.
    server.offline = false;
    await sync.resume();
    const report = await sync.flush();

    expect(report.delivered).toBe(1);
  });

  it('leaves a parked entry parked, because the network was never the problem', async () => {
    const server = new FakeServer({
      reject: { m1: { code: 'competency_missing', message: 'No valid FGas certificate' } },
    });
    const { engine: sync } = engine(server);

    await sync.enqueue(mutation('m1', 'job-1', 'visit.complete'));
    await sync.flush();

    await sync.resume();
    await sync.flush();

    expect(server.attempts, 'a reconnect must not re-run a refusal').toHaveLength(1);
    expect((await sync.state()).parked).toBe(1);
  });

  it('keeps the attempt count, so a flapping connection cannot reset the backoff', async () => {
    const server = new FakeServer({ offline: true });
    const { engine: sync, time } = engine(server);

    await sync.enqueue(mutation('m1', 'job-1', 'visit.arrive'));

    // Four failures: the next delay should be 8s of base, not 1s.
    for (let i = 0; i < 4; i += 1) {
      await sync.resume();
      await sync.flush();
    }

    // Still offline, and the fifth failure is scheduled well beyond the first delay.
    await sync.resume();
    await sync.flush();
    time.advance(2_000);
    const attemptsBefore = server.attempts.length;
    await sync.flush();

    expect(server.attempts, 'still backing off').toHaveLength(attemptsBefore);
  });
});

describe('two flushes at once', () => {
  it('sends each entry once, not once per caller', async () => {
    const server = new FakeServer();
    const { engine: sync } = engine(server);

    await sync.enqueue(mutation('m1', 'job-1', 'visit.arrive'));

    // Reconnect and foreground can land in the same tick.
    const [a, b] = await Promise.all([sync.flush(), sync.flush()]);

    expect(server.attempts).toHaveLength(1);
    expect(a).toEqual(b);
  });
});

describe('reading what is queued', () => {
  it('returns one stream in send order, and nothing from another', async () => {
    const { engine: sync } = engine(new FakeServer());
    await sync.enqueue(mutation('m1', 'job-1', 'visit.travel'));
    await sync.enqueue(mutation('m2', 'job-1', 'visit.arrive'));
    await sync.enqueue(mutation('m3', 'job-2', 'visit.arrive'));

    const queued = await sync.queued('job-1');
    expect(queued.map((entry) => entry.entry.id)).toEqual(['m1', 'm2']);
  });

  it('is empty for a stream with nothing in it', async () => {
    const { engine: sync } = engine(new FakeServer());
    expect(await sync.queued('job-9')).toEqual([]);
  });

  it('stops reporting an entry once it has been delivered', async () => {
    const { engine: sync } = engine(new FakeServer());
    await sync.enqueue(mutation('m1', 'job-1', 'visit.arrive'));
    await sync.flush();

    expect(await sync.queued('job-1')).toEqual([]);
  });
});
