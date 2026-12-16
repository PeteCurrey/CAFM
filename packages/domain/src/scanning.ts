/**
 * Decoding what a scanner actually hands you.
 *
 * A hardware imager reads whatever is physically stuck to the plant, which is rarely our
 * own QR code. In a twenty-year-old plant room you will find a Code 39 tag from the
 * client's previous CAFM, a manufacturer's GS1 DataMatrix serial label, a painted-over
 * QR, and an NFC disc somebody added last year — often several on one AHU. The engineer
 * pulls the trigger and expects the right asset.
 *
 * So one scan does not produce one lookup key. It produces an **ordered list of
 * candidates**, because the same string can legitimately be read several ways:
 * `(01)05012345678900(21)SN-0042` is simultaneously a product code and a serial, and only
 * one of them identifies *this* unit.
 *
 * Pure and transport-agnostic: the same decoding runs over a Zebra imager broadcast, a
 * camera frame, an NFC payload and a tag typed in by hand. The app must never branch on
 * where a scan came from — see `docs/decisions/0004-hardware-scanner-support.md`.
 */

/** How the scan reached us. Diagnostics and analytics only; decoding does not branch on it. */
export type ScanTransport = 'HARDWARE_IMAGER' | 'CAMERA' | 'NFC' | 'MANUAL';

/**
 * What an identifier claims to identify.
 *
 * The distinction that matters is whether a kind names *this unit* or merely *this model*:
 * see `IDENTIFIES_ONE_ASSET`.
 */
export type IdentifierKind =
  | 'QR_TOKEN'
  | 'CLIENT_TAG'
  | 'BARCODE'
  | 'NFC_TAG'
  | 'RFID_EPC'
  | 'SERIAL'
  | 'GTIN';

export const IDENTIFIER_KINDS: readonly IdentifierKind[] = [
  'QR_TOKEN',
  'CLIENT_TAG',
  'BARCODE',
  'NFC_TAG',
  'RFID_EPC',
  'SERIAL',
  'GTIN',
];

/**
 * Whether a kind names one physical asset.
 *
 * A GTIN is a *product* code: fifty identical cassette fan-coil units share one. A
 * manufacturer's serial is unique within that manufacturer's production, which is not the
 * same as unique in our database — two makers can issue "000123", and refurbished plant
 * arrives with the old plate still on it.
 *
 * A scan that resolves to several assets through a non-unique kind is therefore normal and
 * the engineer must choose. The same thing through a unique kind is a data fault and is
 * reported as one rather than guessed at.
 */
export const IDENTIFIES_ONE_ASSET: Record<IdentifierKind, boolean> = {
  QR_TOKEN: true,
  CLIENT_TAG: true,
  BARCODE: true,
  NFC_TAG: true,
  RFID_EPC: true,
  SERIAL: false,
  GTIN: false,
};

export interface RawScan {
  /** Exactly what the device reported, terminators and prefixes included. */
  readonly data: string;
  readonly transport: ScanTransport;
  /**
   * AIM symbology identifier the device reported out-of-band, e.g. `]Q3` for QR. Zebra
   * DataWedge can send this as a separate intent extra instead of prepending it.
   */
  readonly symbology?: string | undefined;
}

/** How a candidate was derived, so a failed scan can be explained rather than shrugged at. */
export type CandidateSource =
  | 'WHOLE'
  | 'URL_PATH'
  | 'URL_QUERY'
  | 'GS1_AI_01'
  | 'GS1_AI_21'
  | 'GS1_AI_8004';

export interface ScanCandidate {
  /** The normalised lookup key. Compare against a stored normalised value, never raw. */
  readonly key: string;
  /**
   * The kind this candidate can match, or `null` to try any kind.
   *
   * Qualification prevents false positives: a token pulled out of a URL path must not
   * match a client's asset tag that happens to read the same.
   */
  readonly kind: IdentifierKind | null;
  readonly source: CandidateSource;
}

export interface DecodedScan {
  /** Cleaned payload, prefixes and terminators removed, for display and for storage. */
  readonly value: string;
  /** Symbology if we were told or could infer one. */
  readonly symbology: string | null;
  /** Candidates in the order they should be tried. */
  readonly candidates: readonly ScanCandidate[];
  readonly transport: ScanTransport;
}

/**
 * AIM symbology identifiers: `]` then a code letter then a modifier digit.
 *
 * Scanners differ on whether they prepend this or report it separately, and the same
 * device differs between profiles. Strip it either way, because `]C1` on the front of a
 * GTIN is not part of the GTIN.
 */
const AIM_PREFIX = /^\](?<code>[A-Za-z])(?<modifier>[0-9])/u;

/**
 * ASCII group separator, GS1's FNC1 on the wire.
 *
 * Variable-length GS1 element strings are terminated by it. Some scanner profiles replace
 * it with a printable character — a stray `|` or `#` where a GS should be is this.
 */
const GROUP_SEPARATOR = '\u001d';

/** Trailing terminators. DataWedge appends CR, LF or a tab depending on profile; cameras append nothing. */
const TERMINATORS = /[\r\n\t]+$/u;

/**
 * Characters a scanner emits that no printed identifier contains.
 *
 * Code 39 Full ASCII encodes control characters as a shift pair, and a misconfigured
 * profile decodes them literally. They are never part of an identifier, so they go.
 *
 * The group separator is spared here because GS1 parsing still needs it, and removed by
 * `normaliseIdentifier` once parsing is done — a key containing one could never match a
 * printed label.
 */
const CONTROL_CHARACTERS_KEEPING_GS = /[\u0000-\u0008\u000b\u000c\u000e-\u001c\u001e\u001f\u007f]/gu;

const ALL_CONTROL_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu;

/** GS1 Application Identifiers we can act on. */
const AI_GTIN = '01';
const AI_SERIAL = '21';
const AI_GIAI = '8004';

/** Fixed-length AI data lengths, excluding the AI itself. Others run to a separator. */
const FIXED_AI_LENGTHS: Record<string, number> = {
  '00': 18,
  '01': 14,
  '02': 14,
  '03': 14,
  '04': 16,
  '11': 6,
  '12': 6,
  '13': 6,
  '15': 6,
  '16': 6,
  '17': 6,
  '20': 2,
  '31': 7,
  '32': 7,
  '33': 7,
  '34': 7,
  '35': 7,
  '36': 7,
  '41': 13,
};

/**
 * Fold a raw identifier to its lookup key.
 *
 * Case is folded because symbology forces it: Code 39 and most 1D symbologies carry only
 * upper case, so a tag recorded as `ahu-01` comes back `AHU-01` off a printed label and
 * must still match. Internal whitespace is collapsed because label printers and humans
 * disagree about it.
 *
 * Separators are deliberately *kept*. Folding `AHU-01` and `AHU01` together would be
 * convenient and is a trap: distinct plant on the same site is routinely numbered in both
 * styles, and silently merging them puts an engineer in front of the wrong unit. Where a
 * client's labelling genuinely varies, record both as identifiers.
 */
export function normaliseIdentifier(value: string): string {
  return value
    .replace(ALL_CONTROL_CHARACTERS, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .toUpperCase();
}

/** Strip an AIM prefix, returning the symbology it declared. */
function stripAimPrefix(data: string): { body: string; symbology: string | null } {
  const match = AIM_PREFIX.exec(data);
  if (!match) return { body: data, symbology: null };
  return { body: data.slice(match[0].length), symbology: match[0] };
}

/**
 * Pull the identifying segment out of a scanned URL.
 *
 * Our own QR codes encode a URL so that a member of the public, or a client without the
 * app, gets a web page rather than a meaningless string. The engineer app scanning one
 * receives the whole URL and needs the token.
 *
 * The host is deliberately not checked. This package is pure and cannot know the
 * deployment's hostname, and it does not need to: a token candidate is only ever matched
 * against our own token column, so an unrelated URL simply fails to resolve. Checking the
 * host here would also break the moment a tenant uses a vanity domain.
 */
function urlCandidates(value: string): ScanCandidate[] {
  if (!/^https?:\/\//iu.test(value)) return [];

  // Parsed by hand rather than with `URL`. This package compiles into the Expo app, and
  // React Native's built-in `URL` is incomplete — `searchParams` in particular — so using
  // it would typecheck here and misbehave on a handset. The shapes we need are simple.
  const withoutScheme = value.replace(/^https?:\/\//iu, '');
  const withoutFragment = withoutScheme.split('#', 1)[0] ?? '';
  const queryAt = withoutFragment.indexOf('?');
  const pathAndAuthority = queryAt === -1 ? withoutFragment : withoutFragment.slice(0, queryAt);
  const query = queryAt === -1 ? '' : withoutFragment.slice(queryAt + 1);

  const candidates: ScanCandidate[] = [];

  // The first segment is the host, which never identifies an asset.
  const segments = pathAndAuthority.split('/').slice(1).filter((segment) => segment.length > 0);
  const last = segments.at(-1);
  if (last !== undefined) {
    const decoded = safeDecode(last);
    if (decoded.length > 0) {
      candidates.push({ key: normaliseIdentifier(decoded), kind: 'QR_TOKEN', source: 'URL_PATH' });
    }
  }

  // `?t=` and `?token=` cover the query-string form of the same code.
  for (const pair of query.split('&')) {
    if (pair.length === 0) continue;
    const equals = pair.indexOf('=');
    if (equals === -1) continue;
    const name = pair.slice(0, equals);
    if (name !== 't' && name !== 'token') continue;
    const found = safeDecode(pair.slice(equals + 1));
    if (found.length > 0) {
      candidates.push({ key: normaliseIdentifier(found), kind: 'QR_TOKEN', source: 'URL_QUERY' });
    }
  }

  return candidates;
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    // A lone `%` in a path segment is not an escape. Take it literally rather than fail.
    return segment;
  }
}

/**
 * Parse GS1 element strings into the identifiers we care about.
 *
 * Accepts both forms seen in the field: the FNC1-delimited wire form from a DataMatrix,
 * and the human-readable `(01)...(21)...` form, which turns up because label software
 * prints the brackets into a Code 128 instead of encoding FNC1 properly.
 *
 * Returns nothing rather than guessing when the string does not parse cleanly, so that a
 * plain barcode which happens to start with digits is never mistaken for GS1 data.
 */
function gs1Candidates(value: string): ScanCandidate[] {
  const bracketed = parseBracketedGs1(value);
  const elements = bracketed ?? parseWireGs1(value);
  if (!elements) return [];

  const candidates: ScanCandidate[] = [];

  const serial = elements.get(AI_SERIAL);
  if (serial !== undefined && serial.length > 0) {
    candidates.push({ key: normaliseIdentifier(serial), kind: 'SERIAL', source: 'GS1_AI_21' });
  }

  // GIAI (8004) is the one GS1 AI that names an individual asset outright.
  const giai = elements.get(AI_GIAI);
  if (giai !== undefined && giai.length > 0) {
    candidates.push({ key: normaliseIdentifier(giai), kind: 'BARCODE', source: 'GS1_AI_8004' });
  }

  // The product code comes last: it narrows to a model, not a unit.
  const gtin = elements.get(AI_GTIN);
  if (gtin !== undefined && gtin.length > 0) {
    candidates.push({ key: normaliseIdentifier(gtin), kind: 'GTIN', source: 'GS1_AI_01' });
  }

  return candidates;
}

/**
 * Element data that a fixed-length AI accepts.
 *
 * Every fixed-length AI we know is numeric and exactly as long as the table says. A GTIN
 * with a space in it is not a GTIN, and accepting one would hand back a product code that
 * matches nothing while looking entirely plausible in a log.
 */
function isValidFixedElement(ai: string, data: string): boolean {
  const fixed = FIXED_AI_LENGTHS[ai];
  if (fixed === undefined) return true;
  return data.length === fixed && /^\d+$/u.test(data);
}

/** `(01)05012345678900(21)SN-0042` — brackets printed literally into the symbol. */
function parseBracketedGs1(value: string): Map<string, string> | null {
  if (!value.startsWith('(')) return null;

  const elements = new Map<string, string>();
  const pattern = /\((?<ai>\d{2,4})\)(?<data>[^(]*)/gu;
  let consumed = 0;

  for (const match of value.matchAll(pattern)) {
    const ai = match.groups?.['ai'];
    const data = match.groups?.['data'];
    if (ai === undefined || data === undefined) return null;
    if (data.length === 0) return null;
    if (!isValidFixedElement(ai, data)) return null;
    if (!elements.has(ai)) elements.set(ai, data);
    consumed += match[0].length;
  }

  // Anything outside the bracketed runs means this is not a GS1 string after all.
  if (consumed !== value.length || elements.size === 0) return null;
  return elements;
}

/**
 * FNC1-delimited wire form.
 *
 * Fixed-length AIs run for a known number of characters; everything else runs to the next
 * group separator or to the end of the string. Getting this wrong silently truncates a
 * serial, so an unrecognised AI aborts the parse instead of assuming a length.
 */
function parseWireGs1(value: string): Map<string, string> | null {
  const body = value.startsWith(GROUP_SEPARATOR) ? value.slice(1) : value;
  if (!/^\d{2}/u.test(body)) return null;

  const elements = new Map<string, string>();
  let index = 0;

  while (index < body.length) {
    if (body[index] === GROUP_SEPARATOR) {
      index += 1;
      continue;
    }

    const ai = matchApplicationIdentifier(body, index);
    if (ai === null) return null;
    index += ai.length;

    const fixed = FIXED_AI_LENGTHS[ai];
    let data: string;
    if (fixed !== undefined) {
      data = body.slice(index, index + fixed);
      if (!isValidFixedElement(ai, data)) return null;
      index += fixed;
    } else {
      const separator = body.indexOf(GROUP_SEPARATOR, index);
      const end = separator === -1 ? body.length : separator;
      data = body.slice(index, end);
      index = end;
    }

    if (data.length === 0) return null;
    if (!elements.has(ai)) elements.set(ai, data);
  }

  return elements.size > 0 ? elements : null;
}

/**
 * AIs are 2, 3 or 4 digits and the length is not self-describing.
 *
 * Only the AIs we understand are accepted. An unknown one aborts the parse, which is the
 * safe failure: the whole string still goes forward as a plain candidate and can match a
 * barcode recorded verbatim.
 */
function matchApplicationIdentifier(body: string, index: number): string | null {
  for (const length of [4, 3, 2]) {
    const candidate = body.slice(index, index + length);
    if (candidate.length !== length) continue;
    if (!/^\d+$/u.test(candidate)) continue;
    if (candidate in FIXED_AI_LENGTHS) return candidate;
    if (candidate === AI_SERIAL || candidate === AI_GIAI) return candidate;
    if (candidate === '10' || candidate === '240' || candidate === '241') return candidate;
  }
  return null;
}

/**
 * Turn what the device reported into candidates to look up, best first.
 *
 * Ordering is by how specifically a candidate names one asset: a QR token or GIAI before a
 * serial, a serial before a product code. The whole cleaned payload sits near the front
 * because the overwhelmingly common case is a plain tag printed on a label, and it is also
 * the fallback when GS1 parsing declines.
 *
 * Duplicate keys are collapsed, keeping the most specific interpretation of each.
 */
export function decodeScan(scan: RawScan): DecodedScan {
  const { body, symbology: inlineSymbology } = stripAimPrefix(scan.data);

  const cleaned = body
    .replace(TERMINATORS, '')
    .replace(CONTROL_CHARACTERS_KEEPING_GS, '')
    .trim();

  const candidates: ScanCandidate[] = [
    ...urlCandidates(cleaned),
    ...gs1Candidates(cleaned),
  ];

  if (cleaned.length > 0) {
    candidates.push({ key: normaliseIdentifier(cleaned), kind: null, source: 'WHOLE' });
  }

  return {
    value: cleaned,
    symbology: scan.symbology ?? inlineSymbology,
    candidates: dedupe(candidates),
    transport: scan.transport,
  };
}

/**
 * Collapse candidates that would issue the same lookup.
 *
 * A kind-qualified candidate is kept over an unqualified one for the same key, because it
 * carries strictly more information. Two different qualifications of one key both survive:
 * `(01)...` alone yields a GTIN candidate and a whole-payload candidate with different
 * keys, but a bare `12345678901234` could be a GTIN or a tag, and both are worth trying.
 */
function dedupe(candidates: readonly ScanCandidate[]): ScanCandidate[] {
  const seen = new Map<string, ScanCandidate>();
  for (const candidate of candidates) {
    if (candidate.key.length === 0) continue;
    const signature = `${candidate.kind ?? '*'}:${candidate.key}`;
    if (!seen.has(signature)) seen.set(signature, candidate);
  }
  return [...seen.values()];
}

/**
 * Whether a decoded scan is worth sending to the server at all.
 *
 * Imagers misread. A one-character result off a damaged label is noise, and firing a
 * lookup for it costs a round trip the engineer waits on in a basement.
 */
export function isPlausibleIdentifier(value: string): boolean {
  const normalised = normaliseIdentifier(value);
  return normalised.length >= 3 && normalised.length <= 128;
}

// ─── Where scans come from ──────────────────────────────────────────────────
//
// The decoder above does not care which device produced a string. The shell does: it has
// to offer the engineer whatever this handset can actually do, prefer the fastest of
// them, and keep working when the best one is missing.
//
// Platform code lives in the app; everything here is pure, so transport selection can be
// tested exhaustively rather than discovered on a handset in a plant room.

/**
 * Why a transport is or is not usable right now.
 *
 * `NOT_IMPLEMENTED` is deliberately an ordinary unavailable state rather than a special
 * case. The hardware imager cannot be proved without a Zebra device in hand, so it is
 * declared and reports this until one is (ADR 0004). The app must behave identically
 * whether a transport is missing because the platform lacks it or because we have not
 * built it: that is what makes the native module a drop-in, and it is why no caller is
 * allowed to branch on this field outside a diagnostics screen.
 */
export type TransportAvailability =
  | 'AVAILABLE'
  /** iOS has no trigger imager, and never will. */
  | 'UNSUPPORTED_PLATFORM'
  /** Declared, not yet built. Awaiting a device to prove it against. */
  | 'NOT_IMPLEMENTED'
  /** Right platform, no such hardware — an Android phone rather than a TC-series handset. */
  | 'HARDWARE_ABSENT'
  | 'PERMISSION_DENIED'
  /** Not yet asked for. The shell may prompt.  */
  | 'PERMISSION_PENDING';

export interface ScanSourceStatus {
  readonly transport: ScanTransport;
  readonly availability: TransportAvailability;
  /**
   * Operator-facing explanation, for the diagnostics screen only.
   *
   * Never shown on the scanning screen: an engineer who cannot use the trigger needs the
   * camera, not an explanation of why the trigger is absent.
   */
  readonly detail?: string | undefined;
}

/**
 * What a platform implementation must provide.
 *
 * One shape covers all four: a DataWedge broadcast receiver, an NFC session, a camera
 * frame callback and a text field all deliver scans over time and need tearing down.
 */
export interface ScanSource {
  readonly transport: ScanTransport;
  status(): Promise<ScanSourceStatus>;
  /** Start delivering scans. Resolves to a teardown the caller must run. */
  listen(onScan: (scan: RawScan) => void): Promise<() => void>;
}

/**
 * Preference order, fastest first.
 *
 * A hardware trigger scans around three times faster than a camera, which is the whole
 * reason the Android handsets exist. NFC comes next: a tap is quicker than framing a
 * damaged label, and tags survive plant rooms that printed labels do not. Manual entry is
 * last and is never removed — an engineer with a cracked lens and a painted-over label
 * still has to reach the asset.
 */
export const TRANSPORT_PREFERENCE: readonly ScanTransport[] = [
  'HARDWARE_IMAGER',
  'NFC',
  'CAMERA',
  'MANUAL',
];

/**
 * The scaffold: what the engineer app starts from before it asks the handset anything.
 *
 * Flipping `HARDWARE_IMAGER` to `AVAILABLE` is the entire app-side change when the
 * DataWedge module lands. Nothing else branches on it.
 */
export const DEFAULT_SCAN_SOURCES: readonly ScanSourceStatus[] = [
  {
    transport: 'HARDWARE_IMAGER',
    availability: 'NOT_IMPLEMENTED',
    detail: 'Awaiting a Zebra handset to verify the DataWedge integration against.',
  },
  { transport: 'NFC', availability: 'PERMISSION_PENDING' },
  { transport: 'CAMERA', availability: 'PERMISSION_PENDING' },
  { transport: 'MANUAL', availability: 'AVAILABLE' },
];

/** Transports usable right now, best first. */
export function availableTransports(
  statuses: readonly ScanSourceStatus[],
): ScanTransport[] {
  const usable = new Set(
    statuses
      .filter((status) => status.availability === 'AVAILABLE')
      .map((status) => status.transport),
  );
  return TRANSPORT_PREFERENCE.filter((transport) => usable.has(transport));
}

/**
 * The transport to scan with, or `null` when the handset can do nothing at all.
 *
 * `null` should be unreachable in the app, because manual entry is always available — but
 * returning it is honest, and a screen that renders nothing is better than one that
 * pretends a trigger exists.
 */
export function selectScanTransport(
  statuses: readonly ScanSourceStatus[],
): ScanTransport | null {
  return availableTransports(statuses)[0] ?? null;
}

/**
 * Whether asking the engineer for a permission could unlock something better.
 *
 * Used to decide whether to prompt on opening the scanner. There is no point asking for
 * the camera on a handset whose trigger already works.
 */
export function shouldRequestPermission(
  statuses: readonly ScanSourceStatus[],
  transport: ScanTransport,
): boolean {
  const status = statuses.find((candidate) => candidate.transport === transport);
  if (status?.availability !== 'PERMISSION_PENDING') return false;

  const current = selectScanTransport(statuses);
  if (current === null) return true;

  // Only worth prompting if this transport would be preferred over what we already have.
  return TRANSPORT_PREFERENCE.indexOf(transport) < TRANSPORT_PREFERENCE.indexOf(current);
}

/**
 * Apply a platform answer to the status set.
 *
 * Returns a new set, so the shell can hold it in state without mutating what it was given.
 */
export function withStatus(
  statuses: readonly ScanSourceStatus[],
  status: ScanSourceStatus,
): ScanSourceStatus[] {
  const others = statuses.filter((candidate) => candidate.transport !== status.transport);
  return [...others, status].sort(
    (a, b) =>
      TRANSPORT_PREFERENCE.indexOf(a.transport) - TRANSPORT_PREFERENCE.indexOf(b.transport),
  );
}
