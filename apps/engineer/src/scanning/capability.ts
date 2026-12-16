import { Platform } from 'react-native';
import {
  DEFAULT_SCAN_SOURCES,
  selectScanTransport,
  withStatus,
  type ScanSourceStatus,
  type ScanTransport,
} from '@cafm/domain/scanning';

/**
 * What this build can actually scan with.
 *
 * The domain package decides the preference order and what each availability means; this
 * file only answers the platform questions, because they are the part that cannot be
 * tested without a device. Keeping the two apart is what lets the ordering rules be
 * tested exhaustively on a laptop.
 *
 * Every transport but manual entry reports `NOT_IMPLEMENTED` today, and that is the
 * honest answer rather than a pessimistic one: the native modules are not in this build,
 * so there is nothing to ask permission for. `PERMISSION_PENDING` would be a lie, and a
 * lie that matters — `shouldRequestPermission` would then prompt an engineer for a camera
 * that no screen can open.
 *
 * See docs/decisions/0004-hardware-scanner-support.md.
 */
export function scanSources(): ScanSourceStatus[] {
  let sources = [...DEFAULT_SCAN_SOURCES];

  sources = withStatus(sources, {
    transport: 'HARDWARE_IMAGER',
    availability: Platform.OS === 'android' ? 'NOT_IMPLEMENTED' : 'UNSUPPORTED_PLATFORM',
    detail:
      Platform.OS === 'android'
        ? 'Awaiting a Zebra handset to verify the DataWedge integration against.'
        : 'No trigger imager on this platform. Use the camera or type the reference.',
  });

  sources = withStatus(sources, {
    transport: 'NFC',
    availability: 'NOT_IMPLEMENTED',
    detail: 'No NFC module in this build.',
  });

  sources = withStatus(sources, {
    transport: 'CAMERA',
    availability: 'NOT_IMPLEMENTED',
    detail: 'No camera module in this build.',
  });

  return sources;
}

/** The transport the scanning screen would use, or `null` if the handset can do nothing. */
export function preferredTransport(): ScanTransport | null {
  return selectScanTransport(scanSources());
}

const WORDS: Record<ScanTransport, string> = {
  HARDWARE_IMAGER: 'Trigger',
  NFC: 'Tap',
  CAMERA: 'Camera',
  MANUAL: 'Typed entry',
};

/** How to name a transport to an engineer, who does not care what a transport is. */
export function transportName(transport: ScanTransport): string {
  return WORDS[transport];
}
