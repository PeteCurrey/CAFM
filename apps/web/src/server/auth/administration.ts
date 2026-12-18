import 'server-only';
import { randomUUID } from 'node:crypto';
import { adminDb } from '../db';
import { normaliseEmail } from './sign-in';

/**
 * Identity, as an administrator touches it.
 *
 * Everything here reads or writes `user` and `credential` with the owner connection, and
 * that needs justifying against non-negotiable 2. The exemption is the same one
 * `getMembership` and `signIn` already take: an identity is *platform*-level, not
 * tenant-level. The runtime role is granted nothing at all on `credential` — not even
 * SELECT — because a policy cannot protect the lookup that establishes the tenant in the
 * first place, and a user's email address is unique across the platform rather than
 * within an organisation.
 *
 * What keeps that from being a hole is the order of operations in the caller. Every
 * function here takes a `userId`, never a membership and never an email from a form, and
 * `src/server/services/people.ts` only ever passes one it has just read back through the
 * tenant-pinned client. The authorisation, the tenant check and the audit event all
 * happen out there, where `ctx` is; this file is the part that cannot be expressed in SQL
 * policy and nothing more.
 *
 * `resolveIdentity` is the one exception, and it takes an email because that is the
 * question — and because answering it is the thing a single tenant provably cannot do.
 */

export interface CredentialSummary {
  /** Whether they can sign in at all. False until someone sets a first password. */
  hasPassword: boolean;
  lastSignInAt: Date | null;
  /** Set while the credential is throttled after repeated wrong passwords. */
  lockedUntil: Date | null;
  failedAttempts: number;
}

export async function credentialSummary(userId: string): Promise<CredentialSummary> {
  const credential = await adminDb.credential.findUnique({
    where: { userId },
    select: { lastSignInAt: true, lockedUntil: true, failedAttempts: true },
  });

  if (credential === null) {
    return { hasPassword: false, lastSignInAt: null, lockedUntil: null, failedAttempts: 0 };
  }

  return {
    hasPassword: true,
    lastSignInAt: credential.lastSignInAt,
    lockedUntil: credential.lockedUntil,
    failedAttempts: credential.failedAttempts,
  };
}

export interface ResolvedIdentity {
  userId: string;
  /** False when this call created the row. */
  existed: boolean;
  /** Whether they already have a password — in which case do not write a new one. */
  hasPassword: boolean;
}

/**
 * Find the identity behind an address, or create one.
 *
 * The same person genuinely works for more than one FM contractor — a lift engineer on a
 * subcontract is the ordinary case, not the exotic one — so an email that already exists
 * must be *attached*, not refused. The alternative is a second identity with a mangled
 * address, two passwords and a sign-in that opens the wrong tenant.
 *
 * Two consequences are accepted knowingly. An administrator who types a colleague's
 * address learns that the address is already known to the platform, and sees the name on
 * it once the membership exists; that is a disclosure, bounded to someone this tenant has
 * already trusted with `user.manage`, and the alternative — refusing the address — is the
 * same disclosure with the engineer locked out. And an identity that already has a
 * password keeps it: `hasPassword` is reported so the caller writes nothing, because one
 * contractor resetting another contractor's engineer's password would be the attack this
 * whole file is careful about.
 *
 * A row created here and then orphaned — because the membership insert that follows
 * failed — is invisible to every tenant and holds the address. That is not a leak, and it
 * heals: the next invite of the same address finds it here and attaches it.
 */
export async function resolveIdentity(input: {
  email: string;
  name: string;
}): Promise<ResolvedIdentity> {
  const email = normaliseEmail(input.email);

  const existing = await adminDb.user.findUnique({
    where: { email },
    select: { id: true, credential: { select: { userId: true } } },
  });

  if (existing !== null) {
    return {
      userId: existing.id,
      existed: true,
      hasPassword: existing.credential !== null,
    };
  }

  // The id is generated here rather than left to the column default so that a race on the
  // unique index below can be answered without a second round trip.
  const userId = randomUUID();

  try {
    await adminDb.user.create({
      data: { id: userId, email, name: input.name },
      select: { id: true },
    });
  } catch {
    // Two administrators inviting the same address at once. The index decided; read back
    // whoever won rather than reporting a fault to the one who lost.
    const raced = await adminDb.user.findUnique({
      where: { email },
      select: { id: true, credential: { select: { userId: true } } },
    });
    if (raced === null) throw new Error('Could not create the identity');
    return { userId: raced.id, existed: true, hasPassword: raced.credential !== null };
  }

  return { userId, existed: false, hasPassword: false };
}
