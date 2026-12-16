import { beforeAll, describe, expect, it } from 'vitest';
import { adminDb, withTenant } from '../../src/server/db';
import type { RequestContext } from '../../src/server/auth';
import {
  SUPPORTED_TIMEZONES,
  updateOrganisation,
  updateOwnProfile,
} from '../../src/server/services/settings';
import {
  getOrganisationSettings,
  getOwnProfile,
  listPeople,
} from '../../src/server/queries/settings';

/**
 * Settings.
 *
 * The interesting part is not that a name saves. It is that the organisation's time zone
 * drives every deadline in the tenant, that "your details" cannot reach a colleague even
 * though the row-level policy would permit it, and that none of it crosses a tenant.
 */

const ORG = '11111111-1111-1111-1111-111111111111';
const RIVAL = '22222222-2222-2222-2222-222222222222';

const base = { membershipId: 'm', scopes: [], clientId: null, subcontractorId: null };

let owner: RequestContext;
let engineer: RequestContext;
let rivalOwner: RequestContext;
let colleagueUserId: string;

beforeAll(async () => {
  await adminDb.$executeRawUnsafe('TRUNCATE organisation, "user" RESTART IDENTITY CASCADE');

  await adminDb.organisation.createMany({
    data: [
      {
        id: ORG, slug: 'entirefm', name: 'EntireFM', status: 'ACTIVE', refPrefix: 'EFM',
        timezone: 'Europe/London', vatRate: '20.00',
      },
      {
        id: RIVAL, slug: 'rival-fm', name: 'Rival FM', status: 'ACTIVE', refPrefix: 'RFM',
        timezone: 'Europe/Dublin',
      },
    ],
  });

  const mk = async (
    orgId: string,
    email: string,
    name: string,
    role: RequestContext['role'],
    extra: Record<string, unknown> = {},
  ) => {
    const user = await adminDb.user.create({ data: { email, name } });
    await adminDb.membership.create({
      data: { orgId, userId: user.id, role, joinedAt: new Date('2026-02-01'), ...extra },
    });
    return { ...base, orgId, userId: user.id, role, email } as RequestContext;
  };

  owner = await mk(ORG, 'pete@entirefm.co.uk', 'Pete Currey', 'OWNER');
  engineer = await mk(ORG, 'dave@entirefm.co.uk', 'Dave Mills', 'ENGINEER');
  rivalOwner = await mk(RIVAL, 'boss@rival.example', 'Rival Boss', 'OWNER');
  colleagueUserId = engineer.userId;

  // Someone whose access was revoked, and someone who never accepted.
  const former = await adminDb.user.create({
    data: { email: 'gone@entirefm.co.uk', name: 'Former Person' },
  });
  await adminDb.membership.create({
    data: { orgId: ORG, userId: former.id, role: 'OPERATIONS', isActive: false, joinedAt: new Date('2025-01-01') },
  });
  const invited = await adminDb.user.create({
    data: { email: 'new@entirefm.co.uk', name: 'Not Yet Joined' },
  });
  await adminDb.membership.create({
    data: { orgId: ORG, userId: invited.id, role: 'AUDITOR', joinedAt: null },
  });
});

describe('updateOrganisation', () => {
  it('saves the details that appear on client documents', async () => {
    await withTenant(ORG, (db) =>
      updateOrganisation(db, owner, {
        name: 'EntireFM', legalName: 'Entire Facilities Management Ltd',
        timezone: 'Europe/London', vatNumber: 'GB123456789', vatRate: '20.00',
      }),
    );

    const org = await withTenant(ORG, (db) => getOrganisationSettings(db, owner));
    expect(org?.legalName).toBe('Entire Facilities Management Ltd');
    expect(org?.vatNumber).toBe('GB123456789');
    // Decimal, rendered as a string — never a JS number.
    expect(org?.vatRate).toBe('20');
  });

  it('refuses a time zone it does not support', async () => {
    // Free text here would silently move every SLA deadline in the tenant.
    await expect(
      withTenant(ORG, (db) =>
        updateOrganisation(db, owner, {
          name: 'EntireFM', legalName: null,
          timezone: 'Mars/Olympus_Mons', vatNumber: null, vatRate: '20.00',
        }),
      ),
    ).rejects.toThrow(/time zone is not supported/i);
  });

  it('refuses a VAT rate outside 0–100', async () => {
    for (const vatRate of ['-1', '101']) {
      await expect(
        withTenant(ORG, (db) =>
          updateOrganisation(db, owner, {
            name: 'EntireFM', legalName: null, timezone: 'Europe/London',
            vatNumber: null, vatRate,
          }),
        ),
      ).rejects.toThrow(/VAT rate/i);
    }
  });

  it('keeps the previous values in the audit trail', async () => {
    await withTenant(ORG, (db) =>
      updateOrganisation(db, owner, {
        name: 'EntireFM', legalName: null, timezone: 'UTC', vatNumber: null, vatRate: '20.00',
      }),
    );

    const event = await adminDb.auditEvent.findFirstOrThrow({
      where: { orgId: ORG, action: 'org.settings.updated' },
      orderBy: { occurredAt: 'desc' },
    });
    const changes = event.changes as { before: { timezone: string }; after: { timezone: string } };
    expect(changes.after.timezone).toBe('UTC');
    expect(changes.before.timezone).not.toBe('UTC');

    // Put it back, so later assertions read a London tenant.
    await withTenant(ORG, (db) =>
      updateOrganisation(db, owner, {
        name: 'EntireFM', legalName: null, timezone: 'Europe/London',
        vatNumber: null, vatRate: '20.00',
      }),
    );
  });

  it('cannot reach another tenant', async () => {
    await withTenant(RIVAL, (db) =>
      updateOrganisation(db, rivalOwner, {
        name: 'Rival FM renamed', legalName: null, timezone: 'Europe/Dublin',
        vatNumber: null, vatRate: '23.00',
      }),
    );

    const ours = await withTenant(ORG, (db) => getOrganisationSettings(db, owner));
    expect(ours?.name).toBe('EntireFM');
    expect(ours?.timezone).toBe('Europe/London');
  });

  it('offers Europe/London, which is what a UK contractor needs', async () => {
    expect(SUPPORTED_TIMEZONES).toContain('Europe/London');
  });
});

describe('updateOwnProfile', () => {
  it('saves your own name and phone', async () => {
    await withTenant(ORG, (db) =>
      updateOwnProfile(db, owner, { name: 'Peter Currey', phone: '07700 900123' }),
    );

    const profile = await withTenant(ORG, (db) => getOwnProfile(db, owner));
    expect(profile?.name).toBe('Peter Currey');
    expect(profile?.phone).toBe('07700 900123');
  });

  /**
   * The security property, not a nicety.
   *
   * The row-level policy on `user` permits updating anyone who shares an organisation
   * with you — that is what makes administering people possible at all. "Your details"
   * must not inherit that reach, so the service takes no id and pins to `ctx.userId`.
   */
  it('cannot touch a colleague, though the policy would allow it', async () => {
    const before = await adminDb.user.findUniqueOrThrow({ where: { id: colleagueUserId } });

    await withTenant(ORG, (db) =>
      updateOwnProfile(db, owner, { name: 'Pete Currey', phone: null }),
    );

    const after = await adminDb.user.findUniqueOrThrow({ where: { id: colleagueUserId } });
    expect(after.name).toBe(before.name);
    expect(after.name).toBe('Dave Mills');
  });

  it('clears a phone number rather than keeping a stale one', async () => {
    await withTenant(ORG, (db) =>
      updateOwnProfile(db, owner, { name: 'Pete Currey', phone: '07700 900123' }),
    );
    await withTenant(ORG, (db) =>
      updateOwnProfile(db, owner, { name: 'Pete Currey', phone: null }),
    );

    const profile = await withTenant(ORG, (db) => getOwnProfile(db, owner));
    expect(profile?.phone).toBeNull();
  });

  it('is open to an engineer, because it needs no permission', async () => {
    // Every member has it, over exactly one row — see `requireMember`.
    await withTenant(ORG, (db) =>
      updateOwnProfile(db, engineer, { name: 'Dave Mills', phone: '07700 900999' }),
    );
    const profile = await withTenant(ORG, (db) => getOwnProfile(db, engineer));
    expect(profile?.phone).toBe('07700 900999');
  });

  it('records an audit event with what changed', async () => {
    await withTenant(ORG, (db) =>
      updateOwnProfile(db, owner, { name: 'Pete C', phone: null }),
    );
    const event = await adminDb.auditEvent.findFirstOrThrow({
      where: { orgId: ORG, action: 'user.profile.updated' },
      orderBy: { occurredAt: 'desc' },
    });
    const changes = event.changes as { after: { name: string } };
    expect(changes.after.name).toBe('Pete C');
  });
});

describe('listPeople', () => {
  it('lists everyone with access, and marks you', async () => {
    const people = await withTenant(ORG, (db) => listPeople(db, owner));
    const you = people.find((person) => person.isYou);
    expect(you?.email).toBe('pete@entirefm.co.uk');
    expect(people.filter((person) => person.isYou)).toHaveLength(1);
  });

  it('keeps revoked memberships listed', async () => {
    // Who used to have access is the question an auditor asks.
    const people = await withTenant(ORG, (db) => listPeople(db, owner));
    const former = people.find((person) => person.email === 'gone@entirefm.co.uk');
    expect(former).toBeDefined();
    expect(former?.isActive).toBe(false);
  });

  it('distinguishes invited from joined', async () => {
    const people = await withTenant(ORG, (db) => listPeople(db, owner));
    const invited = people.find((person) => person.email === 'new@entirefm.co.uk');
    expect(invited?.joinedAt).toBeNull();
    expect(invited?.isActive).toBe(true);
  });

  it('shows active people before revoked ones', async () => {
    const people = await withTenant(ORG, (db) => listPeople(db, owner));
    const lastActive = people.map((p) => p.isActive).lastIndexOf(true);
    const firstRevoked = people.map((p) => p.isActive).indexOf(false);
    expect(firstRevoked).toBeGreaterThan(lastActive);
  });

  it('never shows another tenant\'s people', async () => {
    const ours = await withTenant(ORG, (db) => listPeople(db, owner));
    expect(ours.map((person) => person.email)).not.toContain('boss@rival.example');

    const theirs = await withTenant(RIVAL, (db) => listPeople(db, rivalOwner));
    expect(theirs).toHaveLength(1);
    expect(theirs[0]!.email).toBe('boss@rival.example');
  });
});
