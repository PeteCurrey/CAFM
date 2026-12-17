import {
  isBlobPlaceholder,
  type FlushReport,
  type JsonValue,
  type Mutation,
  type QueueEntry,
  type StoredEntry,
  type StreamState,
  type SyncState,
  type SyncStorage,
  type SyncTransport,
  type Upload,
} from './types';

export interface BackoffPolicy {
  /** Milliseconds to wait before attempt number `attempts` (1-based). */
  delayFor(attempts: number): number;
}

/**
 * Doubling backoff with a ceiling.
 *
 * No jitter here: the engine takes a `random` so that jitter stays testable, and applies
 * it itself. A fleet of engineers losing signal in the same building and reconnecting
 * together is a real thundering herd.
 */
export function exponentialBackoff(
  baseMs = 1_000,
  ceilingMs = 5 * 60_000,
): BackoffPolicy {
  return {
    delayFor(attempts: number): number {
      const raw = baseMs * 2 ** Math.max(0, attempts - 1);
      return Math.min(raw, ceilingMs);
    },
  };
}

export interface SyncEngineDeps {
  readonly storage: SyncStorage;
  readonly transport: SyncTransport;
  /** Epoch milliseconds. Injected so tests need no fake timers and the package no clock. */
  readonly now: () => number;
  readonly backoff?: BackoffPolicy;
  /** [0, 1). Injected for the same reason as `now`. */
  readonly random?: () => number;
  /** How many streams may be in flight at once. Streams are independent; entries are not. */
  readonly concurrency?: number;
}

/**
 * The offline queue.
 *
 * Three promises, in the order they matter:
 *
 *  1. **Nothing is lost.** `enqueue` resolves only once storage has the entry, so work the
 *     engineer has been shown as saved survives the app being killed.
 *  2. **Order is kept where order means something.** Entries in a stream go in the order
 *     they were made. A photo taken during a visit is therefore uploaded before the
 *     completion that refers to it, and an arrival is recorded before a departure.
 *  3. **A failure is reported, not hidden.** A server that refuses an entry on its merits
 *     parks the stream and surfaces the reason. Only a transient failure is retried, and
 *     with backoff.
 *
 * The engine owns no timer. The host calls `flush()` — on reconnect, on foreground, from a
 * background task — which makes the whole thing deterministic under test and leaves power
 * management to the platform that understands it.
 */
export class SyncEngine {
  readonly #storage: SyncStorage;
  readonly #transport: SyncTransport;
  readonly #now: () => number;
  readonly #backoff: BackoffPolicy;
  readonly #random: () => number;
  readonly #concurrency: number;
  #inFlight: Promise<FlushReport> | null = null;

  constructor(deps: SyncEngineDeps) {
    this.#storage = deps.storage;
    this.#transport = deps.transport;
    this.#now = deps.now;
    this.#backoff = deps.backoff ?? exponentialBackoff();
    this.#random = deps.random ?? (() => 0.5);
    this.#concurrency = Math.max(1, deps.concurrency ?? 3);
  }

  /**
   * Put an entry on the queue, durably.
   *
   * Resolving means it is on the device's disk, not that it has reached the server. The
   * caller may tell the engineer their work is saved at that point, and only then.
   */
  async enqueue(entry: QueueEntry): Promise<void> {
    const sequence = await this.#storage.nextSequence();
    await this.#storage.append({
      entry,
      state: 'ready',
      attempts: 0,
      notBefore: 0,
      lastError: null,
      rejection: null,
      sequence,
    });
  }

  /** What to show the engineer. */
  async state(): Promise<SyncState> {
    const records = await this.#storage.pending();
    const byStream = new Map<string, StoredEntry[]>();
    for (const record of records) {
      const list = byStream.get(record.entry.stream);
      if (list) list.push(record);
      else byStream.set(record.entry.stream, [record]);
    }

    const streams: StreamState[] = [];
    for (const [stream, entries] of byStream) {
      const ordered = [...entries].sort((a, b) => a.sequence - b.sequence);
      const parked = ordered.filter((e) => e.state === 'parked');
      const head = ordered[0];
      streams.push({
        stream,
        pending: ordered.length,
        parked: parked.length,
        oldestOccurredAt: head ? occurredAt(head.entry) : null,
        lastError: ordered.find((e) => e.lastError !== null)?.lastError ?? null,
        rejection: parked[0]?.rejection ?? null,
      });
    }
    streams.sort((a, b) => a.stream.localeCompare(b.stream));

    return {
      pending: records.length,
      parked: records.filter((r) => r.state === 'parked').length,
      streams,
    };
  }

  /**
   * Everything still queued for one stream, in the order it will be sent.
   *
   * For a screen that has to show work the server has not heard about yet: the mirrored
   * record is the office's truth, and these are the changes layered over it. Returned
   * rather than applied, because what an intent means is the domain's business and this
   * package has no opinion about jobs.
   */
  async queued(stream: string): Promise<readonly StoredEntry[]> {
    const records = await this.#storage.pending();
    return records
      .filter((record) => record.entry.stream === stream)
      .sort((a, b) => a.sequence - b.sequence);
  }

  /**
   * Try to deliver everything that is due.
   *
   * Overlapping calls join the pass already running rather than starting a second one,
   * because two passes would race to send the same entry twice. Once is bad enough; the
   * server deduplicates precisely because at-least-once is the honest guarantee.
   */
  flush(): Promise<FlushReport> {
    if (this.#inFlight) return this.#inFlight;
    const pass = this.#flushOnce().finally(() => {
      this.#inFlight = null;
    });
    this.#inFlight = pass;
    return pass;
  }

  async #flushOnce(): Promise<FlushReport> {
    const records = await this.#storage.pending();
    const streams = new Map<string, StoredEntry[]>();
    for (const record of records) {
      const list = streams.get(record.entry.stream);
      if (list) list.push(record);
      else streams.set(record.entry.stream, [record]);
    }
    for (const list of streams.values()) list.sort((a, b) => a.sequence - b.sequence);

    const queue = [...streams.entries()].map(([name, entries]) => ({ name, entries }));
    const totals = { delivered: 0, parked: 0, deferred: 0 };

    const worker = async (): Promise<void> => {
      for (;;) {
        const stream = queue.shift();
        if (!stream) return;
        const result = await this.#drainStream(stream.name, stream.entries);
        totals.delivered += result.delivered;
        totals.parked += result.parked;
        totals.deferred += result.deferred;
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(this.#concurrency, queue.length) }, worker),
    );

    return { ...totals, settled: totals.deferred === 0 };
  }

  /**
   * Deliver one stream, in order, stopping at the first entry that cannot go.
   *
   * Stopping matters. Skipping past a blocked entry would deliver a visit completion
   * before the arrival it depends on, and the server would be right to reject it.
   */
  async #drainStream(
    stream: string,
    entries: readonly StoredEntry[],
  ): Promise<{ delivered: number; parked: number; deferred: number }> {
    // Files uploaded on an earlier pass, possibly before a restart. Their queue entries
    // are long gone; the reports that refer to them are not.
    const keys = new Map<string, string>();
    for (const key of await this.#storage.blobKeys(stream)) {
      keys.set(key.blobId, key.storageKey);
    }

    let delivered = 0;
    const now = this.#now();

    for (const [index, record] of entries.entries()) {
      if (record.state === 'parked') {
        return { delivered, parked: entries.length - index, deferred: 0 };
      }
      if (record.notBefore > now) {
        return { delivered, parked: 0, deferred: entries.length - index };
      }

      const outcome = await this.#attempt(record, keys);

      if (outcome === 'delivered') {
        delivered += 1;
        continue;
      }
      if (outcome === 'parked') {
        return { delivered, parked: entries.length - index, deferred: 0 };
      }
      return { delivered, parked: 0, deferred: entries.length - index };
    }

    // Nothing is left in this stream, so nothing can refer to its files any more.
    await this.#storage.forgetBlobKeys(stream);
    return { delivered, parked: 0, deferred: 0 };
  }

  async #attempt(
    record: StoredEntry,
    keys: Map<string, string>,
  ): Promise<'delivered' | 'parked' | 'deferred'> {
    const attempts = record.attempts + 1;
    let outcome;

    try {
      outcome =
        record.entry.type === 'upload'
          ? await this.#transport.sendUpload(record.entry)
          : await this.#transport.sendMutation(resolveBlobs(record.entry, keys));
    } catch (error) {
      // A transport that throws is a transport that failed to reach anyone. Treating it
      // as permanent would discard the engineer's work over a dropped socket.
      outcome = { status: 'unavailable' as const, message: describe(error) };
    }

    if (outcome.status === 'accepted') {
      if (record.entry.type === 'upload') {
        if (outcome.storageKey === undefined) {
          // Without a key, every later mutation referring to this file would send a
          // placeholder the server cannot resolve. Park rather than corrupt the report.
          await this.#storage.patch(record.entry.id, {
            state: 'parked',
            attempts,
            rejection: {
              code: 'upload_key_missing',
              message: 'The server accepted the file but returned no storage key.',
            },
          });
          return 'parked';
        }
        // Durable before the entry goes. Crashing between these two leaves the upload
        // to replay, which is harmless: the server keys the file by its blob id and
        // hands back the same storage key.
        await this.#storage.rememberBlobKey({
          blobId: record.entry.id,
          stream: record.entry.stream,
          storageKey: outcome.storageKey,
        });
        keys.set(record.entry.id, outcome.storageKey);
      }
      await this.#storage.remove(record.entry.id);
      return 'delivered';
    }

    if (outcome.status === 'rejected') {
      await this.#storage.patch(record.entry.id, {
        state: 'parked',
        attempts,
        rejection: { code: outcome.code, message: outcome.message },
      });
      return 'parked';
    }

    const delay = this.#backoff.delayFor(attempts);
    const jittered = Math.round(delay * (0.5 + this.#random() * 0.5));
    await this.#storage.patch(record.entry.id, {
      state: 'waiting',
      attempts,
      notBefore: this.#now() + jittered,
      lastError: outcome.message,
    });
    return 'deferred';
  }

  /**
   * Tell the engine the network is back.
   *
   * Backoff exists to protect a server that is struggling, not to punish an engineer who
   * has just walked out of a basement. A connectivity change is new information, so every
   * entry waiting out a delay becomes due at once — including after a restart, where the
   * delay was written to disk by a process that no longer exists.
   *
   * Attempt counts are deliberately kept. One free try on reconnect is reasonable; if it
   * fails again the backoff resumes where it left off rather than from the beginning,
   * which is what stops a flapping connection from turning into a retry storm.
   *
   * Parked entries are not touched. The server refusing work on its merits has nothing to
   * do with the network, and clearing it here would re-run the refusal on every reconnect.
   */
  async resume(): Promise<void> {
    const records = await this.#storage.pending();
    for (const record of records) {
      if (record.state !== 'waiting') continue;
      await this.#storage.patch(record.entry.id, { state: 'ready', notBefore: 0 });
    }
  }

  /**
   * Let a parked stream move again, once a person has dealt with the reason.
   *
   * Deliberately not automatic. A parked entry means the server said no on the merits;
   * clearing that without a decision would just re-run the rejection on a timer.
   */
  async retry(entryId: string): Promise<void> {
    await this.#storage.patch(entryId, {
      state: 'ready',
      notBefore: 0,
      rejection: null,
      lastError: null,
    });
  }

  /**
   * Drop an entry the engineer has decided to abandon.
   *
   * The only way out of a park that is not a retry, and it is a person's call, not the
   * engine's — the entry is work someone did.
   */
  async discard(entryId: string): Promise<void> {
    await this.#storage.remove(entryId);
  }
}

function occurredAt(entry: QueueEntry): string {
  return entry.type === 'upload' ? entry.capturedAt : entry.occurredAt;
}

/** Replace `{ $blob: id }` with the storage key the upload of `id` returned. */
function resolveBlobs(mutation: Mutation, keys: ReadonlyMap<string, string>): Mutation {
  return { ...mutation, payload: substitute(mutation.payload, keys) };
}

function substitute(value: JsonValue, keys: ReadonlyMap<string, string>): JsonValue {
  if (isBlobPlaceholder(value)) {
    const key = keys.get(value.$blob);
    // An unresolved placeholder is left as it is rather than guessed at. It can only
    // happen if a mutation refers to an upload that is not ahead of it in the stream,
    // which is a caller error, and one the server should reject loudly.
    return key === undefined ? value : key;
  }
  if (Array.isArray(value)) return value.map((item) => substitute(item, keys));
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, JsonValue> = {};
    for (const [k, v] of Object.entries(value)) out[k] = substitute(v, keys);
    return out;
  }
  return value;
}

function describe(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export type { Upload };
