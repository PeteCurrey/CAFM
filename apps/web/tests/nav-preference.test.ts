import { describe, expect, it } from 'vitest';
import { NAV_COOKIE, isCollapsed, navCookie } from '../src/lib/nav-preference';

/**
 * The client writes this cookie and the server reads it. These tests exist because that
 * is two files agreeing on a string, and nothing else would notice if they stopped.
 */

/** Parse the way a browser would, so the round trip is end-to-end rather than assumed. */
function readBack(assignment: string): string | undefined {
  const pair = assignment.split(';')[0] ?? '';
  const equals = pair.indexOf('=');
  if (equals === -1) return undefined;
  return pair.slice(0, equals) === NAV_COOKIE ? pair.slice(equals + 1) : undefined;
}

describe('nav preference', () => {
  it('round-trips collapsed', () => {
    expect(isCollapsed(readBack(navCookie(true)))).toBe(true);
  });

  it('round-trips expanded', () => {
    expect(isCollapsed(readBack(navCookie(false)))).toBe(false);
  });

  it('writes the name the server reads', () => {
    expect(navCookie(true).startsWith(`${NAV_COOKIE}=`)).toBe(true);
  });

  it('is scoped to the whole site, so it holds across screens', () => {
    // Written on /jobs and read on /settings; a default path would scope it to one page.
    expect(navCookie(true)).toContain('path=/');
  });

  it('outlives the session', () => {
    expect(navCookie(true)).toMatch(/max-age=\d{7,}/u);
  });

  it('opens the rail for anything unexpected', () => {
    // A tampered or stale cookie should not break a page; it should just expand.
    for (const value of [undefined, '', 'RAIL', 'true', '1', 'full', 'nonsense']) {
      expect(isCollapsed(value), String(value)).toBe(false);
    }
  });
});
