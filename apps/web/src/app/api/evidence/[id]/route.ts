import { AuthError, requireContext } from '../../../../server/auth';
import { getEvidenceFile } from '../../../../server/queries/evidence';
import {
  ACCEPTED_CONTENT_TYPES,
  evidenceStore,
} from '../../../../server/storage/evidence-store';

/**
 * The bytes of one photograph, signature or document.
 *
 * Behind `evidence.read` and then narrowed again by the query: a CLIENT reaches only its
 * own jobs' evidence, a SUBCONTRACTOR only what it was assigned. A row this membership
 * may not see answers 404 rather than 403, because the existence of a photograph against
 * a job is itself information about that job.
 *
 * Serving files somebody else uploaded from our own origin is how an application gets an
 * XSS it did not write, so three things hold here and all three are load-bearing:
 *
 *  - `X-Content-Type-Options: nosniff`, so a browser cannot decide that the bytes we
 *    labelled `image/jpeg` are really HTML and run them.
 *  - The content type is re-checked against the accepted list at serve time. The stored
 *    value came from a device's claim at upload; anything not on the list is served as
 *    an opaque download rather than as whatever it says it is.
 *  - `Content-Security-Policy: sandbox`, which neuters a PDF's scripting and anything
 *    else that might execute in an embedded context.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;

  let found;
  try {
    found = await requireContext('evidence.read', (db, ctx) =>
      getEvidenceFile(db, ctx, id),
    );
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

  if (found === null) return problem(404, 'not_found', 'No such evidence');

  const object = await evidenceStore().read(found.storageKey);
  // The row exists and the object does not. Worth a 404 to the caller and a line in the
  // log: it means the store has lost something a certificate may already cite.
  if (object === null) {
    console.error('evidence object missing', { evidenceId: id, storageKey: found.storageKey });
    return problem(404, 'not_found', 'No such evidence');
  }

  const declared = ACCEPTED_CONTENT_TYPES.includes(found.mimeType);
  const type = declared ? found.mimeType : 'application/octet-stream';

  return new Response(new Uint8Array(object.bytes), {
    headers: {
      'content-type': type,
      'content-length': String(object.bytes.byteLength),
      'content-disposition': `${declared ? 'inline' : 'attachment'}; filename="${safeFilename(found.filename)}"`,
      'x-content-type-options': 'nosniff',
      'content-security-policy': "sandbox; default-src 'none'",
      // Evidence is immutable once stored — `putIfAbsent` refuses to replace it — so a
      // browser may keep it as long as it likes. Private, because it is one tenant's.
      'cache-control': 'private, max-age=31536000, immutable',
    },
  });
}

/**
 * A filename safe to put in a header.
 *
 * Quotes, newlines and non-ASCII in a `Content-Disposition` are a header-injection
 * vector and a source of silent truncation. The name is cosmetic — the key is the id —
 * so the conservative answer is to strip rather than to encode.
 */
function safeFilename(filename: string): string {
  const cleaned = filename.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120);
  return cleaned.length > 0 ? cleaned : 'evidence';
}

function problem(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}
