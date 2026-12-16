/**
 * The vocabulary the sync engine works in.
 *
 * Nothing here knows what a job or a visit is. The engine moves named intents and files
 * from a device to a server in a defined order, and reports honestly on what it has and
 * has not managed to deliver. What the intents *mean* is the server's business.
 */

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

/**
 * A reference to a file that has not been uploaded yet.
 *
 * A mutation's payload may contain these in place of a server storage key. The engine
 * substitutes the real key once the upload it names has succeeded, which is what lets an
 * engineer attach four photos to a report while still in a basement with no signal.
 */
export interface BlobPlaceholder {
  readonly $blob: string;
}

export function isBlobPlaceholder(value: unknown): value is BlobPlaceholder {
  return (
    typeof value === 'object' &&
    value !== null &&
    '$blob' in value &&
    typeof (value as { $blob: unknown }).$blob === 'string'
  );
}

/** An intent to change something on the server. */
export interface Mutation {
  readonly type: 'mutation';
  /**
   * Client-generated and stable across every retry. This is the server's deduplication
   * key: delivery is at-least-once, so the server seeing this twice must be a no-op.
   */
  readonly id: string;
  /**
   * The ordered stream this belongs to, normally a job id. Entries within a stream are
   * delivered in the order they were made; separate streams are independent, so one job
   * that the server keeps rejecting cannot hold up every other job on the device.
   */
  readonly stream: string;
  /** What the server should do — `visit.arrive`, `form.submit`, and so on. */
  readonly name: string;
  readonly payload: JsonValue;
  /** When the engineer did it, which is not when it syncs. */
  readonly occurredAt: string;
}

/** A file waiting to go up: a photo, a signature, a document. */
export interface Upload {
  readonly type: 'upload';
  /** Also the placeholder name: a later mutation refers to it as `{ $blob: id }`. */
  readonly id: string;
  readonly stream: string;
  /** Where the bytes are on the device. The engine never opens it; the transport does. */
  readonly localUri: string;
  readonly contentType: string;
  readonly byteLength: number;
  readonly capturedAt: string;
}

export type QueueEntry = Mutation | Upload;

/** Why an entry is not currently sendable. */
export type EntryState =
  | 'ready'
  /** Waiting out a backoff after a transient failure. */
  | 'waiting'
  /**
   * The server refused it on its merits and will refuse it again. Retrying is pointless
   * and hides the problem, so the stream stops here and a person is told.
   */
  | 'parked';

/** An entry as it is held in storage, with everything needed to resume after a restart. */
export interface StoredEntry {
  readonly entry: QueueEntry;
  readonly state: EntryState;
  readonly attempts: number;
  /** Epoch milliseconds before which this should not be attempted again. */
  readonly notBefore: number;
  /** The last transient failure, kept so the UI can say why nothing is moving. */
  readonly lastError: string | null;
  /** Set on a parked entry: the server's reason, which is for a person to read. */
  readonly rejection: { readonly code: string; readonly message: string } | null;
  /** Monotonic within a device, so order survives a restart. */
  readonly sequence: number;
}

/**
 * Durable storage for the queue.
 *
 * The one hard requirement: `append` must not resolve until the entry would survive the
 * process being killed. Everything the engine promises rests on that. An implementation
 * that buffers in memory and flushes later will pass the unit tests and lose an
 * engineer's afternoon.
 */
/**
 * Where an uploaded file ended up.
 *
 * Kept apart from the queue because it has to outlive the upload entry: the entry is
 * removed the moment the file lands, but a report enqueued behind it still has to be
 * told the key, possibly on a later flush, possibly after a restart. Holding the key
 * only on the entry was a bug that shipped placeholders into a fire alarm report.
 */
export interface BlobKey {
  readonly blobId: string;
  readonly stream: string;
  readonly storageKey: string;
}

export interface SyncStorage {
  append(record: StoredEntry): Promise<void>;
  /** Everything not yet delivered, in sequence order. */
  pending(): Promise<readonly StoredEntry[]>;
  patch(id: string, changes: Partial<Omit<StoredEntry, 'entry' | 'sequence'>>): Promise<void>;
  /** Called once an entry is delivered and will never be needed again. */
  remove(id: string): Promise<void>;
  /** The next sequence number; must keep increasing across restarts. */
  nextSequence(): Promise<number>;

  /** Record where an uploaded file landed. Must be durable before the entry is removed. */
  rememberBlobKey(key: BlobKey): Promise<void>;
  blobKeys(stream: string): Promise<readonly BlobKey[]>;
  /** Called once a stream is empty, when nothing can refer to its files any more. */
  forgetBlobKeys(stream: string): Promise<void>;
}

export type SendOutcome =
  /** Delivered. For an upload, `storageKey` is where it landed. */
  | { readonly status: 'accepted'; readonly storageKey?: string }
  /**
   * Refused on its merits — a business rule, a permission, a malformed payload. Sending
   * it again will not change the answer.
   */
  | { readonly status: 'rejected'; readonly code: string; readonly message: string }
  /** Could not be delivered — no signal, server down, timeout. Worth trying again. */
  | { readonly status: 'unavailable'; readonly message: string };

export interface SyncTransport {
  sendMutation(mutation: Mutation): Promise<SendOutcome>;
  sendUpload(upload: Upload): Promise<SendOutcome>;
}

/** What the engine can tell the engineer about one stream. */
export interface StreamState {
  readonly stream: string;
  readonly pending: number;
  readonly parked: number;
  readonly oldestOccurredAt: string | null;
  readonly lastError: string | null;
  readonly rejection: { readonly code: string; readonly message: string } | null;
}

/** What the engine can tell the engineer overall. The app shows this; it is not debug output. */
export interface SyncState {
  readonly pending: number;
  readonly parked: number;
  readonly streams: readonly StreamState[];
}

export interface FlushReport {
  readonly delivered: number;
  readonly parked: number;
  readonly deferred: number;
  /** True when nothing is left that this device can send without help. */
  readonly settled: boolean;
}
