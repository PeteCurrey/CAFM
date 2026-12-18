/**
 * Just enough DEFLATE to write a PNG, with no dependency and no native module.
 *
 * A handset has to turn a signature into an image *offline*, in the back of a van with
 * no signal, and the result has to be a file an auditor can open years later. Every
 * off-the-shelf way to do that on React Native is a native module — a screen capture or
 * a Skia surface — which means the bytes depend on the device's screen scale, the theme
 * and whatever the compositor felt like, and cannot be tested anywhere but on a phone.
 * A few hundred lines of arithmetic here buys a signature that is identical on every
 * device and is verified in CI against `node:zlib`.
 *
 * Fixed-Huffman blocks with a greedy LZ77 matcher. Not competitive with a real
 * compressor on prose, which is not what it is for: a signature is black strokes on a
 * white field, and the long runs it produces are exactly what a match-and-distance
 * encoder is good at. See `signature.ts` for the caller and `tests/deflate.test.ts`,
 * which round-trips everything it produces back through `inflateRaw`.
 */

/** Bits, packed the way DEFLATE wants them: into bytes from the bottom up. */
class BitWriter {
  private readonly out: number[] = [];
  private bits = 0;
  private count = 0;

  /** A plain value: least-significant bit first. Extra bits and distances use this. */
  write(value: number, width: number): void {
    this.bits |= (value << this.count) & 0xffffffff;
    this.count += width;
    while (this.count >= 8) {
      this.out.push(this.bits & 0xff);
      this.bits >>>= 8;
      this.count -= 8;
    }
  }

  /**
   * A Huffman code: most-significant bit first.
   *
   * The reversal is not an implementation detail that could be skipped — RFC 1951 packs
   * Huffman codes starting from the top bit, and everything else starting from the
   * bottom. Getting it the wrong way round produces a stream that still *decodes*, into
   * nonsense, which is the kind of bug that reaches production.
   */
  writeCode(code: number, width: number): void {
    let reversed = 0;
    for (let i = 0; i < width; i += 1) reversed |= ((code >>> (width - 1 - i)) & 1) << i;
    this.write(reversed, width);
  }

  finish(): Uint8Array {
    if (this.count > 0) this.out.push(this.bits & 0xff);
    return Uint8Array.from(this.out);
  }
}

/** Literal/length code, by length 3…258. Built once from RFC 1951's table. */
const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99,
  115, 131, 163, 195, 227, 258,
] as const;
const LENGTH_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
] as const;

const DISTANCE_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025,
  1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
] as const;
const DISTANCE_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12,
  12, 13, 13,
] as const;

const MIN_MATCH = 3;
const MAX_MATCH = 258;
const MAX_DISTANCE = 32768;
const WINDOW_BITS = 15;
const HASH_SIZE = 1 << WINDOW_BITS;
/** How far back along a hash chain to look. Bounds the worst case; costs a little ratio. */
const MAX_CHAIN = 128;

function literalCode(writer: BitWriter, value: number): void {
  // The fixed tree, verbatim from RFC 1951 §3.2.6.
  if (value < 144) writer.writeCode(0x30 + value, 8);
  else writer.writeCode(0x190 + value - 144, 9);
}

function lengthCode(writer: BitWriter, length: number): void {
  let index = LENGTH_BASE.length - 1;
  while (index > 0 && LENGTH_BASE[index]! > length) index -= 1;
  const symbol = 257 + index;
  if (symbol < 280) writer.writeCode(symbol - 256, 7);
  else writer.writeCode(0xc0 + symbol - 280, 8);
  const extra = LENGTH_EXTRA[index]!;
  if (extra > 0) writer.write(length - LENGTH_BASE[index]!, extra);
}

function distanceCode(writer: BitWriter, distance: number): void {
  let index = DISTANCE_BASE.length - 1;
  while (index > 0 && DISTANCE_BASE[index]! > distance) index -= 1;
  writer.writeCode(index, 5);
  const extra = DISTANCE_EXTRA[index]!;
  if (extra > 0) writer.write(distance - DISTANCE_BASE[index]!, extra);
}

/**
 * Raw DEFLATE: one fixed-Huffman block, LZ77-matched.
 *
 * Greedy rather than lazy — a lazy matcher wins a few percent on text and nothing worth
 * having on line art, and the simpler loop is the one that can be read for correctness.
 */
export function deflateRaw(input: Uint8Array): Uint8Array {
  const writer = new BitWriter();
  writer.write(1, 1); // final block
  writer.write(1, 2); // fixed Huffman

  const head = new Int32Array(HASH_SIZE).fill(-1);
  const prev = new Int32Array(input.length).fill(-1);

  const hashAt = (at: number): number =>
    ((input[at]! << 10) ^ (input[at + 1]! << 5) ^ input[at + 2]!) & (HASH_SIZE - 1);

  let at = 0;
  while (at < input.length) {
    let bestLength = 0;
    let bestDistance = 0;

    if (at + MIN_MATCH <= input.length) {
      const key = hashAt(at);
      let candidate = head[key]!;
      let chain = 0;
      const limit = Math.min(MAX_MATCH, input.length - at);

      while (candidate >= 0 && chain < MAX_CHAIN) {
        const distance = at - candidate;
        if (distance > MAX_DISTANCE) break;

        let length = 0;
        while (length < limit && input[candidate + length] === input[at + length]) {
          length += 1;
        }
        if (length > bestLength) {
          bestLength = length;
          bestDistance = distance;
          if (length >= limit) break;
        }
        candidate = prev[candidate]!;
        chain += 1;
      }
    }

    if (bestLength >= MIN_MATCH) {
      lengthCode(writer, bestLength);
      distanceCode(writer, bestDistance);
      // Every position inside a match still enters the chains. Skipping them is a
      // tempting shortcut and costs about half the ratio on the kind of input this
      // compresses — measured, and the reason `deflate.test.ts` asserts a size.
      for (let i = 0; i < bestLength; i += 1) {
        if (at + i + MIN_MATCH <= input.length) {
          const key = hashAt(at + i);
          prev[at + i] = head[key]!;
          head[key] = at + i;
        }
      }
      at += bestLength;
    } else {
      literalCode(writer, input[at]!);
      if (at + MIN_MATCH <= input.length) {
        const key = hashAt(at);
        prev[at] = head[key]!;
        head[key] = at;
      }
      at += 1;
    }
  }

  writer.writeCode(0, 7); // end of block
  return writer.finish();
}

export function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + bytes[i]!) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** DEFLATE wrapped in the two-byte zlib header and an Adler-32 — what a PNG's IDAT holds. */
export function zlibDeflate(input: Uint8Array): Uint8Array {
  const body = deflateRaw(input);
  const out = new Uint8Array(body.length + 6);
  // 0x78 0x01: deflate, 32KiB window, no preset dictionary; 0x7801 % 31 === 0.
  out[0] = 0x78;
  out[1] = 0x01;
  out.set(body, 2);
  const sum = adler32(input);
  out[body.length + 2] = (sum >>> 24) & 0xff;
  out[body.length + 3] = (sum >>> 16) & 0xff;
  out[body.length + 4] = (sum >>> 8) & 0xff;
  out[body.length + 5] = sum & 0xff;
  return out;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}
