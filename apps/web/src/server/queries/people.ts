import type { MembershipRole } from '../../../generated/prisma/enums';
import type { TenantDb } from '../db';
import type { RequestContext } from '../auth';
import { credentialSummary, type CredentialSummary } from '../auth/administration';
import { listSessionsForUser, type SessionRow } from '../auth/sessions';

/**
 * One person's record, for the administration screen.
 *
 * This read model is the one place in `queries/` that reaches past the tenant-pinned
 * client, and the sequence is what makes that safe: the membership is read through `db`
 * first, so row-level security has already decided whether this tenant may know the
 * person exists, and only the `userId` it returned is passed on. A `membershipId` from
 * another tenant comes back null here before anything touches a credential.
 *
 * What comes back from `auth/` is deliberately thin — whether a password exists, when it
 * was last used, which devices are signed in. Never the hash, never a token, and nothing
 * about the person's memberships of other organisations.
 */

export interface PersonDetail {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  phone: string | null;
  role: MembershipRole;
  /** Per-membership permission grants beyond the role. Shown, not edited here. */
  scopes: string[];
  isActive: boolean;
  invitedAt: Date;
  joinedAt: Date | null;
  clientId: string | null;
  clientName: string | null;
  subcontractorId: string | null;
  subcontractorName: string | null;
  isYou: boolean;
  credential: CredentialSummary;
  sessions: SessionRow[];
}

export async function getPersonDetail(
  db: TenantDb,
  ctx: RequestContext,
  membershipId: string,
): Promise<PersonDetail | null> {
  const row = await db.membership.findFirst({
    where: { id: membershipId, orgId: ctx.orgId },
    select: {
      id: true, userId: true, role: true, scopes: true, isActive: true,
      invitedAt: true, joinedAt: true, clientId: true, subcontractorId: true,
      user: { select: { name: true, email: true, phone: true } },
      client: { select: { name: true } },
      subcontractor: { select: { name: true } },
    },
  });

  if (row === null) return null;

  const [credential, sessions] = await Promise.all([
    credentialSummary(row.userId),
    listSessionsForUser(row.userId, ctx.orgId),
  ]);

  return {
    membershipId: row.id,
    userId: row.userId,
    name: row.user.name,
    email: row.user.email,
    phone: row.user.phone,
    role: row.role,
    scopes: row.scopes,
    isActive: row.isActive,
    invitedAt: row.invitedAt,
    joinedAt: row.joinedAt,
    clientId: row.clientId,
    clientName: row.client?.name ?? null,
    subcontractorId: row.subcontractorId,
    subcontractorName: row.subcontractor?.name ?? null,
    isYou: row.userId === ctx.userId,
    credential,
    sessions,
  };
}

export interface RestrictionOption {
  id: string;
  name: string;
}

export interface RestrictionOptions {
  clients: RestrictionOption[];
  subcontractors: RestrictionOption[];
}

/**
 * What a CLIENT or SUBCONTRACTOR membership can be tied to.
 *
 * Archived rows are left out: a membership restricted to a client we no longer work for
 * is access that cannot be exercised, and offering it invites someone to create exactly
 * that. Existing memberships keep theirs — the detail screen shows the name it holds
 * whether or not it is still on this list.
 */
export async function listRestrictionOptions(
  db: TenantDb,
  ctx: RequestContext,
): Promise<RestrictionOptions> {
  const [clients, subcontractors] = await Promise.all([
    db.client.findMany({
      where: { orgId: ctx.orgId, archivedAt: null },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
      take: 500,
    }),
    db.subcontractor.findMany({
      where: { orgId: ctx.orgId, archivedAt: null },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
      take: 500,
    }),
  ]);

  return { clients, subcontractors };
}
