import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import type { HandsetVisit } from '@cafm/domain';
import { isBlobPlaceholder, type JsonValue, type StoredEntry } from '@cafm/sync';
import { syncEngine } from '../sync/client';

/**
 * Photographs, from the shutter to the outbox.
 *
 * The one thing this module exists to get right is where the bytes live. `takePictureAsync`
 * writes into the cache directory, which both platforms are entitled to empty whenever
 * storage runs short — and a handset that is full of queued photos because it has had no
 * signal for two days is exactly the handset the system will choose to clear. The queue
 * would then hold an upload pointing at a file that no longer exists, and the engineer
 * would lose the evidence for a job they have already left site on.
 *
 * So a photograph is moved into the document directory before it is queued, and deleted
 * only once the upload entry that refers to it has gone — which, in this engine, means
 * the server has it.
 */

/** Under the document directory, which the system does not reclaim. */
const FOLDER = 'evidence';

/**
 * How long a file may sit unreferenced before pruning will take it.
 *
 * There is a window between moving a photo into place and the upload entry reaching
 * disk. A prune running inside that window would see an unreferenced file and delete the
 * photo the engineer has just taken. An hour is far longer than that window can be and
 * far shorter than anyone would notice the disk use.
 */
const PRUNE_AFTER_MS = 60 * 60_000;

export interface KeptPhoto {
  /** Also the upload's queue id and the `{ $blob: … }` name the mutation refers to. */
  blobId: string;
  /** Where it is now: the document directory, not the camera's cache. */
  uri: string;
  byteLength: number;
  contentType: string;
  capturedAt: string;
}

export interface UnsentPhoto {
  blobId: string;
  uri: string;
  capturedAt: string;
  /** Set when the photograph was taken against a particular task. */
  taskId: string | null;
  caption: string | null;
  /** True once the bytes have landed and only the attach mutation is still queued. */
  uploaded: boolean;
  /** The server refused it on its merits; a person has to look. */
  rejection: string | null;
}

function directory(): Directory {
  const folder = new Directory(Paths.document, FOLDER);
  if (!folder.exists) folder.create({ intermediates: true });
  return folder;
}

/**
 * Move a freshly taken photograph somewhere it will survive.
 *
 * Separate from `attachPhoto` because the engineer gets to look at it first. A photograph
 * they reject is deleted by `discardPhoto` and never reaches the queue.
 */
export function keepPhoto(cameraUri: string, format: 'jpg' | 'png'): KeptPhoto {
  const blobId = randomUUID();
  const contentType = format === 'png' ? 'image/png' : 'image/jpeg';
  const taken = new File(cameraUri);

  const destination = new File(directory(), `${blobId}.${format}`);
  // Move rather than copy: two copies of a 4MB photograph on a handset with no signal
  // is how a device fills up, and the cache copy has no further use.
  taken.moveSync(destination);

  return {
    blobId,
    uri: destination.uri,
    byteLength: destination.size,
    contentType,
    capturedAt: new Date().toISOString(),
  };
}

/** Throw away a photograph the engineer did not want. */
export function discardPhoto(photo: KeptPhoto): void {
  const file = new File(photo.uri);
  if (file.exists) file.delete();
}

/**
 * Queue a photograph against a visit, and optionally a task.
 *
 * Two entries, in this order and in the job's stream. The upload carries the bytes; the
 * mutation that records what they *are* refers to them as `{ $blob: blobId }` and the
 * engine substitutes the storage key the server returns. Order is not a nicety — entries
 * within a stream are delivered in sequence, so the upload is always resolved before the
 * mutation that needs its key is sent.
 *
 * The storage key is never chosen here. A handset that could name its own key could point
 * evidence at somebody else's file.
 */
export async function attachPhoto(input: {
  visit: HandsetVisit;
  photo: KeptPhoto;
  taskId?: string | null;
  caption?: string | null;
}): Promise<void> {
  const engine = await syncEngine();
  const stream = input.visit.job.id;
  const { photo } = input;

  await engine.enqueue({
    type: 'upload',
    id: photo.blobId,
    stream,
    localUri: photo.uri,
    contentType: photo.contentType,
    byteLength: photo.byteLength,
    capturedAt: photo.capturedAt,
  });

  await engine.enqueue({
    type: 'mutation',
    id: randomUUID(),
    stream,
    name: 'evidence.attach',
    payload: {
      kind: 'PHOTO',
      storageKey: { $blob: photo.blobId },
      filename: `${photo.blobId}.${photo.contentType === 'image/png' ? 'png' : 'jpg'}`,
      mimeType: photo.contentType,
      sizeBytes: photo.byteLength,
      visitId: input.visit.id,
      jobId: input.visit.job.id,
      ...(input.taskId == null ? {} : { taskId: input.taskId }),
      ...(input.caption == null || input.caption.length === 0
        ? {}
        : { caption: input.caption }),
      capturedAt: photo.capturedAt,
    },
    occurredAt: photo.capturedAt,
  });

  // Durable already, so sending is opportunistic. The engineer is not kept waiting.
  void engine.flush().catch(() => {});
}

/**
 * The photographs for one job that the office has not got yet.
 *
 * Built by joining the queue to itself: the upload entry knows where the bytes are, and
 * the `evidence.attach` mutation that names it as `{ $blob: … }` knows what they are of.
 * Once the upload is delivered its entry is gone and only the mutation remains, which is
 * why `uploaded` exists — "sending the photo" and "telling the office about it" are two
 * steps and an engineer watching a slow connection deserves to see which one they are on.
 */
export function unsentPhotosIn(entries: readonly StoredEntry[]): UnsentPhoto[] {
  const uploads = new Map<string, StoredEntry>();
  for (const record of entries) {
    if (record.entry.type === 'upload') uploads.set(record.entry.id, record);
  }

  const photos: UnsentPhoto[] = [];

  for (const record of entries) {
    if (record.entry.type !== 'mutation') continue;
    if (record.entry.name !== 'evidence.attach') continue;

    const payload = record.entry.payload;
    if (!isJsonObject(payload)) continue;

    const blob = payload['storageKey'];
    if (!isBlobPlaceholder(blob)) continue;

    const upload = uploads.get(blob.$blob);
    // The bytes are gone from the queue but the file is still on disk until the prune,
    // so a delivered upload can still be shown — which is what the engineer expects
    // between "photo sent" and "office told".
    const uri = upload?.entry.type === 'upload' ? upload.entry.localUri : localUriFor(blob.$blob);
    if (uri === null) continue;

    photos.push({
      blobId: blob.$blob,
      uri,
      capturedAt: record.entry.occurredAt,
      taskId: typeof payload['taskId'] === 'string' ? payload['taskId'] : null,
      caption: typeof payload['caption'] === 'string' ? payload['caption'] : null,
      uploaded: upload === undefined,
      rejection: record.rejection?.message ?? upload?.rejection?.message ?? null,
    });
  }

  return photos.sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
}

/**
 * A payload read as a record.
 *
 * Written as a type predicate rather than a function returning the object: `Array.isArray`
 * cannot narrow a `readonly JsonValue[]` out of the union, so the alternative is a cast,
 * and a cast here would silently accept a payload shape this code is about to index into.
 */
function isJsonObject(value: JsonValue): value is { readonly [key: string]: JsonValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Where a blob's file would be, if it is still on disk. */
function localUriFor(blobId: string): string | null {
  for (const extension of ['jpg', 'png']) {
    const file = new File(directory(), `${blobId}.${extension}`);
    if (file.exists) return file.uri;
  }
  return null;
}

/**
 * Delete the photographs the server already has.
 *
 * Nothing else does: the engine removes a delivered upload entry but knows nothing about
 * files, which is right — `packages/sync` has no filesystem and should not grow one. So
 * the rule lives here, and it is the conservative direction: a file is kept unless no
 * queued upload refers to it *and* it is old enough that it cannot be one being written
 * right now.
 */
export async function prunePhotos(now: number = Date.now()): Promise<number> {
  const folder = directory();
  const engine = await syncEngine();
  const state = await engine.state();

  const referenced = new Set<string>();
  for (const stream of state.streams) {
    for (const record of await engine.queued(stream.stream)) {
      if (record.entry.type === 'upload') referenced.add(record.entry.localUri);
    }
  }

  let removed = 0;
  for (const entry of folder.list()) {
    if (!(entry instanceof File)) continue;
    if (referenced.has(entry.uri)) continue;
    if ((entry.lastModified ?? now) > now - PRUNE_AFTER_MS) continue;
    entry.delete();
    removed += 1;
  }
  return removed;
}
