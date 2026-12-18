import 'server-only';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { SessionKind } from '../../../generated/prisma/enums';
import { adminDb } from '../db';

/**
 * Sessions: opaque tokens, stored only as hashes.
 *
 * Not a JWT, and the reason is revocation. A signed token is valid until it expires,
 * because nothing has to be consulted to trust it — which is precisely the property we
 * cannot afford. An engineer leaves on Friday, a handset is left on a roof, a membership
 * is withdrawn mid-shift: all three have to take effect now, not at the end of a token's
 * life. JWT's advantage is skipping a database read, and we do not skip one anyway —
 * `getMembership` reads on every request, because authorisation is per-tenant and cannot
 * be carried in a claim we would then have to trust.
 *
 * So: a random token to the client, a SHA-256 of it in the row. A dump of the table
 * cannot be replayed, and the lookup is a single indexed read.
 */

/** 256 bits from the platform CSPRNG. Long enough that guessing is not a strategy. */
const TOKEN_BYTES = 32;

const LIFETIME = {
  /**
   * Office staff, at a desk, on a machine someone else can walk up to.
   */
  WEB: { absoluteMs: 7 * 86_400_000, idleMs: 24 * 3_600_000 },
  /**
   * A handset. Longer on both counts, because being unreachable is this device's normal
   * condition rather than a fault: an engineer on a week of nights with no signal in a
   * plant room must not come back to a sign-in screen and an undelivered queue. The
   * trade is real and is accepted knowingly — a lost handset is cut off by revoking its
   * session, which is why `deviceId` is on the row.
   */
  DEVICE: { absoluteMs: 90 * 86_400_000, idleMs: 30 * 86_400_000 },
} as const satisfies Record<SessionKind, { absoluteMs: number; idleMs: number }>;

/**
 * How stale `lastSeenAt` may get before it is written again.
 *
 * Idle expiry needs to know roughly when a session was last used, not exactly. Writing on
 * every request would add a write to every authenticated read in the application for a
 * precision nothing needs.
 */
const TOUCH_AFTER_MS = 5 * 60_000;

export interface MintedSession {
  /** Given to the client once and never recoverable from the database. */
  token: string;
  sessionId: string;
  expiresAt: Date;
}

export interface ResolvedSession {
  sessionId: string;
  userId: string;
  orgId: string;
  email: string;
  kind: SessionKind;
  deviceId: string | null;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export async function mintSession(input: {
  userId: string;
  orgId: string;
  kind: SessionKind;
  deviceId?: string | null;
  deviceName?: string | null;
  now?: Date;
}): Promise<MintedSession> {
  const now = input.now ?? new Date();
  const token = randomBytes(TOKEN_BYTES).toString('base64url');
  const expiresAt = new Date(now.getTime() + LIFETIME[input.kind].absoluteMs);

  const session = await adminDb.session.create({
    data: {
      tokenHash: hashToken(token),
      userId: input.userId,
      orgId: input.orgId,
      kind: input.kind,
      deviceId: input.deviceId ?? null,
      deviceName: input.deviceName ?? null,
      createdAt: now,
      lastSeenAt: now,
      expiresAt,
    },
    select: { id: true },
  });

  return { token, sessionId: session.id, expiresAt };
}

/**
 * Resolve a token to a session, or null.
 *
 * Null covers every reason equally — no such token, revoked, past its absolute life, idle
 * too long — because the caller has nothing useful to do with the distinction and an
 * attacker would. An expired session is revoked on the way past rather than left to a
 * sweep, so the row stops being a live credential the moment it is seen to be one.
 */
export async function resolveSession(
  token: string,
  now: Date = new Date(),
): Promise<ResolvedSession | null> {
  if (token.length === 0) return null;

  const session = await adminDb.session.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      id: true,
      tokenHash: true,
      userId: true,
      orgId: true,
      kind: true,
      deviceId: true,
      lastSeenAt: true,
      expiresAt: true,
      revokedAt: true,
      user: { select: { email: true, archivedAt: true } },
    },
  });

  if (session === null) return null;

  // The row was found by an indexed lookup on the hash, so this can only fail on a
  // collision — but comparing the hashes we hold, rather than trusting the index, costs
  // nothing and means a future change to the lookup cannot silently weaken it.
  if (!sameToken(session.tokenHash, hashToken(token))) return null;

  if (session.revokedAt !== null) return null;
  if (session.user.archivedAt !== null) return null;

  const idleMs = LIFETIME[session.kind].idleMs;
  const expired =
    session.expiresAt <= now || session.lastSeenAt.getTime() + idleMs <= now.getTime();

  if (expired) {
    await adminDb.session.update({
      where: { id: session.id },
      data: { revokedAt: now, revokedReason: 'expired' },
    });
    return null;
  }

  if (session.lastSeenAt.getTime() + TOUCH_AFTER_MS <= now.getTime()) {
    await adminDb.session.update({
      where: { id: session.id },
      data: { lastSeenAt: now },
    });
  }

  return {
    sessionId: session.id,
    userId: session.userId,
    orgId: session.orgId,
    email: session.user.email,
    kind: session.kind,
    deviceId: session.deviceId,
  };
}

export async function revokeSession(token: string, reason: string): Promise<void> {
  await adminDb.session.updateMany({
    where: { tokenHash: hashToken(token), revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
}

export async function revokeSessionById(sessionId: string, reason: string): Promise<void> {
  await adminDb.session.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
}

/**
 * Cut off every session a user holds, in every tenant.
 *
 * For a password change, and for someone leaving. Deliberately not scoped to one tenant:
 * a credential is platform-level, so a compromised one is compromised everywhere, and
 * leaving the other tenants' sessions alive would be the whole point of the attack.
 */
export async function revokeAllForUser(userId: string, reason: string): Promise<number> {
  const result = await adminDb.session.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
  return result.count;
}

export interface SessionRow {
  sessionId: string;
  kind: SessionKind;
  /** What the handset called itself at sign-in. Null for a browser. */
  deviceName: string | null;
  deviceId: string | null;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  revokedReason: string | null;
}

/**
 * Every session a user holds in one tenant, newest first.
 *
 * For the office screen that answers "which devices is this person signed in on, and
 * which one did they leave on a roof". Scoped to the tenant on purpose: an administrator
 * at one contractor has no business seeing that an engineer also works for another, and
 * `revokeAllForUser` — which is deliberately not scoped — is reached only by a password
 * change, where the credential itself is platform-wide and so the blast radius must be.
 *
 * Revoked and expired rows are returned too. "That phone was signed out on Tuesday" is
 * the answer to the question being asked, and a list that silently drops them makes a
 * revocation look like it never happened.
 */
export async function listSessionsForUser(
  userId: string,
  orgId: string,
  limit = 50,
): Promise<SessionRow[]> {
  const rows = await adminDb.session.findMany({
    where: { userId, orgId },
    select: {
      id: true, kind: true, deviceName: true, deviceId: true,
      createdAt: true, lastSeenAt: true, expiresAt: true,
      revokedAt: true, revokedReason: true,
    },
    orderBy: { lastSeenAt: 'desc' },
    take: limit,
  });

  return rows.map((row) => ({
    sessionId: row.id,
    kind: row.kind,
    deviceName: row.deviceName,
    deviceId: row.deviceId,
    createdAt: row.createdAt,
    lastSeenAt: row.lastSeenAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    revokedReason: row.revokedReason,
  }));
}

/**
 * Cut off the sessions a user holds in one tenant, and only that tenant.
 *
 * The counterpart to `revokeAllForUser`, and the distinction is the whole reason both
 * exist. Withdrawing a membership withdraws access to this organisation; it says nothing
 * about the person's identity, their password, or the other contractor they work for on
 * Thursdays. Reaching further would be one tenant's administrator ending another
 * tenant's engineer's shift.
 */
export async function revokeSessionsForUserInOrg(
  userId: string,
  orgId: string,
  reason: string,
): Promise<number> {
  const result = await adminDb.session.updateMany({
    where: { userId, orgId, revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
  return result.count;
}

/**
 * Revoke one session, if it belongs to this user in this tenant.
 *
 * The scoping is not decoration. The id arrives from a form, and `revokeSessionById`
 * would act on any row in the platform that matched it — including, if an id ever leaked
 * into a log or a URL someone kept, another tenant's. Returns whether a live row was
 * actually ended, so the caller can tell "signed that phone out" from "it was already
 * out" and audit the truth.
 */
export async function revokeOwnedSession(input: {
  sessionId: string;
  userId: string;
  orgId: string;
  reason: string;
}): Promise<boolean> {
  const result = await adminDb.session.updateMany({
    where: {
      id: input.sessionId,
      userId: input.userId,
      orgId: input.orgId,
      revokedAt: null,
    },
    data: { revokedAt: new Date(), revokedReason: input.reason },
  });
  return result.count > 0;
}

function sameToken(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
