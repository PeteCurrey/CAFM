import type { MembershipRole } from '../../../generated/prisma/enums';
import type { TenantDb } from '../db';
import type { RequestContext } from '../auth';

/** Read models for the settings screens. DTOs, never Prisma rows. */

export interface OrganisationSettings {
  name: string;
  legalName: string | null;
  timezone: string;
  currency: string;
  vatNumber: string | null;
  /** Decimal rendered as a string: never a JS number, per CLAUDE.md. */
  vatRate: string;
  /** Shown but not editable — see the note on the screen. */
  refPrefix: string;
  slug: string;
}

export async function getOrganisationSettings(
  db: TenantDb,
  ctx: RequestContext,
): Promise<OrganisationSettings | null> {
  const org = await db.organisation.findFirst({
    where: { id: ctx.orgId },
    select: {
      name: true, legalName: true, timezone: true, currency: true,
      vatNumber: true, vatRate: true, refPrefix: true, slug: true,
    },
  });
  if (!org) return null;
  return { ...org, vatRate: org.vatRate.toString() };
}

export interface OwnProfile {
  name: string;
  email: string;
  phone: string | null;
  /** The identity provider owns this; the screen says so rather than offering a field. */
  verifiedAt: Date | null;
}

export async function getOwnProfile(
  db: TenantDb,
  ctx: RequestContext,
): Promise<OwnProfile | null> {
  return db.user.findFirst({
    where: { id: ctx.userId },
    select: { name: true, email: true, phone: true, verifiedAt: true },
  });
}

export interface PersonRow {
  membershipId: string;
  name: string;
  email: string;
  role: MembershipRole;
  isActive: boolean;
  joinedAt: Date | null;
  invitedAt: Date;
  /** Set on CLIENT memberships: which client they are restricted to seeing. */
  clientName: string | null;
  /** Set on SUBCONTRACTOR memberships. */
  subcontractorName: string | null;
  isYou: boolean;
}

/**
 * Everyone with access to this organisation.
 *
 * Inactive memberships are included: "who used to have access" is the question an auditor
 * asks, and hiding them would make revocation invisible.
 */
export async function listPeople(db: TenantDb, ctx: RequestContext): Promise<PersonRow[]> {
  const rows = await db.membership.findMany({
    where: { orgId: ctx.orgId },
    select: {
      id: true, role: true, isActive: true, joinedAt: true, invitedAt: true, userId: true,
      user: { select: { name: true, email: true } },
      client: { select: { name: true } },
      subcontractor: { select: { name: true } },
    },
    orderBy: [{ isActive: 'desc' }, { role: 'asc' }, { invitedAt: 'asc' }],
  });

  return rows.map((row) => ({
    membershipId: row.id,
    name: row.user.name,
    email: row.user.email,
    role: row.role,
    isActive: row.isActive,
    joinedAt: row.joinedAt,
    invitedAt: row.invitedAt,
    clientName: row.client?.name ?? null,
    subcontractorName: row.subcontractor?.name ?? null,
    isYou: row.userId === ctx.userId,
  }));
}
