import { hash, verify, type Algorithm } from '@node-rs/argon2';

/**
 * Password hashing.
 *
 * Argon2id at OWASP's recommended floor. The parameters are encoded into the hash string,
 * so raising the cost needs no migration: `needsRehash` reads them back out and the next
 * successful sign-in writes a stronger row. Lowering it is the dangerous direction, which
 * is why the comparison below is one-sided.
 *
 * Nothing here is in `packages/domain`, which is pure by rule and compiled by the Expo
 * app. A handset must never hash or verify a password — it sends one over TLS and the
 * server decides. `@node-rs/argon2` is a native addon, so a bundler aimed at a browser or
 * at Metro fails on it outright rather than shipping a weakened copy.
 *
 * Unlike its neighbours this module carries no `server-only`, deliberately: `prisma/seed.ts`
 * runs under plain Node, where that package throws on import, and the seed has to write
 * the same parameters a sign-in would verify against. There is nothing here to protect —
 * no database handle, no secret, no request context — so the marker would buy a second
 * copy of these constants and nothing else.
 */

/**
 * `Algorithm.Argon2id`, written as its value.
 *
 * The library declares `Algorithm` as an ambient `const enum`, which `isolatedModules`
 * forbids reading at a value position — there is no runtime object to read it from. The
 * `satisfies` keeps the literal honest: if the library ever renumbers its variants this
 * stops compiling rather than quietly selecting Argon2i.
 */
const ARGON2ID = 2 satisfies Algorithm;

/**
 * 19 MiB, two passes, one lane: OWASP's first recommended Argon2id configuration.
 *
 * Measured at ~18 ms per hash on this machine. That is the number to keep an eye on: it
 * is the per-sign-in cost and, more importantly, the cost an attacker pays per guess.
 */
const PARAMETERS = {
  algorithm: ARGON2ID,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

/**
 * A hash of something no one will ever type.
 *
 * Verified against when the email does not exist, so a request for an unknown account
 * costs the same as one for a known account. Without it, a few hundred timed requests map
 * out who works here — and for a contractor that list is itself worth having.
 */
let absentUserHash: Promise<string> | null = null;

export async function hashPassword(plaintext: string): Promise<string> {
  return hash(plaintext, PARAMETERS);
}

/**
 * Check a password against a stored hash.
 *
 * Returns false rather than throwing on a malformed hash: a corrupt row must read as "not
 * this password", never as an exception that a caller might mistake for a server fault
 * and retry around.
 */
export async function verifyPassword(
  storedHash: string,
  plaintext: string,
): Promise<boolean> {
  try {
    return await verify(storedHash, plaintext);
  } catch {
    return false;
  }
}

/**
 * Burn the same work as a real verification, and always fail.
 *
 * Called where there is no credential to check. The point is the clock, not the answer.
 */
export async function verifyAgainstNothing(plaintext: string): Promise<false> {
  absentUserHash ??= hashPassword('there is no such account, and this is not a password');
  await verifyPassword(await absentUserHash, plaintext);
  return false;
}

/**
 * Whether a stored hash is weaker than what this build would write now.
 *
 * Only ever upgrades. A hash stronger than the current parameters — written by a build
 * that had them higher — is left alone, because rewriting it would quietly downgrade
 * everyone who signed in after the change.
 */
export function needsRehash(storedHash: string): boolean {
  const parsed = parseParameters(storedHash);
  if (parsed === null) return true;
  if (parsed.algorithm !== 'argon2id') return true;
  return (
    parsed.memoryCost < PARAMETERS.memoryCost || parsed.timeCost < PARAMETERS.timeCost
  );
}

interface StoredParameters {
  algorithm: string;
  memoryCost: number;
  timeCost: number;
  parallelism: number;
}

/** `$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>` */
export function parseParameters(storedHash: string): StoredParameters | null {
  const parts = storedHash.split('$');
  // ['', 'argon2id', 'v=19', 'm=19456,t=2,p=1', salt, hash]
  if (parts.length < 6) return null;
  const algorithm = parts[1];
  const settings = parts[3];
  if (algorithm === undefined || settings === undefined) return null;

  const read = (key: string): number | null => {
    const match = new RegExp(`(?:^|,)${key}=(\\d+)(?:,|$)`).exec(settings);
    return match?.[1] === undefined ? null : Number(match[1]);
  };

  const memoryCost = read('m');
  const timeCost = read('t');
  const parallelism = read('p');
  if (memoryCost === null || timeCost === null || parallelism === null) return null;

  return { algorithm, memoryCost, timeCost, parallelism };
}
