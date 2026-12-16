import { AuthError, openSyncSession } from '../../../server/auth';
import { applyBatch, syncRequest } from '../../../server/sync/dispatch';
import { pullAssignedWork } from '../../../server/queries/handset';

/**
 * What a handset may read.
 *
 * `since` is the `syncedAt` of the previous pull; absent, the device gets everything in
 * scope, which is what a new phone or a wiped cache needs. The window is the server's to
 * decide, not the caller's: a device cannot ask for a wider horizon, more history, or
 * anyone else's work, because none of those are parameters.
 */
export async function GET(request: Request): Promise<Response> {
  let session;
  try {
    session = await openSyncSession('sync.pull');
  } catch (error) {
    if (error instanceof AuthError) {
      return problem(error.status, error.status === 401 ? 'unauthenticated' : 'forbidden', error.message);
    }
    throw error;
  }

  const raw = new URL(request.url).searchParams.get('since');
  let since: Date | null = null;
  if (raw !== null) {
    since = new Date(raw);
    if (Number.isNaN(since.getTime())) {
      return problem(400, 'malformed_since', '`since` must be an ISO 8601 instant');
    }
  }

  const pull = await session.run((db, ctx) => pullAssignedWork(db, ctx, { since }));
  return Response.json(pull);
}

/**
 * Where a handset pushes the work it did offline.
 *
 * Always 200 when the caller is who they say they are, with a result per mutation. A
 * refusal of one entry is not a failure of the request, and collapsing the two would
 * leave the device unable to tell "your certificate has lapsed" from "the server is
 * down" — the first needs a person, the second needs patience.
 */
export async function POST(request: Request): Promise<Response> {
  let session;
  try {
    session = await openSyncSession('sync.push');
  } catch (error) {
    if (error instanceof AuthError) {
      return problem(error.status, error.status === 401 ? 'unauthenticated' : 'forbidden', error.message);
    }
    throw error;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return problem(400, 'malformed_json', 'The request body is not JSON');
  }

  const parsed = syncRequest.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return problem(
      400,
      'malformed_request',
      issue ? `${issue.path.join('.')}: ${issue.message}` : 'The request body is not valid',
    );
  }

  const results = await applyBatch(
    session,
    parsed.data.mutations,
    parsed.data.deviceId ?? null,
  );

  return Response.json({ results });
}

function problem(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}
