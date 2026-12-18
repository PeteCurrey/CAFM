import { describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import { crc32 } from '../src/deflate';
import {
  MINIMUM_INK,
  hasSubstantialInk,
  signatureInkLength,
  signaturePng,
  type SignatureStroke,
} from '../src/signature';

/**
 * The encoder is checked by decoding, not by comparing against a stored blob: a golden
 * file would pass just as happily if both the writer and the file were wrong, and it
 * would have to be regenerated every time the anti-aliasing changed by a shade.
 *
 * `readPng` below is a deliberately separate, dumb reader — it knows only the subset
 * `signaturePng` emits and will throw rather than guess at anything else.
 */

interface DecodedPng {
  width: number;
  height: number;
  bitDepth: number;
  colourType: number;
  pixels: Uint8Array;
}

function readPng(bytes: Uint8Array): DecodedPng {
  const magic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < magic.length; i += 1) {
    if (bytes[i] !== magic[i]) throw new Error(`byte ${i} is not the PNG signature`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 8;
  let header: { width: number; height: number; bitDepth: number; colourType: number } | null =
    null;
  const idat: Uint8Array[] = [];
  let sawEnd = false;

  while (at < bytes.length) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const body = bytes.subarray(at + 8, at + 8 + length);

    // Checked, not skipped: a decoder that ignores the CRC will happily read a file
    // that strict ones reject, and the strict one is the archive this ends up in.
    const declared = view.getUint32(at + 8 + length);
    const actual = crc32(bytes.subarray(at + 4, at + 8 + length));
    if (declared !== actual) throw new Error(`${type} has a bad CRC`);

    if (type === 'IHDR') {
      header = {
        width: view.getUint32(at + 8),
        height: view.getUint32(at + 12),
        bitDepth: bytes[at + 16]!,
        colourType: bytes[at + 17]!,
      };
      if (bytes[at + 20] !== 0) throw new Error('interlaced PNGs are not expected here');
    } else if (type === 'IDAT') {
      idat.push(body);
    } else if (type === 'IEND') {
      sawEnd = true;
    }

    at += 12 + length;
  }

  if (header === null) throw new Error('no IHDR');
  if (!sawEnd) throw new Error('no IEND');

  const joined = new Uint8Array(idat.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of idat) {
    joined.set(part, offset);
    offset += part.length;
  }

  const raw = new Uint8Array(inflateSync(Buffer.from(joined)));
  const pixels = new Uint8Array(header.width * header.height);
  for (let y = 0; y < header.height; y += 1) {
    const filter = raw[y * (header.width + 1)];
    if (filter !== 0) throw new Error(`row ${y} uses filter ${String(filter)}`);
    pixels.set(
      raw.subarray(y * (header.width + 1) + 1, (y + 1) * (header.width + 1)),
      y * header.width,
    );
  }

  return { ...header, pixels };
}

const PAD = { width: 300, height: 100, scale: 2, lineWidth: 2 };
const at = (png: DecodedPng, x: number, y: number): number => png.pixels[y * png.width + x]!;
const line = (y: number, fromX: number, toX: number): SignatureStroke => [
  { x: fromX, y },
  { x: toX, y },
];

describe('signaturePng', () => {
  it('is a PNG that declares the size it was asked for', () => {
    const png = readPng(signaturePng([], PAD));
    expect(png.width).toBe(600);
    expect(png.height).toBe(200);
    expect(png.bitDepth).toBe(8);
    expect(png.colourType).toBe(0);
    expect(png.pixels.length).toBe(600 * 200);
  });

  it('is blank white when nothing was drawn', () => {
    const png = readPng(signaturePng([], PAD));
    expect(png.pixels.every((value) => value === 0xff)).toBe(true);
  });

  it('puts black where the stroke went and leaves the rest alone', () => {
    const png = readPng(signaturePng([line(50, 20, 280)], PAD));
    // Logical (150, 50) is pixel (300, 100) at scale 2, dead on the line.
    expect(at(png, 300, 100)).toBeLessThan(40);
    // A long way above it, untouched.
    expect(at(png, 300, 20)).toBe(0xff);
    // Beyond where the stroke stopped.
    expect(at(png, 580, 100)).toBe(0xff);
  });

  it('draws a lone point, because a dot is still a mark', () => {
    const png = readPng(signaturePng([[{ x: 150, y: 50 }]], PAD));
    expect(at(png, 300, 100)).toBeLessThan(40);
    expect(at(png, 300, 180)).toBe(0xff);
  });

  it('anti-aliases the edge rather than stepping', () => {
    // A diagonal, because an axis-aligned stroke at an exact half-pixel lands wholly
    // inside its rows and would pass this test while doing no anti-aliasing at all.
    const png = readPng(
      signaturePng([[{ x: 20, y: 20 }, { x: 280, y: 80 }]], PAD),
    );
    const column = Array.from({ length: 200 }, (_, y) => at(png, 300, y));
    const partial = column.filter((value) => value > 10 && value < 245);
    expect(partial.length).toBeGreaterThan(0);
    // And the stroke is genuinely there, not merely blurry.
    expect(Math.min(...column)).toBeLessThan(40);
  });

  it('does not darken where a stroke crosses itself', () => {
    const once = signaturePng([line(50, 20, 280)], PAD);
    const twice = signaturePng([line(50, 20, 280), line(50, 20, 280)], PAD);
    expect(twice).toEqual(once);
  });

  it('does not lighten ink that a later stroke merely grazes', () => {
    // A diagonal crosses a horizontal. Where the diagonal's pale edge passes over the
    // horizontal's dark core, ink that composited rather than taking the darker value
    // would leave a grey notch through the middle of every crossed letter. The claim is
    // about the whole line, so the whole line is checked: the mutation that breaks this
    // only lightens a pixel or two, and they are not where you would guess.
    const diagonal: SignatureStroke = [
      { x: 120, y: 20 },
      { x: 180, y: 80 },
    ];
    const png = readPng(signaturePng([line(50, 20, 280), diagonal], PAD));

    const core = Array.from({ length: 480 }, (_, i) => at(png, 60 + i, 100));
    expect(Math.max(...core)).toBeLessThan(40);
  });

  it('clips a stroke that leaves the pad instead of throwing', () => {
    const escaping: SignatureStroke = [
      { x: -500, y: -500 },
      { x: 150, y: 50 },
      { x: 9_000, y: 9_000 },
    ];
    const png = readPng(signaturePng([escaping], PAD));
    expect(at(png, 300, 100)).toBeLessThan(40);
  });

  it('scales the raster without moving the mark', () => {
    const fine = readPng(signaturePng([line(50, 20, 280)], { ...PAD, scale: 4 }));
    expect(fine.width).toBe(1_200);
    expect(fine.height).toBe(400);
    // The same logical point, at twice the pixel coordinates.
    expect(at(fine, 600, 200)).toBeLessThan(40);
  });

  it('stays small enough to sync over a bad connection', () => {
    // A dense scribble: 600 segments across the pad, which is more than a signature.
    const scribble: SignaturePointList = [];
    for (let i = 0; i < 600; i += 1) {
      scribble.push({ x: 10 + (i * 280) / 600, y: 50 + Math.sin(i / 7) * 30 });
    }
    const bytes = signaturePng([scribble], PAD);
    expect(bytes.length).toBeLessThan(40_000);
    // And it is still a readable PNG at that size.
    expect(readPng(bytes).width).toBe(600);
  });
});

type SignaturePointList = { x: number; y: number }[];

describe('measuring the ink', () => {
  it('is zero for nothing, and for a single touch that never moved', () => {
    expect(signatureInkLength([])).toBe(0);
    expect(signatureInkLength([[{ x: 10, y: 10 }]])).toBe(0);
  });

  it('adds up the distance travelled, across strokes', () => {
    expect(signatureInkLength([line(0, 0, 30), line(10, 0, 40)])).toBeCloseTo(70);
  });

  it('refuses a tap and accepts a mark', () => {
    expect(hasSubstantialInk([[{ x: 5, y: 5 }]])).toBe(false);
    expect(hasSubstantialInk([line(10, 0, MINIMUM_INK - 1)])).toBe(false);
    expect(hasSubstantialInk([line(10, 0, MINIMUM_INK)])).toBe(true);
  });

  it('counts a small scribble that stays in one place', () => {
    // A thumb resting still is not a signature; a cramped initial is. The difference is
    // distance travelled, not area covered.
    const cramped: SignaturePointList = [];
    for (let i = 0; i < 40; i += 1) cramped.push({ x: 10 + (i % 2) * 3, y: 10 + i * 0.2 });
    expect(hasSubstantialInk([cramped])).toBe(true);
  });
});
