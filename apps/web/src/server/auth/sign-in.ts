import 'server-only';
import type { SessionKind } from '../../../generated/prisma/enums';
import type { Role } from '@cafm/domain/permissions';
import { adminDb, withTenant } from '../db';
import { recordAudit } from '../audit';
import { hashPassword, needsRehash, verifyAgainstNothing, verifyPassword } from './password';
import { mintSession, revokeAllForUser, revokeSession, type MintedSession } from './sessions';

/**
 * Signing in.
 *
 * Three things are deliberate here and each is easy to get wrong.
 *
 * First, every failure answers `rejected`, with no field saying which failure it was. No
 * such account, wrong password, locked, archived user, no active membership: one shape.
 * A caller cannot tell them apart and neither can an attacker enumerating a contractor's
 * staff list — which, for a firm whose engineers hold keys to client buildings, is a list
 * worth having.
 *
 * Second, an unknown email still pays for an Argon2 verification. Returning early on a
 * missing row would make "no such account" measurably faster than "wrong password", and
 * the indistinguishable answers above would then be distinguishable with a stopwatch.
 *
 * Third, a session is pinned to one tenant, so a user with no active membership anywhere
 * cannot hold one. Authentication and authorisation stay separate — non-negotiable 3 —
 * but the door itself does not open on authentication alone.
 */

/** Consecutive failures before the credential starts locking. */
const FREE_ATTEMPTS = 4;

/** First lock, doubling with each further failure. */
const FIRST_LOCK_MS = 30_000;

/**
 * The longest a credential stays locked.
 *
 * Capped, and capped low, because this control cuts both ways: anyone who knows an
 * engineer's email address can hold their account shut by failing on purpose, and an
 * engineer locked out on a roof at seven in the morning is a real operational cost
 * weighed against a guessing attack that Argon2 has already made expensive. Fifteen
 * minutes makes online guessing pointless without making the system deniable for long.
 *
 * The complementary control is per-address rate limiting at the edge, which this cannot
 * do from inside a request handler and which is noted in ADR 0007 as outstanding.
 */
const MAX_LOCK_MS = 15 * 60_000;

export interface OrganisationOption {
  orgId: string;
  name: string;
  role: Role;
}

export type SignInResult =
  | {
      outcome: 'signed-in';
      session: MintedSession;
      userId: string;
      orgId: string;
      /** Every tenant this user may act in, for an organisation switcher. */
      organisations: readonly OrganisationOption[];
    }
  | { outcome: 'rejected' };

export interface SignInInput {
  email: string;
  password: string;
  kind: SessionKind;
  /** Which tenant to enter. Omitted, the first membership by organisation name wins. */
  orgId?: string | null;
  deviceId?: string | null;
  deviceName?: string | null;
  now?: Date;
}

export async function signIn(input: SignInInput): Promise<SignInResult> {
  const now = input.now ?? new Date();
  const email = normaliseEmail(input.email);

  const user = await adminDb.user.findUnique({
    where: { email },
    select: {
      id: true,
      archivedAt: true,
      credential: {
        select: {
          id: true,
          passwordHash: true,
          failedAttempts: true,
          lockedUntil: true,
        },
      },
      memberships: {
        where: { isActive: true, org: { archivedAt: null, status: { in: ['TRIAL', 'ACTIVE'] } } },
        select: { orgId: true, role: true, org: { select: { name: true } } },
        orderBy: { org: { name: 'asc' } },
      },
    },
  });

  if (user === null || user.credential === null) {
    await verifyAgainstNothing(input.password);
    return { outcome: 'rejected' };
  }

  const credential = user.credential;

  // A locked credential is still verified against, for the same reason an unknown email
  // is: so that being locked cannot be detected by how long the answer takes.
  const locked = credential.lockedUntil !== null && credential.lockedUntil > now;
  const correct = await verifyPassword(credential.passwordHash, input.password);

  if (!correct) {
    await countFailure(credential.id, credential.failedAttempts, now);
    return { outcome: 'rejected' };
  }

  if (locked) {
    // The password was right, so the lock is about to expire into a working account.
    // Do not extend it on a correct password — that would let an attacker who knows the
    // address keep a locked-out engineer locked out indefinitely while they guess.
    return { outcome: 'rejected' };
  }

  // The password was right, so the count of wrong ones resets whatever happens next.
  // `signedIn` is held back until a session is actually minted: `lastSignInAt` is read by
  // humans deciding whether an account is still in use, and a correct password that
  // opened nothing is not a sign-in.
  await clearFailures(credential.id, now, false);

  if (user.archivedAt !== null || user.memberships.length === 0) {
    return { outcome: 'rejected' };
  }

  const organisations: OrganisationOption[] = user.memberships.map((membership) => ({
    orgId: membership.orgId,
    name: membership.org.name,
    role: membership.role as Role,
  }));

  const chosen =
    input.orgId == null
      ? organisations[0]
      : organisations.find((option) => option.orgId === input.orgId);

  // A real password for a tenant this user is not in. Not a credential failure, so it
  // does not count towards the lock, but it is not a sign-in either.
  if (chosen === undefined) return { outcome: 'rejected' };

  if (needsRehash(credential.passwordHash)) {
    // The parameters in the stored hash are below what this build writes. We hold the
    // plaintext exactly once per sign-in, so this is the only moment it can be upgraded.
    await adminDb.credential.update({
      where: { id: credential.id },
      data: { passwordHash: await hashPassword(input.password) },
    });
  }

  await clearFailures(credential.id, now, true);

  const session = await mintSession({
    userId: user.id,
    orgId: chosen.orgId,
    kind: input.kind,
    deviceId: input.deviceId ?? null,
    deviceName: input.deviceName ?? null,
    now,
  });

  await withTenant(chosen.orgId, (db) =>
    recordAudit(db, { orgId: chosen.orgId, userId: user.id }, {
      action: 'auth.signed_in',
      entityType: 'session',
      entityId: session.sessionId,
      actorKind: input.kind === 'DEVICE' ? 'MOBILE' : 'WEB',
      changes: {
        kind: input.kind,
        deviceId: input.deviceId ?? null,
        deviceName: input.deviceName ?? null,
      },
    }),
  );

  return { outcome: 'signed-in', session, userId: user.id, orgId: chosen.orgId, organisations };
}

/**
 * Move an existing session to another of the user's tenants.
 *
 * A new session rather than an update, because the old token has already been handed to
 * the client and a token that silently changes which tenant it opens is a token whose
 * meaning is not fixed. The old one is revoked, so a copy taken from a log cannot be
 * replayed against the tenant it used to reach.
 *
 * The caller's current session is the authentication — the password is not re-asked, and
 * must not be, or a tenant switch becomes a second place to guess it.
 */
export async function switchOrganisation(
  currentToken: string,
  userId: string,
  kind: SessionKind,
  orgId: string,
  now: Date = new Date(),
): Promise<MintedSession | null> {
  const membership = await adminDb.membership.findFirst({
    where: {
      userId,
      orgId,
      isActive: true,
      org: { archivedAt: null, status: { in: ['TRIAL', 'ACTIVE'] } },
    },
    select: { id: true },
  });

  if (membership === null) return null;

  const session = await mintSession({ userId, orgId, kind, now });
  await revokeSession(currentToken, 'switched_organisation');

  await withTenant(orgId, (db) =>
    recordAudit(db, { orgId, userId }, {
      action: 'auth.switched_organisation',
      entityType: 'session',
      entityId: session.sessionId,
      actorKind: kind === 'DEVICE' ? 'MOBILE' : 'WEB',
    }),
  );

  return session;
}

export type PasswordChangeResult =
  | { outcome: 'changed'; session: MintedSession }
  | { outcome: 'rejected' };

/**
 * Change your own password, and keep this browser signed in.
 *
 * The old password is re-asked even though the caller already holds a session, because a
 * session is a device that was signed in once and a password change is the thing that
 * takes every other device away. An unattended desk must not be enough to lock a
 * colleague out of their own account.
 *
 * Two details are easy to miss. The wrong current password counts towards the credential
 * lock exactly as a sign-in would — without that, this is an oracle for guessing a
 * password that bypasses the lock entirely, reachable by anyone who sits down at an
 * unlocked machine. And `setPassword` revokes *every* session, this one included, so a
 * replacement is minted here and handed back for the caller to put in the cookie; leaving
 * that out would sign the person out of the form they just submitted and read as a
 * failure.
 */
export async function changeOwnPassword(input: {
  userId: string;
  orgId: string;
  kind: SessionKind;
  current: string;
  next: string;
  now?: Date;
}): Promise<PasswordChangeResult> {
  const now = input.now ?? new Date();

  const credential = await adminDb.credential.findUnique({
    where: { userId: input.userId },
    select: { id: true, passwordHash: true, failedAttempts: true, lockedUntil: true },
  });

  if (credential === null) {
    await verifyAgainstNothing(input.current);
    return { outcome: 'rejected' };
  }

  const locked = credential.lockedUntil !== null && credential.lockedUntil > now;
  const correct = await verifyPassword(credential.passwordHash, input.current);

  if (!correct) {
    await countFailure(credential.id, credential.failedAttempts, now);
    return { outcome: 'rejected' };
  }

  if (locked) return { outcome: 'rejected' };

  // Writes the new hash and cuts every session the identity holds, in every tenant.
  await setPassword(input.userId, input.next, 'password_changed', now);

  const session = await mintSession({
    userId: input.userId,
    orgId: input.orgId,
    kind: input.kind,
    now,
  });

  await withTenant(input.orgId, (db) =>
    recordAudit(db, { orgId: input.orgId, userId: input.userId }, {
      action: 'auth.password_changed',
      entityType: 'session',
      entityId: session.sessionId,
      actorKind: input.kind === 'DEVICE' ? 'MOBILE' : 'WEB',
    }),
  );

  return { outcome: 'changed', session };
}

/**
 * Set or replace a password, and cut every session the user holds.
 *
 * Revocation is the whole reason this is one function rather than an update: a password
 * is changed because it might be known, and leaving the sessions it opened alive would
 * hand the attacker the thing the change was meant to take away.
 */
export async function setPassword(
  userId: string,
  plaintext: string,
  reason: string,
  now: Date = new Date(),
): Promise<void> {
  const passwordHash = await hashPassword(plaintext);

  await adminDb.credential.upsert({
    where: { userId },
    create: { userId, passwordHash, createdAt: now },
    update: { passwordHash, failedAttempts: 0, lockedUntil: null },
  });

  await revokeAllForUser(userId, reason);
}

/**
 * The one spelling of an address.
 *
 * Exported because the administration path has to find the same row a sign-in would:
 * invite `Dave.Okonkwo@Example.com`, and the sign-in that follows arrives lowercased, so
 * a second spelling here would create a second identity nobody can sign in to.
 */
export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Record a wrong password, and lock once they stop being occasional.
 *
 * The backoff doubles from thirty seconds and stops at `MAX_LOCK_MS`. `failedAttempts`
 * keeps counting past the cap so that the count in the row is the truth about the
 * account, not a number that saturates and hides a sustained attack from anyone reading
 * it later.
 */
async function countFailure(
  credentialId: string,
  failedAttempts: number,
  now: Date,
): Promise<void> {
  const next = failedAttempts + 1;
  const over = next - FREE_ATTEMPTS;
  const lockedUntil =
    over <= 0
      ? null
      : new Date(now.getTime() + Math.min(MAX_LOCK_MS, FIRST_LOCK_MS * 2 ** (over - 1)));

  await adminDb.credential.update({
    where: { id: credentialId },
    data: { failedAttempts: next, lockedUntil },
  });
}

async function clearFailures(
  credentialId: string,
  now: Date,
  signedIn: boolean,
): Promise<void> {
  await adminDb.credential.update({
    where: { id: credentialId },
    data: {
      failedAttempts: 0,
      lockedUntil: null,
      ...(signedIn ? { lastSignInAt: now } : {}),
    },
  });
}

/** Sign out, and say so in the tenant's audit trail. */
export async function signOut(
  token: string,
  actor: { userId: string; orgId: string } | null,
): Promise<void> {
  await revokeSession(token, 'signed_out');

  if (actor === null) return;

  await withTenant(actor.orgId, (db) =>
    recordAudit(db, actor, { action: 'auth.signed_out', entityType: 'session' }),
  );
}
