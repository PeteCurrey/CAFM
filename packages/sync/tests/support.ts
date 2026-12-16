import type { Mutation, SendOutcome, SyncTransport, Upload } from '../src/types.js';

/** What the fake server received, in the order it received it. */
export interface Received {
  readonly kind: 'mutation' | 'upload';
  readonly id: string;
  readonly name: string;
  readonly payload: unknown;
}

export interface FakeServerOptions {
  /** Nothing gets through while this is true — the aeroplane. */
  offline?: boolean;
  /** Entry id → how many times to fail transiently before letting it through. */
  flakyFor?: Record<string, number>;
  /** Entry id → the rejection the server should return, permanently. */
  reject?: Record<string, { code: string; message: string }>;
}

/**
 * A server that remembers everything, deduplicates on mutation id, and can be taken
 * offline. Deduplication is not a convenience here: delivery is at-least-once, so a real
 * server must do this, and a fake that did not would let a replay bug pass unnoticed.
 */
export class FakeServer implements SyncTransport {
  offline: boolean;
  readonly #flaky: Map<string, number>;
  readonly #reject: Map<string, { code: string; message: string }>;
  /** Every delivery attempt that reached the server, duplicates included. */
  readonly attempts: Received[] = [];
  /** Applied exactly once each, by id — what the database would actually hold. */
  readonly applied: Received[] = [];

  constructor(options: FakeServerOptions = {}) {
    this.offline = options.offline ?? false;
    this.#flaky = new Map(Object.entries(options.flakyFor ?? {}));
    this.#reject = new Map(Object.entries(options.reject ?? {}));
  }

  #handle(received: Received): SendOutcome {
    if (this.offline) {
      return { status: 'unavailable', message: 'The Internet connection appears to be offline.' };
    }

    // Everything from here reached the server, so it counts as an attempt — a refusal
    // very much included. That is what makes "it stopped asking" a meaningful assertion.
    this.attempts.push(received);

    const rejection = this.#reject.get(received.id);
    if (rejection) return { status: 'rejected', ...rejection };

    const remaining = this.#flaky.get(received.id) ?? 0;
    if (remaining > 0) {
      this.#flaky.set(received.id, remaining - 1);
      return { status: 'unavailable', message: 'Gateway timeout' };
    }

    if (!this.applied.some((a) => a.id === received.id)) this.applied.push(received);

    return received.kind === 'upload'
      ? { status: 'accepted', storageKey: `s3://evidence/${received.id}` }
      : { status: 'accepted' };
  }

  async sendMutation(mutation: Mutation): Promise<SendOutcome> {
    return this.#handle({
      kind: 'mutation',
      id: mutation.id,
      name: mutation.name,
      payload: mutation.payload,
    });
  }

  async sendUpload(upload: Upload): Promise<SendOutcome> {
    return this.#handle({
      kind: 'upload',
      id: upload.id,
      name: 'upload',
      payload: { localUri: upload.localUri, byteLength: upload.byteLength },
    });
  }
}

/** A clock the test moves by hand. */
export function clock(start = 1_765_000_000_000) {
  let t = start;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
  };
}

export function mutation(
  id: string,
  stream: string,
  name: string,
  payload: Mutation['payload'] = {},
  occurredAt = '2026-12-16T09:00:00.000Z',
): Mutation {
  return { type: 'mutation', id, stream, name, payload, occurredAt };
}

export function upload(
  id: string,
  stream: string,
  byteLength = 2_400_000,
  capturedAt = '2026-12-16T09:05:00.000Z',
): Upload {
  return {
    type: 'upload',
    id,
    stream,
    localUri: `file:///var/mobile/${id}.jpg`,
    contentType: 'image/jpeg',
    byteLength,
    capturedAt,
  };
}
