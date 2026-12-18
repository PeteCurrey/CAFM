import type { MembershipRole } from '../../../generated/prisma/enums';
import { membershipHas, type Role } from '@cafm/domain/permissions';
import type { TenantDb } from '../db';
import type { RequestContext } from '../auth';
import { recordAudit } from '../audit';
import { generatePassword } from '../auth/password';
import { setPassword } from '../auth/sign-in';
import { resolveIdentity } from '../auth/administration';
import {
  revokeOwnedSession,
  revokeSessionsForUserInOrg,
} from '../auth/sessions';
import { DomainError } from './jobs';

/**
 * Administering the people in a tenant.
 *
 * Two things make this module different from its neighbours. The first is that the rows
 * it changes are not all tenant-owned: a role and a membership are, but a password and a
 * session are platform-level and live behind the owner connection, in
 * `src/server/auth/`. The second follows from it — every function here reads the
 * membership through the tenant-pinned client *first*, and only then hands the `userId`
 * it found to anything in `auth/`. That read is the tenant check: row-level security
 * returns nothing for a membership in another organisation, so a `membershipId` copied
 * out of another tenant's page resolves to "not found" rather than to someone's password.
 *
 * Nothing here is idempotent on a mutation id, because none of it reaches a handset.
 * These are office actions taken by a person looking at a screen, and the guards are
 * about the organisation not locking itself out rather than about a retried POST.
 */

/** A membership this tenant can see, with the identity behind it. */
interface MembershipRecord {
  id: string;
  userId: string;
  role: MembershipRole;
  scopes: string[];
  isActive: boolean;
  name: string;
  email: string;
}

/**
 * The membership, or a refusal.
 *
 * `findFirst` with the tenant's own `orgId` written out, as every query here does: the
 * policy would refuse it anyway, and the belt is what makes the braces visible to a
 * reader. A membership that does not resolve is reported as not found rather than as
 * forbidden, because the two are indistinguishable from outside and the distinction is
 * precisely "does this id exist in another tenant".
 */
async function requireMembership(
  db: TenantDb,
  ctx: RequestContext,
  membershipId: string,
): Promise<MembershipRecord> {
  const row = await db.membership.findFirst({
    where: { id: membershipId, orgId: ctx.orgId },
    select: {
      id: true, userId: true, role: true, scopes: true, isActive: true,
      user: { select: { name: true, email: true } },
    },
  });

  if (row === null) throw new DomainError('No such person here', 'person_not_found');

  return {
    id: row.id,
    userId: row.userId,
    role: row.role,
    scopes: row.scopes,
    isActive: row.isActive,
    name: row.user.name,
    email: row.user.email,
  };
}

/**
 * How many people can still administer this tenant, ignoring one membership.
 *
 * Counted against the permission table rather than against a list of role names, so a
 * membership carrying `user.manage` as a per-membership scope counts — and so adding a
 * ninth role cannot silently make this guard wrong.
 */
async function administratorsBesides(
  db: TenantDb,
  ctx: RequestContext,
  exceptMembershipId: string,
): Promise<number> {
  const rows = await db.membership.findMany({
    where: { orgId: ctx.orgId, isActive: true, id: { not: exceptMembershipId } },
    select: { role: true, scopes: true },
  });

  return rows.filter((row) => membershipHas({ role: row.role as Role, scopes: row.scopes }, 'user.manage'))
    .length;
}

/**
 * Roles that are meaningless without something to be restricted to.
 *
 * `visibilityFilter` gives a CLIENT membership with no client, or a SUBCONTRACTOR with no
 * subcontractor, an impossible id — they see nothing at all. That is the right failure
 * for a half-built row reaching a query, and the wrong thing to let someone create on
 * purpose: it looks like access has been granted and behaves like it has not.
 */
function restrictionFor(input: {
  role: MembershipRole;
  clientId: string | null;
  subcontractorId: string | null;
}): { clientId: string | null; subcontractorId: string | null } {
  if (input.role === 'CLIENT') {
    if (input.clientId === null) {
      throw new DomainError('Choose the client this person belongs to', 'client_required');
    }
    return { clientId: input.clientId, subcontractorId: null };
  }

  if (input.role === 'SUBCONTRACTOR') {
    if (input.subcontractorId === null) {
      throw new DomainError(
        'Choose the subcontractor this person works for',
        'subcontractor_required',
      );
    }
    return { clientId: null, subcontractorId: input.subcontractorId };
  }

  // Any other role sees the tenant, so a restriction left on the row from a previous role
  // would be dead data that the next reader has to decide whether to trust.
  return { clientId: null, subcontractorId: null };
}

/**
 * Check that a restriction names a row in this tenant.
 *
 * The id arrives from a form. Row-level security means a foreign one simply is not there,
 * so this reads rather than validates — but the foreign key would otherwise fail with a
 * constraint error, and "Choose the client" is a better answer than a 500.
 */
async function assertRestrictionExists(
  db: TenantDb,
  ctx: RequestContext,
  restriction: { clientId: string | null; subcontractorId: string | null },
): Promise<void> {
  if (restriction.clientId !== null) {
    const client = await db.client.findFirst({
      where: { id: restriction.clientId, orgId: ctx.orgId },
      select: { id: true },
    });
    if (client === null) throw new DomainError('No such client', 'client_not_found');
  }

  if (restriction.subcontractorId !== null) {
    const subcontractor = await db.subcontractor.findFirst({
      where: { id: restriction.subcontractorId, orgId: ctx.orgId },
      select: { id: true },
    });
    if (subcontractor === null) {
      throw new DomainError('No such subcontractor', 'subcontractor_not_found');
    }
  }
}

export interface InvitePersonInput {
  name: string;
  email: string;
  role: MembershipRole;
  clientId?: string | null;
  subcontractorId?: string | null;
}

export interface InvitedPerson {
  membershipId: string;
  userId: string;
  /**
   * The password to read out, once. Null when the identity already had one — see
   * `resolveIdentity`: one contractor does not get to reset another contractor's
   * engineer's password by inviting them.
   */
  initialPassword: string | null;
  /** True when this attached an identity that already existed on the platform. */
  identityExisted: boolean;
}

/**
 * Give someone access to this organisation.
 *
 * There is no email in this: the password is generated, shown to the administrator once
 * and handed over by whatever means they were going to use anyway — which for a firm
 * whose engineers are on a roof at seven in the morning is a telephone call. An invitation
 * link is a better product and a worse first version, because it needs mail delivery,
 * a token table and an expiry policy before anybody can sign in at all, and it is noted
 * as outstanding in ADR 0007 rather than half-built here.
 */
export async function invitePerson(
  db: TenantDb,
  ctx: RequestContext,
  input: InvitePersonInput,
): Promise<InvitedPerson> {
  const name = input.name.trim();
  if (name.length < 2) {
    throw new DomainError('Give the name a colleague would recognise', 'name_required');
  }

  const email = input.email.trim();
  if (email.length === 0) throw new DomainError('An email address is required', 'email_required');

  const restriction = restrictionFor({
    role: input.role,
    clientId: input.clientId ?? null,
    subcontractorId: input.subcontractorId ?? null,
  });
  await assertRestrictionExists(db, ctx, restriction);

  const identity = await resolveIdentity({ email, name });

  // Inviting is two capabilities in one button: creating a membership is `user.manage`,
  // which the caller has already been gated on, and writing a first password is
  // `user.credentials`. `requireContext` names one permission, so the second is asserted
  // here — in the service, which is the path every caller shares — and only when there is
  // actually a password to write. An identity that already has one needs neither.
  if (!identity.hasPassword && !membershipHas(ctx, 'user.credentials')) {
    throw new DomainError(
      'Setting a first password needs the credentials permission',
      'credentials_denied',
    );
  }

  const already = await db.membership.findFirst({
    where: { orgId: ctx.orgId, userId: identity.userId },
    select: { id: true, isActive: true },
  });

  if (already !== null) {
    throw new DomainError(
      already.isActive
        ? 'That person already has access here'
        : 'That person was here before — restore their access from their record instead',
      already.isActive ? 'already_a_member' : 'membership_withdrawn',
    );
  }

  const now = new Date();
  const membership = await db.membership.create({
    data: {
      orgId: ctx.orgId,
      userId: identity.userId,
      role: input.role,
      clientId: restriction.clientId,
      subcontractorId: restriction.subcontractorId,
      isActive: true,
      invitedAt: now,
      // Not `joinedAt`: they have not signed in yet, and the people table says so. It is
      // written by the first sign-in, not by the invitation.
      joinedAt: null,
    },
    select: { id: true },
  });

  const initialPassword = identity.hasPassword ? null : generatePassword();
  if (initialPassword !== null) {
    await setPassword(identity.userId, initialPassword, 'initial_password', now);
  }

  await recordAudit(db, ctx, {
    action: 'user.invited',
    entityType: 'Membership',
    entityId: membership.id,
    changes: {
      email,
      name,
      role: input.role,
      clientId: restriction.clientId,
      subcontractorId: restriction.subcontractorId,
      // Whether an identity was attached or created is the fact an auditor needs, and the
      // password itself is of course not recorded anywhere.
      identityExisted: identity.existed,
      passwordSet: initialPassword !== null,
    },
  });

  return {
    membershipId: membership.id,
    userId: identity.userId,
    initialPassword,
    identityExisted: identity.existed,
  };
}

export interface ChangeRoleInput {
  membershipId: string;
  role: MembershipRole;
  clientId?: string | null;
  subcontractorId?: string | null;
}

/**
 * Change what someone may do here.
 *
 * Refuses on your own membership. An administrator who demotes themselves loses this
 * screen on the next request and cannot undo it, and the only remedy is a database
 * client — which is the thing this whole slice exists to stop needing.
 */
export async function changeRole(
  db: TenantDb,
  ctx: RequestContext,
  input: ChangeRoleInput,
): Promise<void> {
  const person = await requireMembership(db, ctx, input.membershipId);

  if (person.userId === ctx.userId) {
    throw new DomainError(
      'Another administrator has to change your own role',
      'cannot_change_own_role',
    );
  }

  const restriction = restrictionFor({
    role: input.role,
    clientId: input.clientId ?? null,
    subcontractorId: input.subcontractorId ?? null,
  });
  await assertRestrictionExists(db, ctx, restriction);

  if (
    membershipHas({ role: person.role as Role, scopes: person.scopes }, 'user.manage') &&
    !membershipHas({ role: input.role as Role, scopes: person.scopes }, 'user.manage') &&
    (await administratorsBesides(db, ctx, person.id)) === 0
  ) {
    throw new DomainError(
      'Someone has to be able to administer this organisation',
      'last_administrator',
    );
  }

  await db.membership.update({
    where: { id: person.id },
    data: {
      role: input.role,
      clientId: restriction.clientId,
      subcontractorId: restriction.subcontractorId,
    },
  });

  await recordAudit(db, ctx, {
    action: 'user.role_changed',
    entityType: 'Membership',
    entityId: person.id,
    changes: {
      before: { role: person.role },
      after: {
        role: input.role,
        clientId: restriction.clientId,
        subcontractorId: restriction.subcontractorId,
      },
    },
  });
}

/**
 * Withdraw or restore access to this organisation.
 *
 * Withdrawing cuts the tenant's sessions as well as flipping the flag, and both are
 * needed for different reasons. The flag is what `getMembership` reads, so access ends on
 * the very next request whatever happens here — but the session rows would stay open in
 * the list, and "we withdrew their access on Friday" has to be visible as something that
 * was done, not inferred from a flag somewhere else. Scoped to this tenant: a membership
 * is not an identity, and the same engineer may be mid-shift for another contractor.
 *
 * The row is never deleted. Who *used* to have access is the question an auditor asks,
 * and `audit_event` can only point at a membership that still exists.
 */
export async function setAccess(
  db: TenantDb,
  ctx: RequestContext,
  input: { membershipId: string; isActive: boolean },
): Promise<void> {
  const person = await requireMembership(db, ctx, input.membershipId);

  if (person.userId === ctx.userId) {
    throw new DomainError(
      'You cannot withdraw your own access',
      'cannot_change_own_access',
    );
  }

  if (person.isActive === input.isActive) return;

  if (
    !input.isActive &&
    membershipHas({ role: person.role, scopes: person.scopes }, 'user.manage') &&
    (await administratorsBesides(db, ctx, person.id)) === 0
  ) {
    throw new DomainError(
      'Someone has to be able to administer this organisation',
      'last_administrator',
    );
  }

  await db.membership.update({
    where: { id: person.id },
    data: { isActive: input.isActive },
  });

  const revoked = input.isActive
    ? 0
    : await revokeSessionsForUserInOrg(person.userId, ctx.orgId, 'access_withdrawn');

  await recordAudit(db, ctx, {
    action: input.isActive ? 'user.access_restored' : 'user.access_withdrawn',
    entityType: 'Membership',
    entityId: person.id,
    changes: { role: person.role, sessionsRevoked: revoked },
  });
}

/**
 * Set a new password for someone, and tell the administrator what it is.
 *
 * This is the function the slice exists for: before it, a forgotten password or a lost
 * handset needed a database client. `setPassword` revokes every session the identity
 * holds, in every tenant, and that reach is correct — a password is replaced because the
 * old one might be known, and a credential is platform-wide, so leaving another tenant's
 * sessions open would leave exactly the door the change was meant to shut.
 *
 * Refuses on your own membership, because the sessions it would cut include the one
 * reading this page: you would be signed out mid-form with a password you had no chance
 * to read. `/settings/profile` does it properly, re-asking the old password and minting a
 * replacement session for this browser.
 */
export async function resetPassword(
  db: TenantDb,
  ctx: RequestContext,
  input: { membershipId: string },
): Promise<{ password: string }> {
  const person = await requireMembership(db, ctx, input.membershipId);

  if (person.userId === ctx.userId) {
    throw new DomainError(
      'Change your own password in Your details',
      'cannot_reset_own_password',
    );
  }

  const password = generatePassword();
  await setPassword(person.userId, password, 'reset_by_administrator');

  await recordAudit(db, ctx, {
    action: 'user.password_set',
    entityType: 'Membership',
    entityId: person.id,
    // The password is not here, and must never be. What an auditor needs is that an
    // administrator set one, for whom, and when — the event's own timestamp.
    changes: { email: person.email },
  });

  return { password };
}

/**
 * Sign one device out.
 *
 * The lost-handset case, and the reason `deviceId` and `deviceName` are on the session
 * row at all. Scoped to this person in this tenant inside the update itself, so a session
 * id that arrived from somewhere it should not have cannot match.
 */
export async function signOutDevice(
  db: TenantDb,
  ctx: RequestContext,
  input: { membershipId: string; sessionId: string },
): Promise<void> {
  const person = await requireMembership(db, ctx, input.membershipId);

  const ended = await revokeOwnedSession({
    sessionId: input.sessionId,
    userId: person.userId,
    orgId: ctx.orgId,
    reason: 'revoked_by_administrator',
  });

  if (!ended) {
    throw new DomainError('That device is already signed out', 'session_not_live');
  }

  await recordAudit(db, ctx, {
    action: 'user.session_revoked',
    entityType: 'Membership',
    entityId: person.id,
    changes: { sessionId: input.sessionId },
  });
}

/**
 * Sign every device in this organisation out, keeping the password.
 *
 * Separate from `resetPassword` on purpose. A handset left in a plant room is a session
 * problem, not a credential problem: cutting the sessions is instant and costs the
 * engineer nothing, where a new password costs them a telephone call and a retype in
 * gloves. Only reach for the password when the password itself might be known.
 */
export async function signOutEverywhere(
  db: TenantDb,
  ctx: RequestContext,
  input: { membershipId: string },
): Promise<{ revoked: number }> {
  const person = await requireMembership(db, ctx, input.membershipId);

  const revoked = await revokeSessionsForUserInOrg(
    person.userId,
    ctx.orgId,
    'revoked_by_administrator',
  );

  await recordAudit(db, ctx, {
    action: 'user.sessions_revoked',
    entityType: 'Membership',
    entityId: person.id,
    changes: { sessionsRevoked: revoked },
  });

  return { revoked };
}
