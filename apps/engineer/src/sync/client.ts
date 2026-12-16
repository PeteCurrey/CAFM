import Constants from 'expo-constants';
import {
  HttpSyncTransport,
  SqliteSyncStorage,
  SyncEngine,
  type SyncState,
} from '@cafm/sync';
import { ExpoSqlDriver } from './driver';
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

function baseUrl(): string {
  const configured = Constants.expoConfig?.extra?.['apiBaseUrl'];
  if (typeof configured === 'string' && configured.length > 0) return configured;
  throw new Error('apiBaseUrl is not configured in app.json under expo.extra');
}

function deviceId(): string {
  // Stable for the installation. Part of the storage key the server derives, so two
  // handsets that happen to pick the same blob id still get different files.
  return Constants.sessionId;
}

export async function syncEngine(): Promise<SyncEngine> {
  if (engine) return engine;
  opening ??= (async () => {
    const storage = await SqliteSyncStorage.open(await ExpoSqlDriver.open());
    engine = new SyncEngine({
      storage,
      transport: new HttpSyncTransport({
        baseUrl: baseUrl(),
        deviceId: deviceId(),
        fetch: (url, init) => fetch(url, init),
        files: reactNativeFileSender,
        // Replaced when the identity provider lands; the web app's dev session cookie
        // is what the server reads today, and this is where a real token will go.
        headers: async () => ({}),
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
