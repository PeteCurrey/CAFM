#!/usr/bin/env node
/**
 * Check the palette against WCAG AA.
 *
 * Reads the `@theme` block in `apps/web/src/app/globals.css` and reports, for every
 * colour token, its contrast as text on the canvas and on a card, and — for the ones used
 * as fills — the contrast of white on top of it. Exits non-zero if any text colour is
 * under 4.5:1 or any fill under 4.5:1 with white on it.
 *
 * Run it after changing a colour:  node scripts/contrast.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CSS = fileURLToPath(new URL('../apps/web/src/app/globals.css', import.meta.url));

/** oklch → linear-light sRGB (Björn Ottosson's matrices). */
function oklch(L, C, hDeg) {
  const h = (hDeg * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}

function luminance(linear) {
  const gamma = linear.map((v) => {
    const c = Math.min(1, Math.max(0, v));
    return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
  });
  const lin = gamma.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const css = readFileSync(CSS, 'utf8');
const tokens = new Map();
for (const [, name, l, c, h] of css.matchAll(
  /--color-([a-z0-9-]+):\s*oklch\(([\d.]+)\s+([\d.]+)\s+([\d.]+)\)/g,
)) {
  tokens.set(name, oklch(Number(l), Number(c), Number(h)));
}

const canvas = tokens.get('surface');
const card = tokens.get('surface-raised');
const white = [1, 1, 1];

/** Colours that carry text. `ink-faint` is decorative, so it is held to 3:1. */
const TEXT = ['ink', 'ink-muted', 'accent', 'p1', 'p2', 'p3', 'p4', 'breached', 'at-risk', 'met'];
const DECORATIVE = { 'ink-faint': 3 };
/** Colours used as a background with white text on them. */
const FILLS = ['accent', 'breached', 'ink'];

let failed = 0;
const report = (label, value, floor) => {
  const ok = value >= floor;
  if (!ok) failed += 1;
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${label.padEnd(34)} ${value.toFixed(2)} (needs ${floor})`);
};

console.log('Text on the canvas and on a card');
for (const name of TEXT) {
  report(`${name} on canvas`, ratio(tokens.get(name), canvas), 4.5);
  report(`${name} on card`, ratio(tokens.get(name), card), 4.5);
}
for (const [name, floor] of Object.entries(DECORATIVE)) {
  report(`${name} on canvas (decorative)`, ratio(tokens.get(name), canvas), floor);
}

console.log('\nWhite on a filled background');
for (const name of FILLS) {
  report(`white on ${name}`, ratio(white, tokens.get(name)), 4.5);
}

console.log(failed === 0 ? '\nAll pass.' : `\n${failed} failing.`);
process.exit(failed === 0 ? 0 : 1);
