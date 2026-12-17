import * as SecureStore from 'expo-secure-store';
import { randomUUID } from 'expo-crypto';
import { baseUrl } from '../sync/config';

/**
 * Who this handset is, and what it holds to prove it.
 *
 * Two values live in the keychain and nowhere else.
 *
 * The device id is generated once, on first launch, and kept for the life of the
 * installation. It was `Constants.sessionId`, which looked right and was not: that value
 * changes every time the app is launched. The server derives evidence storage keys from
 * it and a lost handset is cut off by it, so a device whose id changed overnight would
 * file this morning's photos under a second identity and could not be revoked by the one
 * in its session row.
 *
 * The session token is the credential itself. `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` is
 * chosen on both counts: after first unlock, because the outbox must be able to flush
 * while the phone is locked in a van, and this-device-only, because a token restored from
 * an iCloud backup onto a replacement phone is a live credential in a backup — and the
 * engineer can simply sign in again.
 */

const DEVICE_KEY = 'cafm.deviceId';
const TOKEN_KEY = 'cafm.sessionToken';
const IDENTITY_KEY = 'cafm.identity';

const KEYCHAIN = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
} as const;

export interface Organisation {
  orgId: string;
  name: string;
  role: string;
}

export interface Identity {
  userId: string;
  orgId: string;
  email: string;
  /** When the server will stop accepting this token whatever the device does. */
  expiresAt: string;
  organisations: readonly Organisation[];
}

/**
 * The server no longer accepts this handset's token.
 *
 * Distinct from any other failure because the answer is different: a timeout means wait,
 * a 403 means somebody has to change a permission, and this means sign in again. The app
 * routes on the type rather than on a status code read from a message string.
 */
export class SessionExpired extends Error {
  constructor() {
    super('This handset has been signed out. Sign in again.');
    this.name = 'SessionExpired';
  }
}

export type SignInOutcome =
  | { ok: true; identity: Identity }
  | { ok: false; message: string };

let cachedDeviceId: string | null = null;
let cachedToken: string | null | undefined;
let cachedIdentity: Identity | null | undefined;

/**
 * This installation's id, created on first use.
 *
 * Not `randomUUID()` per call and not a hash of anything the platform might change under
 * us: written once, read thereafter. The in-memory copy exists because the outbox asks
 * for it on every flush and the keychain is a cross-process call.
 */
export async function deviceId(): Promise<string> {
  if (cachedDeviceId !== null) return cachedDeviceId;

  const stored = await SecureStore.getItemAsync(DEVICE_KEY, KEYCHAIN);
  if (stored !== null && stored.length > 0) {
    cachedDeviceId = stored;
    return stored;
  }

  const created = randomUUID();
  await SecureStore.setItemAsync(DEVICE_KEY, created, KEYCHAIN);
  cachedDeviceId = created;
  return created;
}

export async function sessionToken(): Promise<string | null> {
  if (cachedToken !== undefined) return cachedToken;
  cachedToken = await SecureStore.getItemAsync(TOKEN_KEY, KEYCHAIN);
  return cachedToken;
}

export async function currentIdentity(): Promise<Identity | null> {
  if (cachedIdentity !== undefined) return cachedIdentity;

  const raw = await SecureStore.getItemAsync(IDENTITY_KEY, KEYCHAIN);
  if (raw === null) {
    cachedIdentity = null;
    return null;
  }

  try {
    cachedIdentity = JSON.parse(raw) as Identity;
  } catch {
    // A keychain entry we cannot read is not a crash — it is a sign-in.
    cachedIdentity = null;
  }
  return cachedIdentity;
}

/**
 * Credentials for a request.
 *
 * Returns nothing when there is no token, rather than throwing. The caller is the outbox
 * or the pull, and both already handle a 401 by parking the stream; turning "not signed
 * in" into an exception would make the sync engine's own error handling the place where
 * sign-in state is decided, which is not where it belongs.
 */
export async function authHeaders(): Promise<Record<string, string>> {
  const token = await sessionToken();
  return token === null ? {} : { authorization: `Bearer ${token}` };
}

/**
 * Exchange an email and password for a token.
 *
 * Built by hand rather than with `URL`: React Native's implementation is incomplete and
 * nothing in the toolchain catches it — only a device would.
 */
export async function signIn(email: string, password: string): Promise<SignInOutcome> {
  const device = await deviceId();

  let response: Response;
  try {
    response = await fetch(`${baseUrl()}/api/auth/device`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        email,
        password,
        deviceId: device,
        deviceName: 'Engineer handset',
      }),
    });
  } catch {
    return { ok: false, message: 'No connection. Sign in needs signal, once.' };
  }

  if (response.status === 401) {
    return { ok: false, message: 'That email and password do not match an account.' };
  }

  if (!response.ok) {
    return { ok: false, message: `The server refused the sign-in (${response.status}).` };
  }

  let body: {
    token?: unknown;
    expiresAt?: unknown;
    userId?: unknown;
    orgId?: unknown;
    organisations?: unknown;
  };
  try {
    body = (await response.json()) as typeof body;
  } catch {
    return { ok: false, message: 'The server sent something this app could not read.' };
  }

  if (
    typeof body.token !== 'string' ||
    typeof body.userId !== 'string' ||
    typeof body.orgId !== 'string' ||
    typeof body.expiresAt !== 'string'
  ) {
    return { ok: false, message: 'The server sent something this app could not read.' };
  }

  const identity: Identity = {
    userId: body.userId,
    orgId: body.orgId,
    email,
    expiresAt: body.expiresAt,
    organisations: Array.isArray(body.organisations)
      ? (body.organisations as Organisation[])
      : [],
  };

  await SecureStore.setItemAsync(TOKEN_KEY, body.token, KEYCHAIN);
  await SecureStore.setItemAsync(IDENTITY_KEY, JSON.stringify(identity), KEYCHAIN);
  cachedToken = body.token;
  cachedIdentity = identity;

  return { ok: true, identity };
}

/**
 * Tell the server to revoke this token, then forget it.
 *
 * The server call is attempted but not required: a handset with no signal must still be
 * able to sign out, and the token it forgets expires on its own. Forgetting locally is
 * the part that cannot fail, so it is the part that happens last and unconditionally.
 */
export async function signOut(): Promise<void> {
  const token = await sessionToken();

  if (token !== null) {
    try {
      await fetch(`${baseUrl()}/api/auth/device`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${token}` },
      });
    } catch {
      // Offline. The row stays live until it expires; nothing better is available here.
    }
  }

  await SecureStore.deleteItemAsync(TOKEN_KEY, KEYCHAIN);
  await SecureStore.deleteItemAsync(IDENTITY_KEY, KEYCHAIN);
  cachedToken = null;
  cachedIdentity = null;
}
