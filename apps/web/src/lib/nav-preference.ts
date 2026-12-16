/**
 * Whether the navigation rail is collapsed, as a cookie.
 *
 * The client writes it and the server reads it, in different files. That is two places
 * agreeing on a magic string, which is the part worth testing — the React state beside it
 * is a boolean. Both sides go through here so they cannot drift.
 *
 * Not a security boundary: it decides a width. It is deliberately readable by script,
 * because the rail has to move on click without waiting for a round trip.
 */

export const NAV_COOKIE = 'cafm-nav';

const COLLAPSED = 'rail';
const EXPANDED = 'full';

/** A year. Losing a display preference is an inconvenience, not a bug. */
const MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

/** The value to assign to `document.cookie`. */
export function navCookie(collapsed: boolean): string {
  const value = collapsed ? COLLAPSED : EXPANDED;
  return `${NAV_COOKIE}=${value};path=/;max-age=${MAX_AGE_SECONDS};samesite=lax`;
}

/**
 * Read the stored preference.
 *
 * Anything other than the collapsed marker means expanded, including absent and junk: a
 * tampered cookie should open the rail, never break the page.
 */
export function isCollapsed(cookieValue: string | undefined): boolean {
  return cookieValue === COLLAPSED;
}
