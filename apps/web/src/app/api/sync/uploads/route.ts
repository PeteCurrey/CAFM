import { AuthError, openSyncSession } from '../../../../server/auth';
import {
  ACCEPTED_CONTENT_TYPES,
  evidenceKey,
  evidenceStore,
  sha256,
} from '../../../../server/storage/evidence-store';

/**
 * Where the bytes of a photo, a signature or a document arrive.
 *
 * Separate from `POST /api/sync` on purpose. A 3MB photo must not ride inside a mutation
 * that is being retried on a bad connection: the mutation would be re-sent whole every
 * time the upload timed out, and an engineer on one bar would never get either through.
 * The file goes up once, the mutation that refers to it is small, and the sync engine
 * substitutes the key this endpoint returns.
 *
 * The response is the device's proof the file landed. The key is ours, not theirs.
 */

/** Generous for a phone photo, small enough that a bad request cannot exhaust memory. */
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

export async function POST(request: Request): Promise<Response> {
  let session;
  try {
    session = await openSyncSession('sync.push');
  } catch (error) {
    if (error instanceof AuthError) {
      return problem(
        error.status,
        error.status === 401 ? 'unauthenticated' : 'forbidden',
        error.message,
      );
    }
    throw error;
  }

  // Advisory only. `formData()` below buffers the whole body before any check of ours
  // can run, so a client that omits or lies about content-length is not stopped here.
  // The real limit belongs at the edge — the reverse proxy or platform body limit — and
  // this is the early, cheap refusal for an honest client.
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > MAX_UPLOAD_BYTES) {
    return problem(413, 'too_large', `Files must be ${MAX_UPLOAD_BYTES} bytes or smaller`);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return problem(400, 'malformed_request', 'Expected a multipart/form-data body');
  }

  const blobId = stringField(form, 'blobId');
  if (!blobId) return problem(400, 'blob_id_required', 'blobId is required');
  if (blobId.length > 200) return problem(400, 'blob_id_too_long', 'blobId is too long');

  const deviceId = stringField(form, 'deviceId');

  const file = form.get('file');
  if (!(file instanceof File)) return problem(400, 'file_required', 'A file part is required');
  if (file.size === 0) return problem(400, 'file_empty', 'The file is empty');
  if (file.size > MAX_UPLOAD_BYTES) {
    return problem(413, 'too_large', `Files must be ${MAX_UPLOAD_BYTES} bytes or smaller`);
  }

  // The type the device claims. It decides the extension and nothing else — the bytes
  // are never executed or rendered by us, and an auditor downloads them through the
  // application, which sets its own headers.
  const contentType = file.type || 'application/octet-stream';
  if (!ACCEPTED_CONTENT_TYPES.includes(contentType)) {
    return problem(415, 'unsupported_type', `${contentType} is not accepted here`);
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength > MAX_UPLOAD_BYTES) {
    return problem(413, 'too_large', `Files must be ${MAX_UPLOAD_BYTES} bytes or smaller`);
  }

  const key = evidenceKey({
    orgId: session.ctx.orgId,
    deviceId: deviceId ?? null,
    blobId,
    contentType,
  });

  const stored = await evidenceStore().putIfAbsent(key, bytes, contentType);

  // The same blob id arriving with different bytes is not a retry. Replacing a photo a
  // certificate already cites is the one thing this endpoint must refuse to do.
  if (stored.existed && stored.checksum !== sha256(bytes)) {
    return problem(
      409,
      'content_differs',
      'A different file is already stored under this blob id',
    );
  }

  return Response.json({
    storageKey: stored.storageKey,
    checksum: stored.checksum,
    sizeBytes: stored.sizeBytes,
    replayed: stored.existed,
  });
}

function stringField(form: FormData, name: string): string | undefined {
  const value = form.get(name);
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function problem(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}
