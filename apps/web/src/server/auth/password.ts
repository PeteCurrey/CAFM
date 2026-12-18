import { randomInt } from 'node:crypto';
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

/**
 * Words a password can be built from and then read down a telephone line.
 *
 * Concrete, four letters or more, no homophones and nothing that sounds like another
 * entry — an administrator hands an initial password to an engineer who is standing in a
 * plant room, and "weather" against "whether" would cost a support call. Exactly 128, so
 * the entropy arithmetic below is exact rather than approximately right.
 */
const WORDS = [
  'anchor', 'apple', 'badge', 'basin', 'beacon', 'bench', 'birch', 'blade',
  'bolt', 'brass', 'brick', 'bridge', 'broom', 'brush', 'cable', 'cedar',
  'chalk', 'clamp', 'cliff', 'clock', 'cloth', 'cloud', 'copper', 'cork',
  'crane', 'crate', 'crown', 'dairy', 'delta', 'drill', 'drum', 'dune',
  'eagle', 'ember', 'fabric', 'falcon', 'fence', 'fern', 'filter', 'flask',
  'flint', 'forge', 'frost', 'gable', 'garnet', 'gate', 'glacier', 'granite',
  'gravel', 'grove', 'hammer', 'harbour', 'hedge', 'helmet', 'hinge', 'hollow',
  'ivory', 'jacket', 'kettle', 'lantern', 'ledger', 'lever', 'lilac', 'linen',
  'lobby', 'locker', 'maple', 'marble', 'meadow', 'mortar', 'mosaic', 'nickel',
  'nozzle', 'onyx', 'orchard', 'oxide', 'paddle', 'pantry', 'pebble', 'pewter',
  'pigment', 'pillar', 'pilot', 'plaster', 'plinth', 'pocket', 'prism', 'pulley',
  'quarry', 'quartz', 'quiver', 'rafter', 'ratchet', 'ribbon', 'ridge', 'rivet',
  'rudder', 'saddle', 'sandal', 'satchel', 'shutter', 'signal', 'silver', 'slate',
  'socket', 'spindle', 'spiral', 'spruce', 'stencil', 'stirrup', 'summit', 'tablet',
  'tandem', 'teak', 'thimble', 'timber', 'tinder', 'trellis', 'trolley', 'trowel',
  'tunnel', 'turbine', 'valley', 'velvet', 'walnut', 'willow', 'window', 'wrench',
] as const;

/** Words in a generated password. Four, plus three digits — see `generatePassword`. */
const WORD_COUNT = 4;

/**
 * An initial password, for an administrator to hand over out of band.
 *
 * Words rather than characters because of who retypes it: an engineer on a handset,
 * in gloves, in a riser cupboard, reading it off a note taken over the phone. A
 * sixteen-character random string is stronger per keystroke and will be written on the
 * back of the van.
 *
 * Four words from 128 and a number from 100 to 999 is 4 × 7 + log2(900) ≈ 37.8 bits.
 * That is far short of what a password protecting a salary would need and is deliberately
 * not what this is: it exists for the minutes between an administrator saying it and the
 * person changing it, with the credential lock — four free attempts, then a doubling
 * backoff — standing between it and anyone guessing. What it must not be is the thing
 * someone keeps for a year, which is why the screen that shows it says so and
 * `/settings/profile` can change it.
 *
 * `randomInt` is the CSPRNG and is uniform over the range: a `% WORDS.length` on raw
 * bytes would quietly favour the front of the list.
 */
export function generatePassword(): string {
  const chosen: string[] = [];
  while (chosen.length < WORD_COUNT) {
    // `randomInt` is bounded by the length, so the index is always in range; the check
    // is the price of `noUncheckedIndexedAccess`, which earns it elsewhere.
    const word = WORDS[randomInt(WORDS.length)];
    if (word !== undefined) chosen.push(word);
  }
  return `${chosen.join('-')}-${randomInt(100, 1000)}`;
}
