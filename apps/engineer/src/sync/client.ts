import {
  HttpSyncTransport,
  SqliteSyncStorage,
  SyncEngine,
  type SyncState,
} from '@cafm/sync';
import { authHeaders, deviceId } from '../auth/identity';
import { baseUrl } from './config';
import { database } from './database';
import { reactNativeFileSender } from './files';

/**
 * The one sync engine this app has.
 *
 * Built once and shared. Two engines over one database would both read the queue, both
 * decide an entry was due, and both send it — and while the server deduplicates, the
 * handset would be uploading every photo twice over a connection that is the scarce
 * resource in the first place.
 */
let engine: SyncEngine | undefined;
let opening: Promise<SyncEngine> | undefined;

export async function syncEngine(): Promise<SyncEngine> {
  if (engine) return engine;
  opening ??= (async () => {
    const storage = await SqliteSyncStorage.open(await database());
    engine = new SyncEngine({
      storage,
      transport: new HttpSyncTransport({
        baseUrl: baseUrl(),
        deviceId: await deviceId(),
        fetch: (url, init) => fetch(url, init),
        files: reactNativeFileSender,
        headers: authHeaders,
      }),
      now: () => Date.now(),
    });
    return engine;
  })();
  return opening;
}

export async function syncState(): Promise<SyncState> {
  return (await syncEngine()).state();
}
