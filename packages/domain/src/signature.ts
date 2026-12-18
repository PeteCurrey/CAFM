import { crc32, zlibDeflate } from './deflate';

/**
 * A signature, from what the finger did to the file an auditor opens.
 *
 * The thing being protected here is that a client's sign-off means something. Two
 * decisions follow from that and both are deliberate.
 *
 * The rasterising is **pure and on the device**. A screen capture would be the easy way
 * and it ties the artefact to a screen: a 3× phone and a 2× tablet produce different
 * images of the same mark, a dark theme produces white ink, and nothing can be tested
 * without a device in hand. These functions take points and produce bytes, identically
 * everywhere, and the tests check the pixels.
 *
 * The ink is **measured before it is accepted**. A capture pad that files whatever it is
 * given will happily file a thumb resting on the glass, and that forgery is the client's
 * signature on a certificate. `hasSubstantialInk` is the floor.
 */

export interface SignaturePoint {
  readonly x: number;
  readonly y: number;
}

/** One continuous press-move-lift. A signature is usually two or three. */
export type SignatureStroke = readonly SignaturePoint[];

export interface SignatureRasterOptions {
  /** The pad's logical size, in the same units as the points. */
  readonly width: number;
  readonly height: number;
  /** Pixels per logical unit. 2 gives a crisp image at a sane file size. */
  readonly scale?: number;
  /** Stroke width in logical units. */
  readonly lineWidth?: number;
}

const DEFAULT_SCALE = 2;
const DEFAULT_LINE_WIDTH = 2;

/**
 * The least ink that counts as a signature, in logical units of travel.
 *
 * Set to catch a tap, a slip of the thumb and a stray graze, not to judge handwriting:
 * even a terse initial travels several times this far. The number is here, in the
 * domain, because both the handset and the server have an interest in it.
 */
export const MINIMUM_INK = 40;

export function signatureInkLength(strokes: readonly SignatureStroke[]): number {
  let total = 0;
  for (const stroke of strokes) {
    for (let i = 1; i < stroke.length; i += 1) {
      const from = stroke[i - 1]!;
      const to = stroke[i]!;
      total += Math.hypot(to.x - from.x, to.y - from.y);
    }
  }
  return total;
}

export function hasSubstantialInk(strokes: readonly SignatureStroke[]): boolean {
  return signatureInkLength(strokes) >= MINIMUM_INK;
}

/**
 * Black ink on a white field, 8-bit grayscale, anti-aliased.
 *
 * White rather than transparent: a signature is printed onto certificates and pasted
 * into PDFs, and transparent ink turns into a black rectangle in the one viewer nobody
 * tested. Grayscale rather than colour because the pen is always black, and it is a
 * third of the bytes.
 */
export function signaturePng(
  strokes: readonly SignatureStroke[],
  options: SignatureRasterOptions,
): Uint8Array {
  const scale = options.scale ?? DEFAULT_SCALE;
  const pixelWidth = Math.max(1, Math.round(options.width * scale));
  const pixelHeight = Math.max(1, Math.round(options.height * scale));
  const radius = ((options.lineWidth ?? DEFAULT_LINE_WIDTH) * scale) / 2;

  const canvas = new Uint8Array(pixelWidth * pixelHeight).fill(0xff);

  for (const stroke of strokes) {
    if (stroke.length === 1) {
      // A full stop, a dotted i. One point is still a mark and dropping it loses it.
      mark(canvas, pixelWidth, pixelHeight, stroke[0]!, stroke[0]!, scale, radius);
      continue;
    }
    for (let i = 1; i < stroke.length; i += 1) {
      mark(canvas, pixelWidth, pixelHeight, stroke[i - 1]!, stroke[i]!, scale, radius);
    }
  }

  return encodeGrayscalePng(canvas, pixelWidth, pixelHeight);
}

/**
 * One round-capped segment, with analytic coverage.
 *
 * Darkest wins, rather than ink accumulating: a stroke sampled densely overlaps itself
 * dozens of times, and compositing each overlap would leave the fast parts of a
 * signature pale and the slow parts blotched — the opposite of how a pen behaves.
 */
function mark(
  canvas: Uint8Array,
  width: number,
  height: number,
  from: SignaturePoint,
  to: SignaturePoint,
  scale: number,
  radius: number,
): void {
  const ax = from.x * scale;
  const ay = from.y * scale;
  const bx = to.x * scale;
  const by = to.y * scale;

  const left = Math.max(0, Math.floor(Math.min(ax, bx) - radius - 1));
  const right = Math.min(width - 1, Math.ceil(Math.max(ax, bx) + radius + 1));
  const top = Math.max(0, Math.floor(Math.min(ay, by) - radius - 1));
  const bottom = Math.min(height - 1, Math.ceil(Math.max(ay, by) + radius + 1));

  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;

  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;
      let t = 0;
      if (lengthSquared > 0) {
        t = ((px - ax) * dx + (py - ay) * dy) / lengthSquared;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
      }
      const distance = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      const coverage = radius + 0.5 - distance;
      if (coverage <= 0) continue;

      const value = Math.round(255 * (1 - (coverage >= 1 ? 1 : coverage)));
      const index = y * width + x;
      if (value < canvas[index]!) canvas[index] = value;
    }
  }
}

function encodeGrayscalePng(pixels: Uint8Array, width: number, height: number): Uint8Array {
  // One filter byte per scanline. Filter 0 (None): the runs of white that dominate a
  // signature are already the longest matches the compressor will find, and a predictor
  // would only break them up.
  const raw = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width + 1)] = 0;
    raw.set(pixels.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  }

  const header = new Uint8Array(13);
  writeUint32(header, 0, width);
  writeUint32(header, 4, height);
  header[8] = 8; // bit depth
  header[9] = 0; // colour type: grayscale
  header[10] = 0; // deflate
  header[11] = 0; // adaptive filtering
  header[12] = 0; // no interlace

  const chunks = [
    chunk('IHDR', header),
    chunk('IDAT', zlibDeflate(raw)),
    chunk('IEND', new Uint8Array(0)),
  ];

  const magic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  let total = magic.length;
  for (const part of chunks) total += part.length;

  const png = new Uint8Array(total);
  png.set(magic, 0);
  let at = magic.length;
  for (const part of chunks) {
    png.set(part, at);
    at += part.length;
  }
  return png;
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(body.length + 12);
  writeUint32(out, 0, body.length);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  writeUint32(out, body.length + 8, crc32(out.subarray(4, body.length + 8)));
  return out;
}

function writeUint32(target: Uint8Array, at: number, value: number): void {
  target[at] = (value >>> 24) & 0xff;
  target[at + 1] = (value >>> 16) & 0xff;
  target[at + 2] = (value >>> 8) & 0xff;
  target[at + 3] = value & 0xff;
}
