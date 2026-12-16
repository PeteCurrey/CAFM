import { SyncMirror } from '@cafm/sync';
import type { HandsetVisit } from '@cafm/domain/handset';
import { database } from '../sync/database';

/**
 * The engineer's work, as last heard from the server.
 *
 * Everything the screens read comes from here rather than from a response, so the app
 * behaves identically whether or not there is signal: a pull writes to this, the screens
 * read from this, and the two never have to be sequenced. An engineer in a basement plant
 * room sees the same list they saw in the van.
 */
let mirror: SyncMirror<HandsetVisit> | undefined;
let opening: Promise<SyncMirror<HandsetVisit>> | undefined;

export async function workMirror(): Promise<SyncMirror<HandsetVisit>> {
  if (mirror) return mirror;
  opening ??= (async () => {
    mirror = await SyncMirror.open<HandsetVisit>(await database(), {
      table: 'cached_visit',
      id: (visit) => visit.id,
      // Unscheduled work sorts last, which is where an engineer expects it: today's
      // bookings first, then whatever has no date yet.
      orderKey: (visit) => visit.plannedStartAt,
    });
    return mirror;
  })();
  return opening;
}

export async function cachedVisits(): Promise<HandsetVisit[]> {
  return (await workMirror()).all();
}
