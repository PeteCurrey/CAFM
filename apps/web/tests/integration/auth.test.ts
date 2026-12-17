import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { adminDb, withTenant } from '../../src/server/db';
import {
  hashPassword,
  needsRehash,
  parseParameters,
  verifyPassword,
} from '../../src/server/auth/password';
import {
  hashToken,
  mintSession,
  resolveSession,
  revokeAllForUser,
  revokeSession,
} from '../../src/server/auth/sessions';
import { setPassword, signIn, switchOrganisation } from '../../src/server/auth/sign-in';

/**
 * Authentication, against a real Postgres.
 *
 * The parts worth testing here are the ones that are silent when they go wrong: a lockout
 * that never locks, a revocation that leaves the token working, an answer that tells an
 * attacker which email addresses exist. None of those show up in a browser.
 */

const ENTIREFM = '11111111-1111-1111-1111-111111111111';
const RIVAL = '22222222-2222-2222-2222-222222222222';
const PASSWORD = 'a perfectly ordinary engineer password';

let dave = '';
let both = '';

async function reset() {
  await adminDb.$executeRawUnsafe(`TRUNCATE organisation, "user" RESTART IDENTITY CASCADE`);

  await adminDb.organisation.createMany({
    data: [
      { id: ENTIREFM, slug: 'entirefm', name: 'EntireFM', refPrefix: 'EFM' },
      { id: RIVAL, slug: 'rival-fm', name: 'Rival FM', refPrefix: 'RFM' },
    ],
  });

  const passwordHash = await hashPassword(PASSWORD);

  const one = await adminDb.user.create({
    data: {
      email: 'dave@entirefm.co.uk',
      name: 'Dave Mills',
      credential: { create: { passwordHash } },
      memberships: { create: { orgId: ENTIREFM, role: 'ENGINEER', joinedAt: new Date() } },
    },
  });
  dave = one.id;

  // A contractor who works for two firms. Rare, and exactly where a tenant leak would hide.
  const two = await adminDb.user.create({
    data: {
      email: 'contractor@example.com',
      name: 'Jo Contractor',
      credential: { create: { passwordHash } },
      memberships: {
        create: [
          { orgId: ENTIREFM, role: 'ENGINEER', joinedAt: new Date() },
          { orgId: RIVAL, role: 'ENGINEER', joinedAt: new Date() },
        ],
      },
    },
  });
  both = two.id;
}

beforeAll(reset);

describe('password hashing', () => {
  it('round-trips, and refuses anything else', async () => {
    const stored = await hashPassword(PASSWORD);
    expect(await verifyPassword(stored, PASSWORD)).toBe(true);
    expect(await verifyPassword(stored, `${PASSWORD} `)).toBe(false);
    expect(await verifyPassword(stored, '')).toBe(false);
  });

  it('writes Argon2id at the parameters it claims', async () => {
    const stored = await hashPassword(PASSWORD);
    expect(parseParameters(stored)).toEqual({
      algorithm: 'argon2id',
      memoryCost: 19_456,
      timeCost: 2,
      parallelism: 1,
    });
  });

  it('never writes the password itself', async () => {
    const stored = await hashPassword(PASSWORD);
    expect(stored).not.toContain(PASSWORD);
    // Two hashes of one password differ: the salt is per-hash, so a stolen table cannot
    // be attacked once for everyone who chose the same password.
    expect(stored).not.toBe(await hashPassword(PASSWORD));
  });

  it('reads a corrupt hash as a failed verification, not an exception', async () => {
    expect(await verifyPassword('not a hash at all', PASSWORD)).toBe(false);
    expect(await verifyPassword('', PASSWORD)).toBe(false);
  });

  it('asks for a rehash only when the stored cost is lower', async () => {
    expect(needsRehash(await hashPassword(PASSWORD))).toBe(false);
    expect(needsRehash('$argon2id$v=19$m=4096,t=1,p=1$c2FsdHlzYWx0$aGFzaA')).toBe(true);
    expect(needsRehash('$argon2i$v=19$m=65536,t=4,p=1$c2FsdHlzYWx0$aGFzaA')).toBe(true);
    // Stronger than this build writes: left alone, because rewriting it is a downgrade.
    expect(needsRehash('$argon2id$v=19$m=65536,t=4,p=1$c2FsdHlzYWx0$aGFzaA')).toBe(false);
    expect(needsRehash('nonsense')).toBe(true);
  });
});

describe('signing in', () => {
  beforeEach(reset);

  it('mints a session for the right password', async () => {
    const result = await signIn({ email: 'dave@entirefm.co.uk', password: PASSWORD, kind: 'WEB' });

    expect(result.outcome).toBe('signed-in');
    if (result.outcome !== 'signed-in') return;
    expect(result.userId).toBe(dave);
    expect(result.orgId).toBe(ENTIREFM);
    expect(result.session.token.length).toBeGreaterThan(40);
  });

  it('accepts the address in any case and with stray whitespace', async () => {
    const result = await signIn({
      email: '  DAVE@EntireFM.co.uk ',
      password: PASSWORD,
      kind: 'WEB',
    });
    expect(result.outcome).toBe('signed-in');
  });

  it('stores only a hash of the token', async () => {
    const result = await signIn({ email: 'dave@entirefm.co.uk', password: PASSWORD, kind: 'WEB' });
    if (result.outcome !== 'signed-in') throw new Error('expected a session');

    const row = await adminDb.session.findUniqueOrThrow({
      where: { id: result.session.sessionId },
      select: { tokenHash: true },
    });

    expect(row.tokenHash).not.toBe(result.session.token);
    expect(row.tokenHash).toBe(hashToken(result.session.token));

    // And nothing anywhere in the row contains the token itself.
    const rows = await adminDb.$queryRaw<{ count: bigint }[]>`
      SELECT count(*) FROM "session" WHERE "tokenHash" = ${result.session.token}
    `;
    expect(Number(rows[0]?.count)).toBe(0);
  });

  it('answers a wrong password and an unknown address identically', async () => {
    const wrong = await signIn({
      email: 'dave@entirefm.co.uk',
      password: 'not it',
      kind: 'WEB',
    });
    const absent = await signIn({
      email: 'nobody@entirefm.co.uk',
      password: PASSWORD,
      kind: 'WEB',
    });

    expect(wrong).toEqual({ outcome: 'rejected' });
    expect(absent).toEqual({ outcome: 'rejected' });
  });

  it('refuses an archived user who still knows their password', async () => {
    await adminDb.user.update({ where: { id: dave }, data: { archivedAt: new Date() } });
    const result = await signIn({ email: 'dave@entirefm.co.uk', password: PASSWORD, kind: 'WEB' });
    expect(result).toEqual({ outcome: 'rejected' });
  });

  it('refuses someone whose only membership has been switched off', async () => {
    await adminDb.membership.updateMany({
      where: { userId: dave },
      data: { isActive: false },
    });
    const result = await signIn({ email: 'dave@entirefm.co.uk', password: PASSWORD, kind: 'WEB' });
    expect(result).toEqual({ outcome: 'rejected' });
  });

  it('does not stamp lastSignInAt when the password was right but nothing opened', async () => {
    await adminDb.membership.updateMany({ where: { userId: dave }, data: { isActive: false } });
    await signIn({ email: 'dave@entirefm.co.uk', password: PASSWORD, kind: 'WEB' });

    const credential = await adminDb.credential.findUniqueOrThrow({
      where: { userId: dave },
      select: { lastSignInAt: true, failedAttempts: true },
    });
    expect(credential.lastSignInAt).toBeNull();
    // The password was right, so the wrong-password count still resets.
    expect(credential.failedAttempts).toBe(0);
  });

  it('pins the session to the tenant asked for', async () => {
    const result = await signIn({
      email: 'contractor@example.com',
      password: PASSWORD,
      kind: 'WEB',
      orgId: RIVAL,
    });

    if (result.outcome !== 'signed-in') throw new Error('expected a session');
    expect(result.orgId).toBe(RIVAL);
    expect(result.organisations.map((o) => o.orgId).sort()).toEqual([ENTIREFM, RIVAL].sort());
  });

  it('refuses a tenant the user is not in, with the right password', async () => {
    const result = await signIn({
      email: 'dave@entirefm.co.uk',
      password: PASSWORD,
      kind: 'WEB',
      orgId: RIVAL,
    });
    expect(result).toEqual({ outcome: 'rejected' });
  });

  it('upgrades a hash written at a lower cost, on the way through', async () => {
    // A real Argon2id hash of PASSWORD at parameters below what this build writes, so
    // that it verifies and then asks to be replaced.
    const { hash } = await import('@node-rs/argon2');
    const stored = await hash(PASSWORD, {
      algorithm: 2,
      memoryCost: 4_096,
      timeCost: 1,
      parallelism: 1,
    });
    expect(needsRehash(stored)).toBe(true);

    await adminDb.credential.update({ where: { userId: dave }, data: { passwordHash: stored } });

    const result = await signIn({ email: 'dave@entirefm.co.uk', password: PASSWORD, kind: 'WEB' });
    expect(result.outcome).toBe('signed-in');

    const after = await adminDb.credential.findUniqueOrThrow({
      where: { userId: dave },
      select: { passwordHash: true },
    });
    expect(parseParameters(after.passwordHash)?.memoryCost).toBe(19_456);
    expect(await verifyPassword(after.passwordHash, PASSWORD)).toBe(true);
  });

  it('writes an audit event into the tenant that was entered', async () => {
    const result = await signIn({
      email: 'dave@entirefm.co.uk',
      password: PASSWORD,
      kind: 'DEVICE',
      deviceId: 'handset-1',
      deviceName: 'Dave iPhone',
    });
    if (result.outcome !== 'signed-in') throw new Error('expected a session');

    const events = await withTenant(ENTIREFM, (db) =>
      db.auditEvent.findMany({
        where: { orgId: ENTIREFM, action: 'auth.signed_in' },
        select: { actorUserId: true, actorKind: true, entityId: true },
      }),
    );

    expect(events).toEqual([
      { actorUserId: dave, actorKind: 'MOBILE', entityId: result.session.sessionId },
    ]);
  });
});

describe('lockout', () => {
  beforeEach(reset);

  const guess = (now: Date) =>
    signIn({ email: 'dave@entirefm.co.uk', password: 'not it', kind: 'WEB', now });

  it('counts wrong passwords and starts locking after four', async () => {
    const start = new Date('2026-12-17T09:00:00Z');

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await guess(start);
      const credential = await adminDb.credential.findUniqueOrThrow({
        where: { userId: dave },
        select: { failedAttempts: true, lockedUntil: true },
      });
      expect(credential.failedAttempts).toBe(attempt);
      expect(credential.lockedUntil).toBeNull();
    }

    await guess(start);
    const locked = await adminDb.credential.findUniqueOrThrow({
      where: { userId: dave },
      select: { failedAttempts: true, lockedUntil: true },
    });
    expect(locked.failedAttempts).toBe(5);
    expect(locked.lockedUntil).toEqual(new Date(start.getTime() + 30_000));
  });

  it('doubles the lock, and stops doubling at fifteen minutes', async () => {
    const start = new Date('2026-12-17T09:00:00Z');
    const locks: number[] = [];

    for (let attempt = 0; attempt < 12; attempt += 1) {
      await guess(start);
      const { lockedUntil } = await adminDb.credential.findUniqueOrThrow({
        where: { userId: dave },
        select: { lockedUntil: true },
      });
      if (lockedUntil !== null) locks.push(lockedUntil.getTime() - start.getTime());
    }

    expect(locks.slice(0, 4)).toEqual([30_000, 60_000, 120_000, 240_000]);
    expect(locks.at(-1)).toBe(15 * 60_000);
    expect(Math.max(...locks)).toBe(15 * 60_000);
  });

  it('refuses the right password while locked, without extending the lock', async () => {
    const start = new Date('2026-12-17T09:00:00Z');
    for (let attempt = 0; attempt < 5; attempt += 1) await guess(start);

    const duringLock = new Date(start.getTime() + 10_000);
    const result = await signIn({
      email: 'dave@entirefm.co.uk',
      password: PASSWORD,
      kind: 'WEB',
      now: duringLock,
    });
    expect(result).toEqual({ outcome: 'rejected' });

    const credential = await adminDb.credential.findUniqueOrThrow({
      where: { userId: dave },
      select: { lockedUntil: true, failedAttempts: true },
    });
    expect(credential.lockedUntil).toEqual(new Date(start.getTime() + 30_000));
    expect(credential.failedAttempts).toBe(5);
  });

  it('lets the right password through once the lock has passed', async () => {
    const start = new Date('2026-12-17T09:00:00Z');
    for (let attempt = 0; attempt < 5; attempt += 1) await guess(start);

    const after = new Date(start.getTime() + 31_000);
    const result = await signIn({
      email: 'dave@entirefm.co.uk',
      password: PASSWORD,
      kind: 'WEB',
      now: after,
    });
    expect(result.outcome).toBe('signed-in');

    const credential = await adminDb.credential.findUniqueOrThrow({
      where: { userId: dave },
      select: { lockedUntil: true, failedAttempts: true, lastSignInAt: true },
    });
    expect(credential.lockedUntil).toBeNull();
    expect(credential.failedAttempts).toBe(0);
    expect(credential.lastSignInAt).toEqual(after);
  });
});

describe('resolving a session', () => {
  beforeEach(reset);

  it('returns the user and the tenant the token was minted for', async () => {
    const minted = await mintSession({ userId: dave, orgId: ENTIREFM, kind: 'WEB' });
    const resolved = await resolveSession(minted.token);

    expect(resolved).toMatchObject({
      sessionId: minted.sessionId,
      userId: dave,
      orgId: ENTIREFM,
      email: 'dave@entirefm.co.uk',
      kind: 'WEB',
    });
  });

  it('refuses a token that was never minted', async () => {
    expect(await resolveSession('definitely-not-a-token')).toBeNull();
    expect(await resolveSession('')).toBeNull();
  });

  it('refuses a revoked token immediately', async () => {
    const minted = await mintSession({ userId: dave, orgId: ENTIREFM, kind: 'WEB' });
    expect(await resolveSession(minted.token)).not.toBeNull();

    await revokeSession(minted.token, 'test');
    expect(await resolveSession(minted.token)).toBeNull();
  });

  it('refuses a token past its absolute expiry, and revokes it on the way past', async () => {
    const start = new Date('2026-12-17T09:00:00Z');
    const minted = await mintSession({ userId: dave, orgId: ENTIREFM, kind: 'WEB', now: start });

    const past = new Date(start.getTime() + 8 * 86_400_000);
    expect(await resolveSession(minted.token, past)).toBeNull();

    const row = await adminDb.session.findUniqueOrThrow({
      where: { id: minted.sessionId },
      select: { revokedAt: true, revokedReason: true },
    });
    expect(row.revokedAt).not.toBeNull();
    expect(row.revokedReason).toBe('expired');
  });

  it('refuses a web token left idle for a day, while a handset keeps thirty', async () => {
    const start = new Date('2026-12-17T09:00:00Z');
    const web = await mintSession({ userId: dave, orgId: ENTIREFM, kind: 'WEB', now: start });
    const device = await mintSession({
      userId: dave,
      orgId: ENTIREFM,
      kind: 'DEVICE',
      deviceId: 'handset-1',
      now: start,
    });

    const nextDay = new Date(start.getTime() + 25 * 3_600_000);
    expect(await resolveSession(web.token, nextDay)).toBeNull();
    expect(await resolveSession(device.token, nextDay)).not.toBeNull();

    // Counted from the handset's last use, not from when it signed in: the call above
    // touched `lastSeenAt`, which is what makes a device in daily use never expire.
    const muchLater = new Date(nextDay.getTime() + 31 * 86_400_000);
    expect(await resolveSession(device.token, muchLater)).toBeNull();
  });

  it('refuses a token belonging to a user who has since been archived', async () => {
    const minted = await mintSession({ userId: dave, orgId: ENTIREFM, kind: 'WEB' });
    await adminDb.user.update({ where: { id: dave }, data: { archivedAt: new Date() } });
    expect(await resolveSession(minted.token)).toBeNull();
  });

  it('touches lastSeenAt only once the previous touch has gone stale', async () => {
    const start = new Date('2026-12-17T09:00:00Z');
    const minted = await mintSession({ userId: dave, orgId: ENTIREFM, kind: 'WEB', now: start });

    const soon = new Date(start.getTime() + 60_000);
    await resolveSession(minted.token, soon);
    const unchanged = await adminDb.session.findUniqueOrThrow({
      where: { id: minted.sessionId },
      select: { lastSeenAt: true },
    });
    expect(unchanged.lastSeenAt).toEqual(start);

    const later = new Date(start.getTime() + 6 * 60_000);
    await resolveSession(minted.token, later);
    const moved = await adminDb.session.findUniqueOrThrow({
      where: { id: minted.sessionId },
      select: { lastSeenAt: true },
    });
    expect(moved.lastSeenAt).toEqual(later);
  });

  it('keeps the idle window rolling from the last touch, not from sign-in', async () => {
    const start = new Date('2026-12-17T09:00:00Z');
    const minted = await mintSession({ userId: dave, orgId: ENTIREFM, kind: 'WEB', now: start });

    // Used every twenty hours for three days: never idle, and never past seven days.
    let at = start;
    for (let day = 0; day < 3; day += 1) {
      at = new Date(at.getTime() + 20 * 3_600_000);
      expect(await resolveSession(minted.token, at)).not.toBeNull();
    }
  });
});

describe('revocation', () => {
  beforeEach(reset);

  it('cuts every session a user holds, in every tenant', async () => {
    const here = await mintSession({ userId: both, orgId: ENTIREFM, kind: 'WEB' });
    const there = await mintSession({ userId: both, orgId: RIVAL, kind: 'DEVICE', deviceId: 'h1' });
    const other = await mintSession({ userId: dave, orgId: ENTIREFM, kind: 'WEB' });

    expect(await revokeAllForUser(both, 'test')).toBe(2);

    expect(await resolveSession(here.token)).toBeNull();
    expect(await resolveSession(there.token)).toBeNull();
    // Somebody else's session is untouched.
    expect(await resolveSession(other.token)).not.toBeNull();
  });

  it('ends every session when the password is changed', async () => {
    const one = await mintSession({ userId: dave, orgId: ENTIREFM, kind: 'WEB' });
    const two = await mintSession({ userId: dave, orgId: ENTIREFM, kind: 'DEVICE', deviceId: 'h1' });

    await setPassword(dave, 'a brand new password entirely', 'password_changed');

    expect(await resolveSession(one.token)).toBeNull();
    expect(await resolveSession(two.token)).toBeNull();

    expect(
      (await signIn({ email: 'dave@entirefm.co.uk', password: PASSWORD, kind: 'WEB' })).outcome,
    ).toBe('rejected');
    expect(
      (
        await signIn({
          email: 'dave@entirefm.co.uk',
          password: 'a brand new password entirely',
          kind: 'WEB',
        })
      ).outcome,
    ).toBe('signed-in');
  });

  it('revokes the old token when a tenant switch mints a new one', async () => {
    const before = await mintSession({ userId: both, orgId: ENTIREFM, kind: 'WEB' });
    const after = await switchOrganisation(before.token, both, 'WEB', RIVAL);

    expect(after).not.toBeNull();
    expect(await resolveSession(before.token)).toBeNull();
    expect(await resolveSession(after!.token)).toMatchObject({ orgId: RIVAL, userId: both });
  });

  it('refuses a switch into a tenant the user is not a member of', async () => {
    const minted = await mintSession({ userId: dave, orgId: ENTIREFM, kind: 'WEB' });
    expect(await switchOrganisation(minted.token, dave, 'WEB', RIVAL)).toBeNull();
    // And the session they had is still good: a refused switch is not a sign-out.
    expect(await resolveSession(minted.token)).not.toBeNull();
  });
});

describe('what the runtime role can reach', () => {
  beforeEach(reset);

  /**
   * The tables holding password hashes and live tokens are granted to nobody.
   *
   * Every other table relies on a row-level-security policy, which answers a forgotten
   * `where orgId` with an empty result. These two cannot have a policy — reading a session
   * is what establishes the tenant — so they are protected by privilege instead, and a
   * request path that reaches for them fails rather than returning something.
   */
  it('cannot read a password hash at all', async () => {
    await expect(
      withTenant(ENTIREFM, (db) => db.$queryRawUnsafe(`SELECT * FROM "credential"`)),
    ).rejects.toThrow(/permission denied/i);
  });

  it('cannot read a session token at all', async () => {
    await expect(
      withTenant(ENTIREFM, (db) => db.$queryRawUnsafe(`SELECT * FROM "session"`)),
    ).rejects.toThrow(/permission denied/i);
  });

  it('cannot write one either', async () => {
    await expect(
      withTenant(ENTIREFM, (db) =>
        db.$executeRawUnsafe(`UPDATE "credential" SET "failedAttempts" = 0`),
      ),
    ).rejects.toThrow(/permission denied/i);
  });
});
