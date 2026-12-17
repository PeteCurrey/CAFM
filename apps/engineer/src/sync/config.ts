import Constants from 'expo-constants';

/**
 * Where this build talks to.
 *
 * Who it says it is lives in `src/auth/identity.ts`, with the keychain: the device id and
 * the session token are credentials and belong next to each other, and both needed to
 * become asynchronous once they were read from secure storage rather than invented.
 */

/**
 * Returned without a trailing slash, so every caller can append `/api/...` directly.
 * Trimming it here rather than at each call site is the difference between one rule and
 * four places for someone to forget it.
 */
export function baseUrl(): string {
  const configured = Constants.expoConfig?.extra?.['apiBaseUrl'];
  if (typeof configured === 'string' && configured.length > 0) {
    return configured.replace(/\/+$/, '');
  }
  throw new Error('apiBaseUrl is not configured in app.json under expo.extra');
}
