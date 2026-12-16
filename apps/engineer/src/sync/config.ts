import Constants from 'expo-constants';

/**
 * Where this build talks to, and who it says it is.
 *
 * Shared by the outbox and the pull so there is one answer to each question. Two
 * definitions of `deviceId` would be two devices as far as the server's storage keys are
 * concerned, and the same photo would be stored twice under different names.
 */

export function baseUrl(): string {
  const configured = Constants.expoConfig?.extra?.['apiBaseUrl'];
  if (typeof configured === 'string' && configured.length > 0) return configured;
  throw new Error('apiBaseUrl is not configured in app.json under expo.extra');
}

export function deviceId(): string {
  // Stable for the installation. Part of the storage key the server derives, so two
  // handsets that happen to pick the same blob id still get different files.
  return Constants.sessionId;
}

/**
 * Credentials for a request.
 *
 * Empty until the identity provider lands: the web app's dev session cookie is what the
 * server reads today. This is the single place a real bearer token will go, which is why
 * both the outbox and the pull call it rather than building their own headers.
 */
export async function authHeaders(): Promise<Record<string, string>> {
  return {};
}
