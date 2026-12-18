import { beforeEach, describe, expect, it } from 'vitest';
import { adminDb, withTenant, type TenantDb } from '../../src/server/db';
import type { RequestContext } from '../../src/server/auth';
import { DomainError } from '../../src/server/services/jobs';
import {
  changeRole,
  invitePerson,
  resetPassword,
  setAccess,
  signOutDevice,
  signOutEverywhere,
} from '../../src/server/services/people';
import { getPersonDetail } from '../../src/server/queries/people';
import { changeOwnPassword, setPassword, signIn } from '../../src/server/auth/sign-in';
import { mintSession, resolveSession } from '../../src/server/auth/sessions';

/**
 * Administering people.
 *
 * The question behind every test here is "whose" — whose tenant, whose identity, whose
 * sessions. An FM engineer genuinely works for two contractors at once, so the line
 * between a *membership* (one organisation's business) and an *identity* (the platform's)
 * has to hold in both directions: withdrawing access here must not end a shift there, and
 * a password, which is shared, must take every session with it when it changes.
 *
 * The second theme is the organisation locking itself out. These are the only operations
 * in the system that can leave a tenant with nobody able to administer it, and the only
 * remedy would be the database client this screen exists to replace.
 */

const ORG = '11111111-1111-1111-1111-111111111111';
const OTHER_ORG = '22222222-2222-2222-2222-222222222222';

const PETE_PASSWORD = 'owner-password-that-is-long-enough';
const DAVE_PASSWORD = 'engineer-password-that-is-long';

let ctx: RequestContext;
let fixture: {
  peteMembership: string;
  adaMembership: string;
  daveMembership: string;
  daveUserId: string;
  daveOtherMembership: string;
  rivalCtx: RequestContext;
  clientId: string;
  otherClientId: string;
  subcontractorId: string;
};

async function seed() {
  await adminDb.$executeRawUnsafe('TRUNCATE organisation, "user" RESTART IDENTITY CASCADE');

  await adminDb.organisation.createMany({
    data: [
      { id: ORG, slug: 'entirefm', name: 'EntireFM', status: 'ACTIVE', refPrefix: 'EFM' },
      { id: OTHER_ORG, slug: 'rival-fm', name: 'Rival FM', status: 'ACTIVE', refPrefix: 'RFM' },
    ],
  });

  const pete = await adminDb.user.create({
    data: { email: 'pete@entirefm.co.uk', name: 'Pete Currey' },
  });
  const ada = await adminDb.user.create({
    data: { email: 'ada@entirefm.co.uk', name: 'Ada Nwosu' },
  });
  // The shared engineer: one identity, a membership of each contractor. Most of what
  // follows is about keeping those two memberships from reaching into each other.
  const dave = await adminDb.user.create({
    data: { email: 'dave@entirefm.co.uk', name: 'Dave Mills' },
  });

  // Somebody has to be able to administer the second tenant, for the tests about an
  // engineer who works for both.
  const rival = await adminDb.user.create({
    data: { email: 'owner@rival-fm.example', name: 'Rhona Vale' },
  });

  const joinedAt = new Date('2026-01-05T09:00:00Z');
  const peteMembership = await adminDb.membership.create({
    data: { orgId: ORG, userId: pete.id, role: 'OWNER', joinedAt },
    select: { id: true },
  });
  const adaMembership = await adminDb.membership.create({
    data: { orgId: ORG, userId: ada.id, role: 'ADMIN', joinedAt },
    select: { id: true },
  });
  const daveMembership = await adminDb.membership.create({
    data: { orgId: ORG, userId: dave.id, role: 'ENGINEER', joinedAt },
    select: { id: true },
  });
  const daveOtherMembership = await adminDb.membership.create({
    data: { orgId: OTHER_ORG, userId: dave.id, role: 'ENGINEER', joinedAt },
    select: { id: true },
  });
  const rivalMembership = await adminDb.membership.create({
    data: { orgId: OTHER_ORG, userId: rival.id, role: 'OWNER', joinedAt },
    select: { id: true },
  });

  await setPassword(pete.id, PETE_PASSWORD, 'seed');
  await setPassword(dave.id, DAVE_PASSWORD, 'seed');

  const client = await adminDb.client.create({ data: { orgId: ORG, name: 'Northgate Retail' } });
  const otherClient = await adminDb.client.create({
    data: { orgId: OTHER_ORG, name: 'Not Our Client' },
  });
  const subcontractor = await adminDb.subcontractor.create({
    data: { orgId: ORG, name: 'Brightwell Lifts' },
  });

  ctx = {
    membershipId: peteMembership.id, userId: pete.id, orgId: ORG, role: 'OWNER',
    scopes: [], clientId: null, subcontractorId: null, email: pete.email,
  };

  fixture = {
    peteMembership: peteMembership.id,
    adaMembership: adaMembership.id,
    daveMembership: daveMembership.id,
    daveUserId: dave.id,
    daveOtherMembership: daveOtherMembership.id,
    rivalCtx: {
      membershipId: rivalMembership.id, userId: rival.id, orgId: OTHER_ORG, role: 'OWNER',
      scopes: [], clientId: null, subcontractorId: null, email: rival.email,
    },
    clientId: client.id,
    otherClientId: otherClient.id,
    subcontractorId: subcontractor.id,
  };
}

const run = <T>(fn: (db: TenantDb) => Promise<T>, orgId = ORG) => withTenant(orgId, fn);

/** A live session for `userId` in `orgId`, as a sign-in would leave behind. */
async function aSession(userId: string, orgId: string, deviceName: string) {
  return mintSession({ userId, orgId, kind: 'DEVICE', deviceId: deviceName, deviceName });
}

beforeEach(seed);

describe('inviting someone', () => {
  it('creates the identity, the membership and a password that signs in', async () => {
    const invited = await run((db) =>
      invitePerson(db, ctx, {
        name: 'Sam Reilly',
        email: 'Sam.Reilly@EntireFM.co.uk',
        role: 'ENGINEER',
      }),
    );

    expect(invited.identityExisted).toBe(false);
    expect(invited.initialPassword).not.toBeNull();

    const membership = await adminDb.membership.findUniqueOrThrow({
      where: { id: invited.membershipId },
      select: { orgId: true, role: true, isActive: true, joinedAt: true, user: { select: { email: true } } },
    });
    expect(membership.orgId).toBe(ORG);
    expect(membership.role).toBe('ENGINEER');
    expect(membership.isActive).toBe(true);
    // Invited, not joined: the people table says "Invited, not yet joined" until they
    // actually arrive, and nothing here may pretend otherwise.
    expect(membership.joinedAt).toBeNull();
    // Stored lowercased, because that is the spelling a sign-in will arrive with.
    expect(membership.user.email).toBe('sam.reilly@entirefm.co.uk');

    const result = await signIn({
      email: 'sam.reilly@entirefm.co.uk',
      password: invited.initialPassword as string,
      kind: 'WEB',
    });
    expect(result.outcome).toBe('signed-in');
  });

  it('attaches an identity that already exists, and leaves its password alone', async () => {
    // Rival FM adds the engineer EntireFM already employs. The same person, one identity.
    const otherCtx = fixture.rivalCtx;
    await adminDb.membership.delete({ where: { id: fixture.daveOtherMembership } });

    const invited = await run(
      (db) =>
        invitePerson(db, otherCtx, {
          name: 'David Mills',
          email: 'dave@entirefm.co.uk',
          role: 'SUBCONTRACTOR',
          subcontractorId: null,
        }).catch((error: unknown) => error),
      OTHER_ORG,
    );
    // SUBCONTRACTOR without a firm is refused before anything is written.
    expect(invited).toBeInstanceOf(DomainError);

    const second = await run(
      (db) =>
        invitePerson(db, otherCtx, {
          name: 'David Mills',
          email: 'dave@entirefm.co.uk',
          role: 'ENGINEER',
        }),
      OTHER_ORG,
    );

    expect(second.identityExisted).toBe(true);
    // No new password: one contractor does not get to reset another contractor's
    // engineer's credential by adding them.
    expect(second.initialPassword).toBeNull();

    const stillWorks = await signIn({
      email: 'dave@entirefm.co.uk', password: DAVE_PASSWORD, kind: 'WEB', orgId: ORG,
    });
    expect(stillWorks.outcome).toBe('signed-in');

    // And the name they already had is not overwritten by what the second tenant typed.
    const user = await adminDb.user.findUniqueOrThrow({ where: { id: fixture.daveUserId } });
    expect(user.name).toBe('Dave Mills');
  });

  it('refuses a second membership in the same organisation', async () => {
    await expect(
      run((db) =>
        invitePerson(db, ctx, {
          name: 'Dave Mills', email: 'dave@entirefm.co.uk', role: 'ENGINEER',
        }),
      ),
    ).rejects.toThrow(/already has access/);
  });

  it('points at the existing record when their access was withdrawn', async () => {
    await run((db) => setAccess(db, ctx, { membershipId: fixture.daveMembership, isActive: false }));

    await expect(
      run((db) =>
        invitePerson(db, ctx, {
          name: 'Dave Mills', email: 'dave@entirefm.co.uk', role: 'ENGINEER',
        }),
      ),
    ).rejects.toThrow(/restore their access/);
  });

  it('will not create a client membership that can see nothing', async () => {
    await expect(
      run((db) =>
        invitePerson(db, ctx, {
          name: 'Priya Shah', email: 'priya@northgate.example', role: 'CLIENT',
        }),
      ),
    ).rejects.toThrow(/Choose the client/);
  });

  it('will not tie a membership to another tenant\'s client', async () => {
    await expect(
      run((db) =>
        invitePerson(db, ctx, {
          name: 'Priya Shah',
          email: 'priya@northgate.example',
          role: 'CLIENT',
          clientId: fixture.otherClientId,
        }),
      ),
    ).rejects.toThrow(/No such client/);
  });

  it('needs the credentials permission to write a first password', async () => {
    // A membership that can administer people but was not trusted with their passwords.
    const managerCtx: RequestContext = {
      ...ctx, role: 'OPERATIONS', scopes: ['user.manage'],
    };

    await expect(
      run((db) =>
        invitePerson(db, managerCtx, {
          name: 'Sam Reilly', email: 'sam@entirefm.co.uk', role: 'ENGINEER',
        }),
      ),
    ).rejects.toThrow(/credentials permission/);

    // And the identity it had to create on the way is not left holding a membership.
    const membership = await adminDb.membership.findFirst({
      where: { user: { email: 'sam@entirefm.co.uk' } },
    });
    expect(membership).toBeNull();
  });
});

describe('changing a role', () => {
  it('clears a restriction the new role has no use for', async () => {
    const invited = await run((db) =>
      invitePerson(db, ctx, {
        name: 'Priya Shah',
        email: 'priya@northgate.example',
        role: 'CLIENT',
        clientId: fixture.clientId,
      }),
    );

    // The restriction is sent again, as a stale hidden field or a tampered post would
    // send it. A role that sees the whole tenant must not keep one.
    await run((db) =>
      changeRole(db, ctx, {
        membershipId: invited.membershipId,
        role: 'OPERATIONS',
        clientId: fixture.clientId,
      }),
    );

    const membership = await adminDb.membership.findUniqueOrThrow({
      where: { id: invited.membershipId },
    });
    expect(membership.role).toBe('OPERATIONS');
    // Left behind, this would be dead data that the next reader has to decide about.
    expect(membership.clientId).toBeNull();
  });

  it('refuses to change your own role', async () => {
    await expect(
      run((db) => changeRole(db, ctx, { membershipId: fixture.peteMembership, role: 'ENGINEER' })),
    ).rejects.toThrow(/Another administrator/);
  });

  it('refuses to demote the last administrator', async () => {
    // Ada demotes Pete — allowed, there are two of them.
    const adaCtx: RequestContext = {
      ...ctx, membershipId: fixture.adaMembership, role: 'ADMIN',
      userId: (await adminDb.membership.findUniqueOrThrow({
        where: { id: fixture.adaMembership }, select: { userId: true },
      })).userId,
    };

    await run((db) =>
      changeRole(db, adaCtx, { membershipId: fixture.peteMembership, role: 'OPERATIONS' }),
    );

    // Now Ada is the only one left, and Pete — now operations — tries to demote her.
    await expect(
      run((db) => changeRole(db, ctx, { membershipId: fixture.adaMembership, role: 'ENGINEER' })),
    ).rejects.toThrow(/administer this organisation/);
  });

  it('counts a per-membership grant as administration', async () => {
    // Ada becomes operations, but keeps `user.manage` as a scope. Demoting Pete must then
    // be allowed, because the guard reads the permission table rather than role names.
    await adminDb.membership.update({
      where: { id: fixture.adaMembership },
      data: { role: 'OPERATIONS', scopes: ['user.manage'] },
    });

    const adaUserId = (await adminDb.membership.findUniqueOrThrow({
      where: { id: fixture.adaMembership }, select: { userId: true },
    })).userId;
    const adaCtx: RequestContext = {
      ...ctx, membershipId: fixture.adaMembership, userId: adaUserId,
      role: 'OPERATIONS', scopes: ['user.manage'],
    };

    await run((db) =>
      changeRole(db, adaCtx, { membershipId: fixture.peteMembership, role: 'FINANCE' }),
    );
    const pete = await adminDb.membership.findUniqueOrThrow({
      where: { id: fixture.peteMembership },
    });
    expect(pete.role).toBe('FINANCE');
  });
});

describe('withdrawing and restoring access', () => {
  it('ends this tenant\'s sessions and leaves the other tenant\'s alone', async () => {
    const here = await aSession(fixture.daveUserId, ORG, 'Dave iPhone');
    const elsewhere = await aSession(fixture.daveUserId, OTHER_ORG, 'Dave iPhone');

    await run((db) => setAccess(db, ctx, { membershipId: fixture.daveMembership, isActive: false }));

    expect(await resolveSession(here.token)).toBeNull();
    // The same handset, the same person, another contractor's shift. Untouched.
    expect(await resolveSession(elsewhere.token)).not.toBeNull();

    const membership = await adminDb.membership.findUniqueOrThrow({
      where: { id: fixture.daveMembership },
    });
    expect(membership.isActive).toBe(false);
  });

  it('records what was done, and how much it cut off', async () => {
    await aSession(fixture.daveUserId, ORG, 'Dave iPhone');
    await aSession(fixture.daveUserId, ORG, 'Dave iPad');

    await run((db) => setAccess(db, ctx, { membershipId: fixture.daveMembership, isActive: false }));
    await run((db) => setAccess(db, ctx, { membershipId: fixture.daveMembership, isActive: true }));

    const events = await adminDb.auditEvent.findMany({
      where: { orgId: ORG, entityId: fixture.daveMembership },
      orderBy: { occurredAt: 'asc' },
    });
    expect(events.map((event) => event.action)).toEqual([
      'user.access_withdrawn',
      'user.access_restored',
    ]);
    expect(events[0]?.changes).toMatchObject({ sessionsRevoked: 2 });
  });

  it('does nothing twice', async () => {
    await run((db) => setAccess(db, ctx, { membershipId: fixture.daveMembership, isActive: true }));
    const events = await adminDb.auditEvent.findMany({
      where: { orgId: ORG, entityId: fixture.daveMembership },
    });
    expect(events).toHaveLength(0);
  });

  it('refuses to withdraw your own access, or the last administrator\'s', async () => {
    await expect(
      run((db) => setAccess(db, ctx, { membershipId: fixture.peteMembership, isActive: false })),
    ).rejects.toThrow(/your own access/);

    await run((db) => setAccess(db, ctx, { membershipId: fixture.adaMembership, isActive: false }));

    const adaUserId = (await adminDb.membership.findUniqueOrThrow({
      where: { id: fixture.adaMembership }, select: { userId: true },
    })).userId;
    const adaCtx: RequestContext = {
      ...ctx, membershipId: fixture.adaMembership, userId: adaUserId, role: 'ADMIN',
    };

    // Ada is already out, so Pete is the only administrator — and only someone else can
    // withdraw him, which is exactly the case the guard has to catch.
    await expect(
      run((db) => setAccess(db, adaCtx, { membershipId: fixture.peteMembership, isActive: false })),
    ).rejects.toThrow(/administer this organisation/);
  });

  it('refuses a membership belonging to another tenant', async () => {
    await expect(
      run((db) =>
        setAccess(db, ctx, { membershipId: fixture.daveOtherMembership, isActive: false }),
      ),
    ).rejects.toThrow(/No such person here/);

    const membership = await adminDb.membership.findUniqueOrThrow({
      where: { id: fixture.daveOtherMembership },
    });
    expect(membership.isActive).toBe(true);
  });
});

describe('setting a password for someone', () => {
  it('replaces the password and cuts every session, in every tenant', async () => {
    const here = await aSession(fixture.daveUserId, ORG, 'Dave iPhone');
    const elsewhere = await aSession(fixture.daveUserId, OTHER_ORG, 'Dave iPhone');

    const { password } = await run((db) =>
      resetPassword(db, ctx, { membershipId: fixture.daveMembership }),
    );

    // A credential is platform-wide, so a replaced one takes the other tenant with it.
    // That reach is the opposite of `setAccess` and deliberately so: the old password may
    // be known, and leaving a session it opened alive is the door the change was shutting.
    expect(await resolveSession(here.token)).toBeNull();
    expect(await resolveSession(elsewhere.token)).toBeNull();

    const old = await signIn({ email: 'dave@entirefm.co.uk', password: DAVE_PASSWORD, kind: 'WEB' });
    expect(old.outcome).toBe('rejected');

    const fresh = await signIn({ email: 'dave@entirefm.co.uk', password, kind: 'WEB' });
    expect(fresh.outcome).toBe('signed-in');
  });

  it('never writes the password into the audit trail', async () => {
    const { password } = await run((db) =>
      resetPassword(db, ctx, { membershipId: fixture.daveMembership }),
    );

    const events = await adminDb.auditEvent.findMany({ where: { orgId: ORG } });
    expect(events.map((event) => event.action)).toContain('user.password_set');
    expect(JSON.stringify(events)).not.toContain(password);
  });

  it('refuses to reset your own', async () => {
    await expect(
      run((db) => resetPassword(db, ctx, { membershipId: fixture.peteMembership })),
    ).rejects.toThrow(/Your details/);
  });

  it('refuses a membership belonging to another tenant', async () => {
    await expect(
      run((db) => resetPassword(db, ctx, { membershipId: fixture.daveOtherMembership })),
    ).rejects.toThrow(/No such person here/);

    const stillWorks = await signIn({
      email: 'dave@entirefm.co.uk', password: DAVE_PASSWORD, kind: 'WEB',
    });
    expect(stillWorks.outcome).toBe('signed-in');
  });
});

describe('signing devices out', () => {
  it('signs one device out and leaves the rest', async () => {
    const phone = await aSession(fixture.daveUserId, ORG, 'Dave iPhone');
    const tablet = await aSession(fixture.daveUserId, ORG, 'Dave iPad');

    await run((db) =>
      signOutDevice(db, ctx, {
        membershipId: fixture.daveMembership,
        sessionId: phone.sessionId,
      }),
    );

    expect(await resolveSession(phone.token)).toBeNull();
    expect(await resolveSession(tablet.token)).not.toBeNull();

    // And the password is untouched: a handset on a roof is a session problem.
    const stillWorks = await signIn({
      email: 'dave@entirefm.co.uk', password: DAVE_PASSWORD, kind: 'WEB',
    });
    expect(stillWorks.outcome).toBe('signed-in');
  });

  it('will not sign out a session that belongs to someone else', async () => {
    const petes = await aSession(ctx.userId, ORG, 'Pete MacBook');

    await expect(
      run((db) =>
        signOutDevice(db, ctx, {
          membershipId: fixture.daveMembership,
          sessionId: petes.sessionId,
        }),
      ),
    ).rejects.toThrow(/already signed out/);

    expect(await resolveSession(petes.token)).not.toBeNull();
  });

  it('will not reach a session the person holds in another tenant', async () => {
    const elsewhere = await aSession(fixture.daveUserId, OTHER_ORG, 'Dave iPhone');

    await expect(
      run((db) =>
        signOutDevice(db, ctx, {
          membershipId: fixture.daveMembership,
          sessionId: elsewhere.sessionId,
        }),
      ),
    ).rejects.toThrow(/already signed out/);

    expect(await resolveSession(elsewhere.token)).not.toBeNull();
  });

  it('signs out every device in this organisation and no others', async () => {
    const phone = await aSession(fixture.daveUserId, ORG, 'Dave iPhone');
    const tablet = await aSession(fixture.daveUserId, ORG, 'Dave iPad');
    const elsewhere = await aSession(fixture.daveUserId, OTHER_ORG, 'Dave iPhone');

    const { revoked } = await run((db) =>
      signOutEverywhere(db, ctx, { membershipId: fixture.daveMembership }),
    );
    expect(revoked).toBe(2);

    expect(await resolveSession(phone.token)).toBeNull();
    expect(await resolveSession(tablet.token)).toBeNull();
    expect(await resolveSession(elsewhere.token)).not.toBeNull();
  });
});

describe('changing your own password', () => {
  it('replaces it, keeps this browser, and signs every other device out', async () => {
    const other = await aSession(ctx.userId, ORG, 'Pete iPhone');

    const result = await changeOwnPassword({
      userId: ctx.userId,
      orgId: ORG,
      kind: 'WEB',
      current: PETE_PASSWORD,
      next: 'a-new-password-long-enough',
    });

    expect(result.outcome).toBe('changed');
    if (result.outcome !== 'changed') throw new Error('unreachable');

    // The replacement session is what the browser gets in exchange for the one the
    // password change took away.
    expect(await resolveSession(result.session.token)).not.toBeNull();
    expect(await resolveSession(other.token)).toBeNull();

    const fresh = await signIn({
      email: 'pete@entirefm.co.uk', password: 'a-new-password-long-enough', kind: 'WEB',
    });
    expect(fresh.outcome).toBe('signed-in');
  });

  it('refuses the wrong current password, and counts it towards the lock', async () => {
    const result = await changeOwnPassword({
      userId: ctx.userId, orgId: ORG, kind: 'WEB',
      current: 'not-my-password', next: 'a-new-password-long-enough',
    });
    expect(result.outcome).toBe('rejected');

    // Without this, an unlocked desk is an oracle for guessing a password that the
    // sign-in lock would otherwise have made expensive.
    const credential = await adminDb.credential.findUniqueOrThrow({
      where: { userId: ctx.userId },
    });
    expect(credential.failedAttempts).toBe(1);

    const unchanged = await signIn({
      email: 'pete@entirefm.co.uk', password: PETE_PASSWORD, kind: 'WEB',
    });
    expect(unchanged.outcome).toBe('signed-in');
  });
});

describe('the person read model', () => {
  it('shows the devices and credential state this tenant may know about', async () => {
    await aSession(fixture.daveUserId, ORG, 'Dave iPhone');
    await aSession(fixture.daveUserId, OTHER_ORG, 'Dave iPad');

    const person = await run((db) => getPersonDetail(db, ctx, fixture.daveMembership));
    expect(person).not.toBeNull();
    expect(person?.name).toBe('Dave Mills');
    expect(person?.credential.hasPassword).toBe(true);
    // One device, not two: the handset they use for the other contractor is none of this
    // organisation's business.
    expect(person?.sessions.map((row) => row.deviceName)).toEqual(['Dave iPhone']);
  });

  it('does not admit that another tenant\'s membership exists', async () => {
    const person = await run((db) => getPersonDetail(db, ctx, fixture.daveOtherMembership));
    expect(person).toBeNull();
  });

  it('reports no password before one is set', async () => {
    const invited = await run((db) =>
      invitePerson(db, ctx, {
        name: 'Sam Reilly', email: 'sam@entirefm.co.uk', role: 'ENGINEER',
      }),
    );
    await adminDb.credential.delete({ where: { userId: invited.userId } });

    const person = await run((db) => getPersonDetail(db, ctx, invited.membershipId));
    expect(person?.credential.hasPassword).toBe(false);
    expect(person?.credential.lastSignInAt).toBeNull();
  });
});
