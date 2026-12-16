# 1. Expo (React Native) for the engineer app; Next.js for everything else

**Date:** 2026-12-16 · **Status:** Accepted

## Context

Mobile reliability is the product's differentiator. Across 1,589 low-star field service
reviews, reliability is the largest complaint category at 21% and offline/sync the second;
one review-count study found weak offline behaviour in 42 low-star reviews across 7 of 8
competitor apps. The claim we intend to make — *the app cannot lose your work* — is
therefore the claim the whole positioning rests on.

The choice was a PWA (one codebase, no app review, instant updates) against Expo/React
Native (app store presence, native capability, more cost).

## Decision

The **engineer app is Expo/React Native**. The office, dispatch board and client portal
stay **Next.js**. Shared domain logic lives in `packages/domain` as TypeScript source and
is compiled by each app's own toolchain.

## Why

On iOS a PWA cannot deliver what we are promising:

- **No Background Sync on WebKit.** Uploads progress only while the app is foregrounded. An
  engineer who finishes in a basement plant room and pockets the phone leaves their photos
  in IndexedDB until they next open the app.
- **Storage eviction.** Safari evicts IndexedDB after periods of non-use. Installed PWAs get
  more protection, but not a guarantee — and the thing waiting to upload may be a statutory
  certificate.
- **No background location.** We are positioning as hardware-optional: phone GPS instead of
  bundled telematics. Travel-start and arrival timestamps, live ETA and travel costed apart
  from site time all need location while backgrounded.
- **No Web NFC on iOS.** QR codes get greasy, scratched and painted over in plant rooms; NFC
  tags survive. Native is the only route to NFC on iPhone.

Commercially: every competitor is in the app stores, and in a side-by-side evaluation "add
this to your home screen" reads as the cheaper product. Rolling out to 40 engineers via MDM
is routine; talking 40 non-technical engineers through Safari's share sheet is not.

## Cost and mitigation

Roughly 3–4 weeks more in Phase 2, plus app store overhead. EAS Update gives OTA JavaScript
updates without review cycles, keeping release cadence close to web.

The sync engine is written as a **platform-agnostic TypeScript package with a storage
adapter interface**, so the shell is a replaceable decision rather than an architectural
one. If WebKit ships Background Sync, revisiting this is cheap.

## Consequences

- `packages/domain` must stay free of Prisma, `fetch` and ambient clock reads, because the
  Expo app compiles it too.
- The mobile app never reaches the database. It talks to the web app's API, which keeps the
  authorisation boundary in one place.
- Device capability becomes a thing we test: see the Phase 2 exit criterion.

## Revisit if

EntireFM's engineers turn out to be entirely on Android. Chrome has Background Sync and
Web NFC, and a PWA would then be sufficient. Worth confirming before Phase 2 starts.
