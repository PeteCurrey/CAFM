import { describe, expect, it } from 'vitest';
import { inflateRawSync, inflateSync } from 'node:zlib';
import { adler32, crc32, deflateRaw, zlibDeflate } from '../src/deflate';

/**
 * A compressor is either exactly right or quietly corrupting evidence, so this is
 * written as a round trip against an implementation that is not ours: whatever
 * `deflateRaw` produces, `node:zlib` must give back byte for byte.
 *
 * The inputs are chosen to reach the parts of the encoder that differ — a literal run,
 * a match at distance one (the run-length case that dominates a signature's white
 * field), a match at the far edge of the window, matches longer than the 258-byte cap,
 * and bytes above 143, which live in the nine-bit half of the fixed tree and are the
 * easiest thing to get wrong.
 */

const roundTrip = (bytes: Uint8Array): Uint8Array =>
  new Uint8Array(inflateRawSync(Buffer.from(bytes)));

describe('deflateRaw', () => {
  it('round-trips an empty input', () => {
    expect(roundTrip(deflateRaw(new Uint8Array(0)))).toEqual(new Uint8Array(0));
  });

  it('round-trips a single byte', () => {
    for (const value of [0, 1, 143, 144, 255]) {
      const input = Uint8Array.from([value]);
      expect(roundTrip(deflateRaw(input)), `byte ${value}`).toEqual(input);
    }
  });

  it('round-trips every byte value, which spans both halves of the fixed tree', () => {
    const input = Uint8Array.from({ length: 256 }, (_, i) => i);
    expect(roundTrip(deflateRaw(input))).toEqual(input);
  });

  it('round-trips a long run, which is a match at distance one', () => {
    const input = new Uint8Array(5_000).fill(0xff);
    expect(roundTrip(deflateRaw(input))).toEqual(input);
  });

  it('round-trips a run longer than the 258-byte maximum match', () => {
    const input = new Uint8Array(1_000).fill(0x41);
    const out = deflateRaw(input);
    expect(roundTrip(out)).toEqual(input);
  });

  it('round-trips a repeating pattern at a distance past the window edge', () => {
    // 40_000 bytes of a 7-byte cycle: matches start inside the window and stay there as
    // the window slides, so the distance codes exercised are the large ones.
    const cycle = [1, 2, 3, 250, 251, 0, 144];
    const input = Uint8Array.from({ length: 40_000 }, (_, i) => cycle[i % cycle.length]!);
    expect(roundTrip(deflateRaw(input))).toEqual(input);
  });

  it('round-trips incompressible noise without corrupting it', () => {
    // Deterministic pseudo-random: a fixed sequence so a failure is reproducible.
    let seed = 0x2f6e2b1;
    const input = Uint8Array.from({ length: 20_000 }, () => {
      seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff;
      return (seed >>> 16) & 0xff;
    });
    expect(roundTrip(deflateRaw(input))).toEqual(input);
  });

  it('round-trips every length between 0 and 600', () => {
    // Lengths near the 3-byte minimum match and the block boundaries are where an
    // off-by-one hides. Checking all of them is cheap and leaves nowhere for one.
    for (let length = 0; length <= 600; length += 1) {
      const input = Uint8Array.from({ length }, (_, i) => (i * 31) % 256);
      expect(roundTrip(deflateRaw(input)), `length ${length}`).toEqual(input);
    }
  });

  it('actually compresses the kind of data a signature produces', () => {
    // A field of white with occasional ink: the shape of a signature's scanlines.
    // The bound is tight on purpose. A loose one passes even when the matcher has been
    // crippled — leaving every position inside a match out of the hash chains roughly
    // doubles this, and a `length / 20` assertion would have waved that through.
    const input = new Uint8Array(100_000).fill(0xff);
    for (let i = 0; i < input.length; i += 997) input[i] = 0x00;
    expect(deflateRaw(input).length).toBeLessThan(900);
  });
});

describe('zlibDeflate', () => {
  it('produces a stream node can inflate, header and checksum included', () => {
    const input = Uint8Array.from('a signature is evidence'.split('').map((c) => c.charCodeAt(0)));
    const out = zlibDeflate(input);
    expect(out[0]).toBe(0x78);
    // The two header bytes must be divisible by 31 or a strict decoder refuses them.
    expect(((out[0]! << 8) | out[1]!) % 31).toBe(0);
    expect(new Uint8Array(inflateSync(Buffer.from(out)))).toEqual(input);
  });

  it('is rejected by node when the checksum is wrong, so the checksum is being read', () => {
    const input = new Uint8Array(64).fill(7);
    const out = zlibDeflate(input);
    out[out.length - 1] = (out[out.length - 1] ?? 0) ^ 0xff;
    expect(() => inflateSync(Buffer.from(out))).toThrow();
  });
});

describe('the checksums themselves', () => {
  it('matches the published Adler-32 of "Wikipedia"', () => {
    const input = Uint8Array.from('Wikipedia'.split('').map((c) => c.charCodeAt(0)));
    expect(adler32(input)).toBe(0x11e60398);
  });

  it('matches the published CRC-32 of "123456789"', () => {
    const input = Uint8Array.from('123456789'.split('').map((c) => c.charCodeAt(0)));
    expect(crc32(input)).toBe(0xcbf43926);
  });

  it('gives 1 for the empty input, as the specification requires', () => {
    expect(adler32(new Uint8Array(0))).toBe(1);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });
});
