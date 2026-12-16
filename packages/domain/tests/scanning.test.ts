import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SCAN_SOURCES,
  IDENTIFIER_KINDS,
  IDENTIFIES_ONE_ASSET,
  TRANSPORT_PREFERENCE,
  availableTransports,
  decodeScan,
  isPlausibleIdentifier,
  normaliseIdentifier,
  selectScanTransport,
  shouldRequestPermission,
  withStatus,
  type CandidateSource,
  type IdentifierKind,
  type RawScan,
  type ScanSourceStatus,
  type ScanTransport,
  type TransportAvailability,
} from '../src/scanning.js';

/**
 * Every case here is something a real scanner does. The GS1 strings are the shapes that
 * come off manufacturer plates; the terminators and AIM prefixes are what Zebra DataWedge
 * emits under its stock profiles.
 */

function imager(data: string, symbology?: string): RawScan {
  return { data, transport: 'HARDWARE_IMAGER', ...(symbology === undefined ? {} : { symbology }) };
}

function keys(scan: RawScan): string[] {
  return decodeScan(scan).candidates.map((candidate) => candidate.key);
}

function candidateFor(scan: RawScan, kind: IdentifierKind | null) {
  return decodeScan(scan).candidates.find((candidate) => candidate.kind === kind);
}

function candidateFrom(scan: RawScan, source: CandidateSource) {
  return decodeScan(scan).candidates.find((candidate) => candidate.source === source);
}

describe('normaliseIdentifier', () => {
  it('folds case, because 1D symbologies carry only upper case', () => {
    expect(normaliseIdentifier('ahu-01')).toBe('AHU-01');
    expect(normaliseIdentifier('AHU-01')).toBe('AHU-01');
  });

  it('collapses and trims whitespace', () => {
    expect(normaliseIdentifier('  AHU   01 ')).toBe('AHU 01');
  });

  it('keeps separators, so distinct plant stays distinct', () => {
    // Folding these together would be convenient and would eventually put an engineer in
    // front of the wrong unit.
    expect(normaliseIdentifier('AHU-01')).not.toBe(normaliseIdentifier('AHU01'));
  });

  it('strips control characters a misconfigured Code 39 profile emits', () => {
    expect(normaliseIdentifier('AHU\u0001-01\u0000')).toBe('AHU-01');
  });

  it('is idempotent', () => {
    for (const value of ['ahu-01', '  a b  ', 'X\u0001Y', '(01)05012345678900']) {
      expect(normaliseIdentifier(normaliseIdentifier(value))).toBe(normaliseIdentifier(value));
    }
  });
});

describe('decodeScan — cleaning', () => {
  it('strips the CR terminator DataWedge appends', () => {
    expect(decodeScan(imager('AHU-01\r')).value).toBe('AHU-01');
    expect(decodeScan(imager('AHU-01\r\n')).value).toBe('AHU-01');
    expect(decodeScan(imager('AHU-01\t')).value).toBe('AHU-01');
  });

  it('strips an inline AIM prefix and reports it as the symbology', () => {
    const decoded = decodeScan(imager(']Q3AHU-01'));
    expect(decoded.value).toBe('AHU-01');
    expect(decoded.symbology).toBe(']Q3');
  });

  it('prefers a symbology the device reported out-of-band', () => {
    // DataWedge can send the symbology as its own intent extra rather than prepending it.
    expect(decodeScan(imager('AHU-01', 'LABEL-TYPE-CODE39')).symbology).toBe('LABEL-TYPE-CODE39');
  });

  it('reports no symbology when none was given', () => {
    expect(decodeScan(imager('AHU-01')).symbology).toBeNull();
  });

  it('does not mistake a leading bracket or digit for an AIM prefix', () => {
    expect(decodeScan(imager('A1-PANEL')).value).toBe('A1-PANEL');
    expect(decodeScan(imager(']ZZ')).value).toBe(']ZZ');
  });

  it('carries the transport through untouched', () => {
    const transports: ScanTransport[] = ['HARDWARE_IMAGER', 'CAMERA', 'NFC', 'MANUAL'];
    for (const transport of transports) {
      expect(decodeScan({ data: 'AHU-01', transport }).transport).toBe(transport);
    }
  });
});

describe('decodeScan — plain tags', () => {
  it('yields the whole payload as an unqualified candidate', () => {
    const decoded = decodeScan(imager('AHU-01'));
    expect(decoded.candidates).toEqual([{ key: 'AHU-01', kind: null, source: 'WHOLE' }]);
  });

  it('yields nothing for an empty scan', () => {
    expect(decodeScan(imager('')).candidates).toEqual([]);
    expect(decodeScan(imager('\r\n')).candidates).toEqual([]);
  });

  it('does not treat a plain numeric barcode as GS1 data', () => {
    // A bare EAN-13 begins with digits but carries no AI. It must stay a whole-payload
    // candidate rather than being read as AI 50 with a truncated body.
    const decoded = decodeScan(imager('5012345678900'));
    expect(decoded.candidates).toEqual([
      { key: '5012345678900', kind: null, source: 'WHOLE' },
    ]);
  });
});

describe('decodeScan — URLs', () => {
  it('extracts the token from our own QR URL', () => {
    const decoded = decodeScan(imager('https://app.entirefm.co.uk/a/7f3kq9'));
    expect(decoded.candidates[0]).toEqual({ key: '7F3KQ9', kind: 'QR_TOKEN', source: 'URL_PATH' });
  });

  it('extracts a token from the query-string form', () => {
    // The path segment is a candidate too (`SCAN` here) and simply fails to resolve. The
    // alternative is knowing the deployment's URL shape, which a pure package cannot.
    expect(candidateFrom(imager('https://example.test/scan?t=7f3kq9'), 'URL_QUERY')?.key)
      .toBe('7F3KQ9');
    expect(candidateFrom(imager('https://example.test/scan?token=abc123'), 'URL_QUERY')?.key)
      .toBe('ABC123');
  });

  it('accepts any host, because a tenant may use its own domain', () => {
    // The token only ever matches our own token column, so an unrelated URL simply fails
    // to resolve. Pinning a hostname here would break the first vanity domain.
    expect(candidateFor(imager('https://plant.acme-fm.com/a/zz99'), 'QR_TOKEN')?.key).toBe('ZZ99');
  });

  it('keeps the whole URL as a fallback candidate', () => {
    // Some clients record the full URL as the asset tag in their own system.
    expect(keys(imager('https://example.test/a/zz99'))).toContain('HTTPS://EXAMPLE.TEST/A/ZZ99');
  });

  it('percent-decodes a path segment', () => {
    expect(candidateFor(imager('https://example.test/a/AHU%2D01'), 'QR_TOKEN')?.key).toBe('AHU-01');
  });

  it('survives a lone percent that is not an escape', () => {
    expect(candidateFor(imager('https://example.test/a/50%'), 'QR_TOKEN')?.key).toBe('50%');
  });

  it('ignores a trailing slash rather than yielding an empty token', () => {
    const decoded = decodeScan(imager('https://example.test/a/zz99/'));
    expect(candidateFor(imager('https://example.test/a/zz99/'), 'QR_TOKEN')?.key).toBe('ZZ99');
    expect(decoded.candidates.every((candidate) => candidate.key.length > 0)).toBe(true);
  });

  it('yields no token for a bare origin', () => {
    expect(candidateFor(imager('https://example.test'), 'QR_TOKEN')).toBeUndefined();
  });

  it('is not fooled by a tag that merely contains a colon', () => {
    expect(keys(imager('PLANT:AHU:01'))).toEqual(['PLANT:AHU:01']);
  });
});

describe('decodeScan — GS1 bracketed form', () => {
  it('reads a serial and a product code, serial first', () => {
    const decoded = decodeScan(imager('(01)05012345678900(21)SN-0042'));
    expect(decoded.candidates).toEqual([
      { key: 'SN-0042', kind: 'SERIAL', source: 'GS1_AI_21' },
      { key: '05012345678900', kind: 'GTIN', source: 'GS1_AI_01' },
      { key: '(01)05012345678900(21)SN-0042', kind: null, source: 'WHOLE' },
    ]);
  });

  it('reads a GIAI as a unit-identifying barcode', () => {
    // 8004 is the one GS1 AI that names an individual asset outright.
    expect(candidateFor(imager('(8004)5012345ASSET42'), 'BARCODE')?.key).toBe('5012345ASSET42');
  });

  it('orders a GIAI ahead of the product code', () => {
    const decoded = decodeScan(imager('(01)05012345678900(8004)5012345ASSET42'));
    const kinds = decoded.candidates.map((candidate) => candidate.kind);
    expect(kinds.indexOf('BARCODE')).toBeLessThan(kinds.indexOf('GTIN'));
  });

  it('ignores AIs it has no use for', () => {
    const decoded = decodeScan(imager('(01)05012345678900(17)271231(21)SN1'));
    expect(decoded.candidates.map((candidate) => candidate.kind)).toEqual([
      'SERIAL',
      'GTIN',
      null,
    ]);
  });

  it('declines a string that is only partly bracketed', () => {
    // Trailing text outside the bracketed runs means this is not a GS1 string.
    const decoded = decodeScan(imager('(01)05012345678900 SPARE'));
    expect(decoded.candidates).toEqual([
      { key: '(01)05012345678900 SPARE', kind: null, source: 'WHOLE' },
    ]);
  });
});

describe('decodeScan — GS1 wire form', () => {
  const GS = '\u001d';

  it('reads fixed-length and variable-length elements', () => {
    const decoded = decodeScan(imager(`0105012345678900${GS}21SN-0042`));
    expect(decoded.candidates).toEqual([
      { key: 'SN-0042', kind: 'SERIAL', source: 'GS1_AI_21' },
      { key: '05012345678900', kind: 'GTIN', source: 'GS1_AI_01' },
      { key: '010501234567890021SN-0042', kind: null, source: 'WHOLE' },
    ]);
  });

  it('does not need a separator after a fixed-length element', () => {
    // AI 01 is always 14 digits, so the serial may follow immediately.
    expect(candidateFor(imager('010501234567890021SN-0042'), 'SERIAL')?.key).toBe('SN-0042');
  });

  it('runs a variable-length element to the end of the string', () => {
    expect(candidateFor(imager('21SN-0042'), 'SERIAL')?.key).toBe('SN-0042');
  });

  it('tolerates a leading FNC1', () => {
    expect(candidateFor(imager(`${GS}0105012345678900`), 'GTIN')?.key).toBe('05012345678900');
  });

  it('declines rather than truncating when a fixed-length element is short', () => {
    // Silently accepting a short GTIN would return a plausible but wrong product code.
    const decoded = decodeScan(imager('010501234'));
    expect(decoded.candidates).toEqual([{ key: '010501234', kind: null, source: 'WHOLE' }]);
  });

  it('declines on an AI it does not recognise, rather than assuming a length', () => {
    const decoded = decodeScan(imager('9912345'));
    expect(decoded.candidates).toEqual([{ key: '9912345', kind: null, source: 'WHOLE' }]);
  });

  it('declines on an empty element', () => {
    expect(decodeScan(imager(`21${GS}`)).candidates.every((c) => c.kind === null)).toBe(true);
  });

  it('keeps the first occurrence when an AI repeats', () => {
    expect(candidateFor(imager(`21FIRST${GS}21SECOND`), 'SERIAL')?.key).toBe('FIRST');
  });
});

describe('decodeScan — candidate hygiene', () => {
  it('never yields an empty key', () => {
    const inputs = ['', '\r', '   ', 'https://example.test/', '(01)', `21${'\u001d'}`];
    for (const input of inputs) {
      expect(decodeScan(imager(input)).candidates.every((c) => c.key.length > 0)).toBe(true);
    }
  });

  it('collapses candidates that would issue the same lookup', () => {
    const decoded = decodeScan(imager('https://example.test/a/zz99?t=zz99'));
    const signatures = decoded.candidates.map((c) => `${c.kind ?? '*'}:${c.key}`);
    expect(new Set(signatures).size).toBe(signatures.length);
  });

  it('keeps a qualified and an unqualified reading of the same key apart', () => {
    // A bare 14-digit string could be a product code or a tag recorded verbatim; both
    // readings are worth trying.
    const decoded = decodeScan(imager('(01)05012345678900'));
    expect(decoded.candidates).toHaveLength(2);
    expect(decoded.candidates.map((c) => c.kind)).toEqual(['GTIN', null]);
  });

  it('returns candidates in most-specific-first order', () => {
    const decoded = decodeScan(imager('https://example.test/a/zz99'));
    expect(decoded.candidates[0]?.kind).toBe('QR_TOKEN');
    expect(decoded.candidates.at(-1)?.kind).toBeNull();
  });
});

describe('IDENTIFIES_ONE_ASSET', () => {
  it('covers every kind', () => {
    for (const kind of IDENTIFIER_KINDS) {
      expect(IDENTIFIES_ONE_ASSET[kind], kind).toBeTypeOf('boolean');
    }
    expect(Object.keys(IDENTIFIES_ONE_ASSET)).toHaveLength(IDENTIFIER_KINDS.length);
  });

  it('treats product and manufacturer codes as ambiguous', () => {
    // Fifty identical fan-coil units share one GTIN, and two makers can both issue 000123.
    expect(IDENTIFIES_ONE_ASSET.GTIN).toBe(false);
    expect(IDENTIFIES_ONE_ASSET.SERIAL).toBe(false);
  });

  it('treats our own and the client\'s tags as naming one unit', () => {
    expect(IDENTIFIES_ONE_ASSET.QR_TOKEN).toBe(true);
    expect(IDENTIFIES_ONE_ASSET.CLIENT_TAG).toBe(true);
    expect(IDENTIFIES_ONE_ASSET.NFC_TAG).toBe(true);
    expect(IDENTIFIES_ONE_ASSET.RFID_EPC).toBe(true);
    expect(IDENTIFIES_ONE_ASSET.BARCODE).toBe(true);
  });
});

describe('isPlausibleIdentifier', () => {
  it('rejects a misread too short to mean anything', () => {
    expect(isPlausibleIdentifier('A')).toBe(false);
    expect(isPlausibleIdentifier('AB')).toBe(false);
    expect(isPlausibleIdentifier('')).toBe(false);
    expect(isPlausibleIdentifier('  ')).toBe(false);
  });

  it('accepts a short but real tag', () => {
    expect(isPlausibleIdentifier('L-1')).toBe(true);
  });

  it('rejects something longer than any printed identifier', () => {
    expect(isPlausibleIdentifier('X'.repeat(129))).toBe(false);
    expect(isPlausibleIdentifier('X'.repeat(128))).toBe(true);
  });
});

describe('scan source capability', () => {
  const status = (
    transport: ScanTransport,
    availability: TransportAvailability,
  ): ScanSourceStatus => ({ transport, availability });

  const all = (availability: TransportAvailability): ScanSourceStatus[] =>
    TRANSPORT_PREFERENCE.map((transport) => status(transport, availability));

  it('prefers the hardware trigger when it is there', () => {
    // Roughly three times faster than the camera, which is why the handsets exist.
    expect(selectScanTransport(all('AVAILABLE'))).toBe('HARDWARE_IMAGER');
  });

  it('falls back through NFC to the camera', () => {
    const statuses = [
      status('HARDWARE_IMAGER', 'UNSUPPORTED_PLATFORM'),
      status('NFC', 'AVAILABLE'),
      status('CAMERA', 'AVAILABLE'),
      status('MANUAL', 'AVAILABLE'),
    ];
    expect(selectScanTransport(statuses)).toBe('NFC');

    const noNfc = withStatus(statuses, status('NFC', 'HARDWARE_ABSENT'));
    expect(selectScanTransport(noNfc)).toBe('CAMERA');
  });

  it('leaves manual entry when nothing else works', () => {
    // A cracked lens and a painted-over label still has to reach the asset.
    const statuses = [
      status('HARDWARE_IMAGER', 'UNSUPPORTED_PLATFORM'),
      status('NFC', 'HARDWARE_ABSENT'),
      status('CAMERA', 'PERMISSION_DENIED'),
      status('MANUAL', 'AVAILABLE'),
    ];
    expect(selectScanTransport(statuses)).toBe('MANUAL');
    expect(availableTransports(statuses)).toEqual(['MANUAL']);
  });

  it('reports nothing rather than pretending, when the handset can do nothing', () => {
    expect(selectScanTransport(all('PERMISSION_DENIED'))).toBeNull();
    expect(selectScanTransport([])).toBeNull();
  });

  it('orders available transports by preference, not by input order', () => {
    const shuffled = [
      status('MANUAL', 'AVAILABLE'),
      status('CAMERA', 'AVAILABLE'),
      status('HARDWARE_IMAGER', 'AVAILABLE'),
    ];
    expect(availableTransports(shuffled)).toEqual(['HARDWARE_IMAGER', 'CAMERA', 'MANUAL']);
  });

  /**
   * The property that makes the native module a drop-in: an unbuilt transport and an
   * impossible one must be indistinguishable to every caller outside diagnostics.
   */
  it('treats NOT_IMPLEMENTED exactly like UNSUPPORTED_PLATFORM', () => {
    const unbuilt = [
      status('HARDWARE_IMAGER', 'NOT_IMPLEMENTED'),
      status('CAMERA', 'AVAILABLE'),
      status('MANUAL', 'AVAILABLE'),
    ];
    const impossible = [
      status('HARDWARE_IMAGER', 'UNSUPPORTED_PLATFORM'),
      status('CAMERA', 'AVAILABLE'),
      status('MANUAL', 'AVAILABLE'),
    ];

    expect(selectScanTransport(unbuilt)).toBe(selectScanTransport(impossible));
    expect(availableTransports(unbuilt)).toEqual(availableTransports(impossible));
    expect(shouldRequestPermission(unbuilt, 'CAMERA'))
      .toBe(shouldRequestPermission(impossible, 'CAMERA'));
  });

  it('becomes the preferred transport the moment the module lands', () => {
    // The entire app-side change when a Zebra device is available to test against.
    const before = DEFAULT_SCAN_SOURCES;
    const after = withStatus(before, status('HARDWARE_IMAGER', 'AVAILABLE'));
    expect(selectScanTransport(after)).toBe('HARDWARE_IMAGER');
  });
});

describe('DEFAULT_SCAN_SOURCES', () => {
  it('declares the hardware imager as unbuilt, not as absent', () => {
    // It is deferred pending a device to prove it against, and the status says so rather
    // than quietly claiming the platform cannot do it.
    const imager = DEFAULT_SCAN_SOURCES.find((s) => s.transport === 'HARDWARE_IMAGER');
    expect(imager?.availability).toBe('NOT_IMPLEMENTED');
    expect(imager?.detail).toMatch(/zebra/i);
  });

  it('can always fall back to manual entry before any permission is granted', () => {
    expect(selectScanTransport(DEFAULT_SCAN_SOURCES)).toBe('MANUAL');
  });

  it('covers every transport, so none is silently forgotten', () => {
    expect(DEFAULT_SCAN_SOURCES.map((s) => s.transport).sort())
      .toEqual([...TRANSPORT_PREFERENCE].sort());
  });
});

describe('shouldRequestPermission', () => {
  it('prompts for the camera when nothing better is available', () => {
    expect(shouldRequestPermission(DEFAULT_SCAN_SOURCES, 'CAMERA')).toBe(true);
  });

  it('does not prompt for the camera when the trigger already works', () => {
    // No point interrupting an engineer for a permission that would not be used.
    const withTrigger = withStatus(
      DEFAULT_SCAN_SOURCES,
      { transport: 'HARDWARE_IMAGER', availability: 'AVAILABLE' },
    );
    expect(shouldRequestPermission(withTrigger, 'CAMERA')).toBe(false);
  });

  it('does not prompt for something already decided', () => {
    const denied = withStatus(
      DEFAULT_SCAN_SOURCES,
      { transport: 'CAMERA', availability: 'PERMISSION_DENIED' },
    );
    expect(shouldRequestPermission(denied, 'CAMERA')).toBe(false);
  });

  it('does not prompt for an unknown transport', () => {
    expect(shouldRequestPermission([], 'CAMERA')).toBe(false);
  });
});
