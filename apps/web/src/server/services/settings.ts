import type { TenantDb } from '../db';
import type { RequestContext } from '../auth';
import { recordAudit } from '../audit';
import { DomainError } from './jobs';

/**
 * Organisation and personal settings.
 *
 * Only fields that genuinely drive behaviour are editable. Anything that would quietly
 * rewrite history — the reference prefix most of all — is deliberately not, and the
 * reasons are recorded beside each one rather than left for someone to rediscover.
 */

export interface OrganisationSettingsInput {
  name: string;
  legalName: string | null;
  timezone: string;
  vatNumber: string | null;
  vatRate: string;
}

/**
 * IANA zones we support.
 *
 * Restricted rather than free text because this drives every SLA deadline and PPM due
 * date in the tenant: a typo here silently moves every date in the system. A UK FM
 * contractor needs London; the rest are here for the first customer who is not.
 */
export const SUPPORTED_TIMEZONES: readonly string[] = [
  'Europe/London',
  'Europe/Dublin',
  'Europe/Paris',
  'Europe/Madrid',
  'Europe/Berlin',
  'UTC',
];

export async function updateOrganisation(
  db: TenantDb,
  ctx: RequestContext,
  input: OrganisationSettingsInput,
): Promise<void> {
  if (!SUPPORTED_TIMEZONES.includes(input.timezone)) {
    throw new DomainError('That time zone is not supported', 'timezone_unsupported');
  }

  const rate = Number(input.vatRate);
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
    throw new DomainError('VAT rate must be between 0 and 100', 'vat_rate_invalid');
  }

  const before = await db.organisation.findFirst({
    where: { id: ctx.orgId },
    select: { name: true, legalName: true, timezone: true, vatNumber: true, vatRate: true },
  });
  if (!before) throw new DomainError('Organisation not found', 'org_not_found');

  await db.organisation.update({
    where: { id: ctx.orgId },
    data: {
      name: input.name,
      legalName: input.legalName,
      timezone: input.timezone,
      vatNumber: input.vatNumber,
      vatRate: input.vatRate,
    },
  });

  // Changing the time zone moves every deadline the tenant reads. That is the intended
  // effect, but it is the kind of change an auditor asks about, so the old value is kept.
  await recordAudit(db, ctx, {
    action: 'org.settings.updated',
    entityType: 'Organisation',
    entityId: ctx.orgId,
    changes: {
      before: {
        name: before.name,
        legalName: before.legalName,
        timezone: before.timezone,
        vatNumber: before.vatNumber,
        vatRate: before.vatRate.toString(),
      },
      after: {
        name: input.name,
        legalName: input.legalName,
        timezone: input.timezone,
        vatNumber: input.vatNumber,
        vatRate: input.vatRate,
      },
    },
  });
}

export interface ProfileInput {
  name: string;
  phone: string | null;
}

/**
 * Update the caller's own details.
 *
 * Pinned to `ctx.userId` on purpose. The row-level policy on `user` permits updating
 * anyone who shares an organisation with you, which is what makes inviting and
 * administering people possible — but "your details" is not that, and a page that edits
 * a colleague by passing a different id would be a bug with no error message.
 */
export async function updateOwnProfile(
  db: TenantDb,
  ctx: RequestContext,
  input: ProfileInput,
): Promise<void> {
  const before = await db.user.findFirst({
    where: { id: ctx.userId },
    select: { name: true, phone: true },
  });
  if (!before) throw new DomainError('User not found', 'user_not_found');

  await db.user.update({
    where: { id: ctx.userId },
    data: { name: input.name, phone: input.phone },
  });

  await recordAudit(db, ctx, {
    action: 'user.profile.updated',
    entityType: 'User',
    entityId: ctx.userId,
    changes: {
      before: { name: before.name, phone: before.phone },
      after: { name: input.name, phone: input.phone },
    },
  });
}
