# 4. Build for hardware barcode scanners, and treat identity as a table

**Date:** 2026-12-16 · **Status:** Accepted

## Context

The engineer app ships on both iOS and Android (ADR 0001). The platforms are not
equivalent for this product, and the asymmetry decides what gets built:

- **iOS is the better platform to build on.** One camera stack, so compliance photography
  behaves the same on every device; a small test matrix; fast storage on even cheap
  hardware; high OS-version adoption; Secure Enclave for the site access codes and
  keyholder details an engineer's device will hold.
- **Android is the platform a commercial CAFM product has to win on.** There is no rugged
  iPhone. Zebra, Honeywell, Samsung XCover and CAT are all Android, all IP68, and all have
  swappable batteries — which matters on a twelve-hour shift in a cold plant room. Android
  is also where background sync can be made to *finish*: `WorkManager` and foreground
  services will complete an upload, where iOS `BGTaskScheduler` is opportunistic and may
  simply never run.

The decisive capability is the **hardware trigger**. A Zebra imager scans roughly three
times faster than a camera. On a 200-asset condition survey that is the difference between
an afternoon and a day, and asset surveys are a billable product, not a convenience.

## Decision

**Hardware scanner support is designed in from the start, not added when a customer asks.**

Three consequences, in order of how expensive they are to retrofit:

1. **Asset identity becomes its own table.** `AssetIdentifier` holds every scannable code
   for an asset, with a `normalisedValue` column that is the only thing a scan is matched
   against. `Asset.assetTag` and `Asset.qrToken` remain the canonical tag and token for
   display and for printing labels; the table is the lookup surface.
2. **Decoding lives in `packages/domain/src/scanning.ts`,** pure and transport-agnostic.
   The app must never branch on whether a scan came from an imager, a camera, an NFC tap
   or a keyboard.
3. **The DataWedge integration is an Expo config plugin,** Android-only, degrading silently
   to the camera everywhere else. The plugin itself is **deferred until a Zebra handset is
   available to prove it against**; the seam it plugs into is built now (see below).

## Why a table rather than columns

A hardware imager reads whatever is physically stuck to the plant, which is rarely our own
QR. On real plant you find a Code 39 tag from the client's previous CAFM, a manufacturer's
GS1 DataMatrix, a painted-over QR and an NFC disc somebody added later — often several on
one AHU. Resolution has to be a single indexed lookup from "this string came off a
scanner" to "this asset", whatever was read.

With identity spread across `assetTag`, `qrToken` and `serialNumber` that is three queries
with three different uniqueness rules, one of which (`serialNumber`) has none. The
engineer waits on each round trip, in a basement, on one bar.

## Why resolution does not return one asset

`resolveScan` returns a discriminated union, and the cases are the point:

- **`AMBIGUOUS`** — several assets, legitimately. A GTIN names a *model*: fifty identical
  fan-coil units share one. The honest response is to ask which, not to pick the first row
  and send an engineer to the wrong floor.
- **`CONFLICT`** — several assets through an identifier that is supposed to name one. That
  is broken data and is reported as such rather than as a question.
- **`RESOLVED` via a retired label** — the tag was painted over or replaced. Better than
  "no such asset", and it is how bad labelling gets found.

Which kinds name one unit is declared once, in `IDENTIFIES_ONE_ASSET`, and both the
resolver and `addAssetIdentifier` read it from there.

Passing the attended site to `resolveScan` is what makes ambiguity rare rather than
constant: fifty units share a product code across the portfolio, but only two or three sit
on any one site.

## The capability scaffold, and why it ships before the module

`DEFAULT_SCAN_SOURCES` declares all four transports and marks the hardware imager
`NOT_IMPLEMENTED`. The shell asks which transports are usable and takes the best one;
`TRANSPORT_PREFERENCE` puts the trigger first, then NFC, then the camera, with manual entry
last and never removed.

The property that makes this a scaffold rather than a placeholder: **`NOT_IMPLEMENTED` is
an ordinary unavailable state, indistinguishable from `UNSUPPORTED_PLATFORM` to every
caller outside a diagnostics screen.** Three tests assert exactly that, and they fail if
the distinction ever leaks into behaviour. The whole app-side change when a device arrives
is flipping one status to `AVAILABLE`.

Deferring the module costs nothing architecturally and avoids the worse outcome: a native
integration written against documentation, merged unproven, and discovered to be wrong on
the day it is first demonstrated on a customer's handset.

## Cost

Three to four days for the DataWedge config plugin, Android only, once a device exists. The identifier model and
the decoder were built with Phase 2's foundations and cost little extra there.

The decoder earns its keep on the quirks, which are not optional: DataWedge appends a
terminator; AIM symbology prefixes are prepended under some profiles and sent
out-of-band under others; GS1 element strings arrive both FNC1-delimited and with the
brackets printed literally into a Code 128; Code 39 carries only upper case, so a tag
recorded as `ahu-01` comes back `AHU-01`. Each of those is the difference between scanning
working in a demo and scanning working on a label printed in 2011.

## Consequences

- `normalisedValue` is written by `normaliseIdentifier` and never by hand. A hand-written
  one is a scan that silently never matches.
- Separators are deliberately **not** folded: `AHU-01` and `AHU01` stay distinct. Merging
  them is convenient and would eventually put an engineer in front of the wrong unit. Where
  a client's labelling genuinely varies, record both.
- The DataWedge plugin cannot be verified in CI or in this container. It needs a real
  TC-series device, so it is declared and deferred rather than written blind.
- The app-side half of that scaffold is `apps/engineer/src/scanning/capability.ts`: it
  answers only the platform questions and leaves the preference order to the domain
  package, which is why the ordering can be tested exhaustively without a handset. Every
  transport but typed entry reports `NOT_IMPLEMENTED` in this build, which is the honest
  answer — `PERMISSION_PENDING` would make `shouldRequestPermission` prompt an engineer
  for a camera that no screen can open. Flipping `HARDWARE_IMAGER` to `AVAILABLE` there,
  once a device proves the broadcast receiver, is the whole app-side change.
- `packages/domain` must not use `URL`. React Native's implementation is incomplete —
  `searchParams` in particular — so URL parsing in the decoder is done by hand. This
  package's `tsconfig` deliberately carries no DOM lib, which is what caught it; check with
  `npm run typecheck` (all workspaces) rather than `tsc -p apps/web`, which would not have.
- iOS is the reference platform for polish, Android for constraints: if the sync engine
  works inside iOS's background limits and the UI works on a five-year-old Samsung, it
  works everywhere.

## Revisit if

Asset surveys turn out not to be something customers buy, in which case the Android-only
plugin is carrying weight it has not earned. The identifier table stays regardless — it is
what makes any scanning work at all.
