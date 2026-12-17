import type { HandsetPull, HandsetVisit } from '@cafm/domain/handset';
import { SessionExpired, authHeaders } from '../auth/identity';
import { baseUrl } from '../sync/config';
import { workMirror } from './mirror';

export interface PullReport {
  /** Visits whose detail arrived. */
  received: number;
  /** Visits held after the pull, including those that did not change. */
  held: number;
  /** The server had more than one pull carries; call again. */
  truncated: boolean;
}

/**
 * Fetch the engineer's work and reconcile the local mirror against it.
 *
 * The watermark comes from the mirror rather than from memory, so a cold start resumes
 * where the last pull finished and a fresh install asks for everything.
 */
export async function pullWork(): Promise<PullReport> {
  const mirror = await workMirror();
  const since = await mirror.watermark();

  // Built by hand, not with `URL`. React Native's implementation of `searchParams` is
  // incomplete — the same reason packages/domain is compiled without a DOM lib — and this
  // is a device, so the laptop would never have shown the failure.
  const url =
    `${baseUrl()}/api/sync` +
    (since === null ? '' : `?since=${encodeURIComponent(since)}`);

  const response = await fetch(url, {
    method: 'GET',
    headers: { accept: 'application/json', ...(await authHeaders()) },
  });

  if (response.status === 401) throw new SessionExpired();

  if (!response.ok) {
    throw new Error(`Could not read work: ${response.status}`);
  }

  const body = (await response.json()) as unknown;
  const pull = readPull(body);

  await mirror.apply({
    records: pull.visits,
    ids: pull.visitIds,
    syncedAt: pull.syncedAt,
  });

  return {
    received: pull.visits.length,
    held: await mirror.count(),
    truncated: pull.truncated,
  };
}

/**
 * Trust the body only as far as its shape goes.
 *
 * The important part is `visitIds`: the mirror deletes everything absent from it, so a
 * malformed or truncated body that arrived as `{}` would wipe an engineer's day. Where the
 * manifest is not a list of strings this returns `null` for it, which the mirror reads as
 * "the server did not say" and leaves the cache alone. A missing watermark is treated the
 * same way — better to re-fetch everything next time than to advance past work.
 */
function readPull(body: unknown): {
  visits: HandsetVisit[];
  visitIds: string[] | null;
  syncedAt: string;
  truncated: boolean;
} {
  if (typeof body !== 'object' || body === null) {
    throw new Error('Could not read work: the response was not an object');
  }
  const pull = body as Partial<HandsetPull>;

  if (typeof pull.syncedAt !== 'string') {
    throw new Error('Could not read work: the response carried no watermark');
  }

  const visitIds =
    Array.isArray(pull.visitIds) && pull.visitIds.every((id) => typeof id === 'string')
      ? pull.visitIds
      : null;

  const visits = Array.isArray(pull.visits)
    ? pull.visits.filter(
        (visit): visit is HandsetVisit =>
          typeof visit === 'object' && visit !== null && typeof visit.id === 'string',
      )
    : [];

  return {
    visits,
    visitIds,
    syncedAt: pull.syncedAt,
    truncated: pull.truncated === true,
  };
}
