# CAFM — working rules

Compliance-grade CAFM for UK FM contractors. Multi-tenant from the first commit: EntireFM
is the first tenant, not the only one. See `docs/EntireCAFM-v2-blueprint.md` for the market
analysis and phase plan, and `docs/architecture.md` for how the pieces fit.

## Non-negotiables

These are the rules that are expensive to retrofit. Break one and the review stops there.

1. **Every tenant-owned table carries `orgId`**, and its primary lookup index leads with
   `orgId`. No exceptions, including new join tables.
2. **Nothing that serves a request touches `adminDb`.** Request paths go through
   `requireContext(permission, fn)` in `src/server/auth.ts`, which resolves the membership,
   checks the permission and hands back a tenant-pinned client. `adminDb` bypasses
   row-level security and is for migrations, seeding and platform administration only.
3. **Authentication is not authorisation.** `if (!session) return 401` is never sufficient.
   Name the permission. New capability → add a `Permission` in `src/server/permissions.ts`
   and grant it per role, rather than widening an existing one.
   Authentication itself is `src/server/auth/`: an opaque token, stored as a SHA-256, read
   back on every request so that revocation is immediate. Never a JWT — see
   `docs/decisions/0007-sessions-are-rows-not-tokens.md`. `credential` and `session` are
   the two tables the runtime role is granted *nothing* on, not even SELECT, because a
   policy cannot protect the lookup that establishes the tenant.
4. **Money is `Decimal(12,2)`.** Never `Float`, never a JS number. Use `src/domain/money.ts`;
   round once per line, half-up, before VAT. `net + vat === gross` must hold exactly.
5. **Work is Job → Visit → Task → Evidence.** A job is the commercial unit; a visit is one
   attendance. Never add a second engineer or a second date to a job — add a visit.
   Job timestamps are *derived*: `attendedAt` comes from the first visit to reach site and
   `fixedAt` from the visit that fixed it. Never write them directly.
6. **SLA arithmetic runs on coverage minutes, not wall-clock.** Always via
   `packages/domain/src/coverage.ts`, always with the contract's calendar and clock-stops.
   Stored deadlines are derived: anything that changes priority, contract or a clock-stop
   must call `recomputeSlaTargets`.
7. **Dates that are dates stay dates.** PPM due dates are `yyyy-mm-dd`, never timestamps.
   SLA instants are timestamps. Do not mix them.
8. **`audit_event` is append-only.** The runtime role has no UPDATE or DELETE on it, so a
   migration is the only way to change that — which is the point.
9. **Never transcribe SFG20 content.** It is licensed and arrives through the Facilities-iQ
   sync as a versioned `MaintenanceRegime`. In-house regimes may cite public standards
   (BS 5839-1, L8 ACoP, LOLER) by reference.
10. **Archive, don't delete,** anything a client or auditor could later ask for: set
    `archivedAt`.
11. **A scan is matched on `AssetIdentifier.normalisedValue`, written by
    `normaliseIdentifier`** in `packages/domain/src/scanning.ts` — never by hand, and never
    against `assetTag` or `qrToken` directly. A hand-written normalised value is a scan
    that silently never matches. See `docs/decisions/0004-hardware-scanner-support.md`.
12. **Anything a device can send is idempotent on the mutation id.** Sync delivery is
    at-least-once by construction: a handset can be killed after the server commits and
    before it records that it did, so it re-sends. A handler that is not idempotent will
    duplicate an engineer's work, and the duplicate will be a certificate or a charge.
    See `docs/decisions/0005-offline-sync.md`.

## Design

The office application is light, quiet and set in Work Sans at 200/300 only. The rules and
the reasoning are in `docs/decisions/0003-design-language.md`; the tokens are in
`apps/web/src/app/globals.css` and nothing may invent a colour outside them.

In practice: white cards on a near-white canvas, separated by 1px hairlines and never by a
shadow; `--radius-card` on cards, fully rounded controls; one orange accent, for the
primary action, the current section and links, and nothing else. There is no bold — a
`font-semibold` will render at 400, which is the point. Use the `.label` class for the
small tracked label above a value, and `.data` for references, counts and timestamps.

## Layout

```
apps/web/prisma/schema.prisma   the domain model; read this first
apps/web/prisma/migrations/     includes the hand-written row-level-security migration
apps/web/src/server/db.ts       adminDb (bypasses RLS) and withTenant (does not)
apps/web/src/server/auth.ts     the authorisation boundary — the only way in
apps/web/src/server/auth/       who you are: passwords, sessions, signing in
apps/web/src/server/auth/administration.ts  identity as an administrator touches it
apps/web/src/server/audit.ts    append-only audit events
apps/web/src/server/references.ts  reference numbers, from a counter not count(*)
apps/web/src/server/services/   jobs, visits, tasks, forms, evidence, SLA, scan resolution
apps/web/src/server/services/people.ts  roles, access, passwords, signing a handset out
apps/web/src/server/sync/       what a handset may push, and applying it exactly once
apps/web/src/server/storage/    where evidence bytes live; the key is ours, never theirs
apps/web/src/app/api/sync/      POST /api/sync and /api/sync/uploads, for the engineer app
apps/web/src/app/api/evidence/[id]/  the bytes back out, behind evidence.read
apps/web/src/app/api/auth/device/  where a handset gets its bearer token
apps/web/src/server/queries/    read models for the office; DTOs, never Prisma rows
apps/web/src/server/queries/handset.ts  what a handset may read, and its scope
apps/web/src/server/queries/evidence.ts  which photographs a membership may reach
apps/web/src/server/queries/people.ts  one person's record, devices and credential state
apps/web/src/app/(app)/         the office screens, server-rendered
apps/web/src/app/(app)/settings/people/[id]/  one colleague's role, password and devices
apps/web/src/components/        the shared visual vocabulary
apps/web/tests/integration/     tenant isolation and the work model, against real Postgres
packages/domain/src/money.ts      Decimal money, VAT, margin
packages/domain/src/coverage.ts   coverage calendars, SLA clock, clock-stops
packages/domain/src/ppm.ts        maintenance recurrence and compliance state
packages/domain/src/costing.ts    cost lines and job margin
packages/domain/src/permissions.ts  roles → permissions
packages/domain/src/scanning.ts   decoding scans, and which scan sources a handset has
packages/domain/src/geo.ts         distance, and what an arrival position is worth
packages/domain/src/signature.ts  points in, a PNG out; and the floor on what counts
packages/domain/src/deflate.ts    enough DEFLATE to write that PNG, and nothing more
packages/domain/tests/            pure-function tests; exhaustive by design
packages/sync/src/engine.ts       the offline outbox: ordered streams, backoff, parking
packages/sync/src/types.ts        the storage and transport seams the app implements
packages/sync/src/mirror.ts       the local mirror of records the server owns
packages/domain/src/handset.ts    the handset wire contract, compiled by both ends
packages/domain/src/handset-intent.ts  unsent work, laid over a mirrored visit
packages/sync/tests/offline-job.test.ts  the Phase 2 exit criterion, as a test
apps/engineer/app/              the handset screens (expo-router)
apps/engineer/app/visit/[id].tsx  one attendance: tasks, plant, and the buttons
apps/engineer/app/camera.tsx    the viewfinder, and the caption before it is queued
apps/engineer/app/sign/[id].tsx  the pad, handed to the client, and who they are
apps/engineer/src/sync/         the SQLite queue, the HTTP transport and the file sender
apps/engineer/src/work/         the pull, the mirror, and what an engineer can record
apps/engineer/src/work/evidence.ts  photos and signatures: on disk until the server has them
apps/engineer/src/work/location.ts  where the handset is, if it can say so in six seconds
apps/engineer/src/auth/         the keychain: device id, session token, handover
apps/engineer/src/scanning/     which transports this build actually has
apps/engineer/src/theme.ts      generated from the web tokens — edit globals.css, not this
```

Relative imports carry **no file extension**, everywhere — `from './db'`, not `'./db.js'`.
Neither Turbopack nor Metro rewrites `.js` to `.ts`, so an extension that typechecks will
still fail a build: the web one in `apps/web`, the handset one in `packages/domain` and
`packages/sync`, which Metro bundles from source. Every tsconfig here sets
`moduleResolution: "bundler"`, which is the declaration that something always bundles
these files and nothing runs them as plain Node ESM — so the extension buys nothing and
costs a bundler.

An arrival position **corroborates an attendance and never gates one**. The handset sends
a fix where it can get one in a few seconds; `transitionVisit` stores it on the first
arrival only; `corroborateArrival` in `packages/domain/src/geo.ts` is the single place that
says what it is worth, and it is an interval judgement — a fix 600 m out with ±800 m of
claimed accuracy reads as uncertain, not as away. Nothing is conditional on any of it: no
arrival is refused, no SLA moves, no engineer is flagged. GPS fails in exactly the places
this business works, site coordinates are geocoded from addresses and frequently wrong, and
an arrival button that can refuse is one an engineer learns to press in the car park — where
the sky is, and where they are not. Accuracy is stored because a distance is unreadable
without it, and `arrivalMocked` is recorded rather than acted on, with null meaning "the
device never said" rather than "genuine". The engineer is shown what was recorded about
them, on the visit screen, in plain words. See
`docs/decisions/0008-arrival-location-corroborates.md`.

A signature is rasterised **on the device, by a pure function**, rather than captured
from the screen. `signaturePng` takes the points and returns PNG bytes, so the artefact an
auditor opens is identical whatever phone produced it, and every pixel of it is testable
without one — which is the only reason the alternative was not taken, since a screen
capture is three lines and a native module. `deflate.ts` exists for the same reason and is
held to the same bar: `tests/deflate.test.ts` hands everything it produces to `node:zlib`
and requires the bytes back, and `tests/signature.test.ts` decodes the PNG it writes,
CRCs included. Both test files are typechecked by `tsconfig.tests.json`, which is the only
place in this package where Node types exist — `src` still compiles with none.

Administering people is split across **two permissions**, `user.manage` for roles and
access and `user.credentials` for passwords and devices, and across two layers for a
reason that is easy to undo by accident. A membership belongs to a tenant; an identity —
the email address, the password, the sessions — belongs to the platform, and the runtime
role holds no grant at all on `credential` or `session`. So `services/people.ts` reads the
membership through the tenant-pinned client **first**, and only then hands the `userId` it
found to `auth/administration.ts` and `auth/sessions.ts`, which use the owner connection.
That order is the tenant check: a membership id from another organisation resolves to
nothing before any identity is touched. Never pass an email or a user id straight from a
form into `auth/`.

The reach of each operation differs on purpose and the difference is the product.
Withdrawing access and signing devices out are scoped to **this tenant**
(`revokeSessionsForUserInOrg`), because the same engineer is genuinely on another
contractor's shift on the same handset. Setting a password uses `revokeAllForUser` and
reaches **every** tenant, because a credential is one thing and a replaced one must take
every session it opened with it. Inviting an address that already exists attaches the
existing identity and leaves its password alone, for the same reason.

`packages/domain` is pure: no Prisma, no `fetch`, no clock reads except through an argument.
That is what makes it cheap to test exhaustively, and it is where the rules that must not
be wrong live. The Expo engineer app compiles it too, so it can never reach for Prisma or a
request context. Keep it that way.

It also carries **no DOM lib and no `@types`**, on purpose: the Expo app has neither. That
rules out browser globals a server would let you get away with — `URL` especially, whose
React Native implementation is incomplete. Verify with `npm run typecheck`, which covers
every workspace; `tsc -p apps/web` alone will not catch it.

`packages/sync` is held to the same bar and for the same reason, with one addition: it owns
no timer and reads no clock. The host calls `flush()`; `now()` is injected. That is what
makes every sync test deterministic without fake timers, and it is worth protecting.
`MemorySyncStorage` is a reference implementation — the engineer app uses `expo-sqlite`,
because the memory adapter is not durable and durability is the whole promise.

Work reaches a handset through `GET /api/sync`, which returns incremental detail **and the
complete set of visit ids in scope**. The device deletes anything absent from that set —
that is the only thing that can tell it a visit was reassigned, because an incremental pull
is structurally incapable of mentioning a row that stopped matching its filter. The manifest
and the detail must therefore be built from the identical scope predicate. See
`docs/decisions/0006-handset-reads-a-manifest.md`; the reconciliation itself is
`SyncMirror`, and it is domain-free so the app and its tests exercise the same code.

The shapes on that wire are defined once, in `packages/domain/src/handset.ts`, and the
server's read model **returns that contract** rather than a local interface. Its enums
mirror the schema's as string unions, and Prisma's own enum types are assigned into them, so
adding a value to the schema and forgetting the handset fails `npm run typecheck`. Writing a
fresh interface in the query module instead would throw that guard away.

A handset screen shows the mirrored record with **unsent work laid over it**, via
`applyIntents`. Never write an engineer's action back into the mirror: a pull replaces
mirrored records wholesale, so a local edit is erased the moment the device regains signal
while the push is still queued, and the engineer watches their arrival disappear. Intent
lives in the outbox, which a pull never touches, and stops being applied when the entry is
delivered — the overlay is self-cancelling, with nothing to reconcile.

That overlay is a second implementation of what each mutation means, so it can disagree
with the services. `tests/integration/offline-to-server.test.ts` runs one mutation sequence
through both paths and requires the same answer; it is the only thing that catches an
engineer reading one story on the phone while the client reads another on the certificate.
It has already caught one: `completedAt` is *settled*-at, and `skipTask` stamps it on a
skip too.

`apps/engineer` is React Native, so **`URL` is off-limits there too**, for the same reason
`packages/domain` is compiled without a DOM lib: `searchParams` is incomplete. Build query
strings by hand. Nothing in the tsconfig catches this one — only a device would. The same
goes for **`Alert.prompt`**, whose body is wrapped in `if (Platform.OS === 'ios')` with no
else: on Android it is a function that exists, accepts the call and does nothing. Anything
that must work on both platforms is built in the app.

Identity is two files on each side and a single seam between them. On the server,
`signIn` in `src/server/auth/sign-in.ts` is the only thing that checks a password: a
second factor, or an external identity provider, is a change inside it and leaves the
session table — and therefore revocation, audit and tenant pinning — untouched. Every
rejection it returns is the same shape on purpose, and an unknown address still pays for
a full Argon2 verification, so do not add a branch that answers one case faster or more
specifically than another. On the device, the token and the installation's `deviceId`
live in `expo-secure-store` and nowhere else — never `AsyncStorage`, never the SQLite
database the outbox uses. A handset never hashes a password; it sends one over TLS.

`npm run db:seed` gives every seeded account the same password and prints it at the end.
There is no development sign-in bypass: the old `CAFM_DEV_SESSION` cookie is gone and
must not come back.

`apps/engineer` is bundled, not run, in CI and in a sandbox: verify it with

```bash
cd apps/engineer && EXPO_OFFLINE=1 EXPO_NO_TELEMETRY=1 CI=1 npx expo export --platform ios
```

`EXPO_OFFLINE=1` is not optional where `api.expo.dev` is unreachable, and `--platform web`
will ask for `react-native-web`, which is not a target. `npx expo install` needs the same
network, so pin versions by reading `node_modules/expo/bundledNativeModules.json` — the
same data it would have fetched — rather than guessing them. A successful export is the
only check that catches a module Metro cannot resolve; `npm run typecheck` will not.

## Commands

```bash
npm run dev          # next dev (Turbopack by default in 16)
npm run theme        # regenerate apps/engineer/src/theme.ts from globals.css
npm run typecheck    # tsc --noEmit
npm test             # vitest; needs Postgres for tests/integration
npm run db:migrate   # prisma migrate dev
npm run db:seed      # EntireFM + a second tenant, so isolation is visible
```

Local Postgres for tests:

```bash
pg_ctlcluster 16 main start
createdb -O cafm cafm_dev && createdb -O cafm cafm_test
DATABASE_URL="postgresql://cafm:cafm@127.0.0.1:5432/cafm_test?schema=public" npx prisma migrate deploy
```

## Versions — check before writing, do not assume

This project runs **Next 16.5** and **Prisma 7.10**, both of which changed APIs recently.

- Next 16: `middleware.ts` is now **`proxy.ts`** with an exported `proxy` function, Node
  runtime only. With `app` under `src/`, it must be **`src/proxy.ts`**: a `proxy.ts` beside
  `package.json` is silently never loaded. This project has none on purpose — the signed-out
  redirect is in `src/app/(app)/layout.tsx`, where it can see the real session rather than
  guess from a cookie's presence, and where it cannot catch `/api/*` requests that
  authenticate with a bearer token instead. Turbopack is the default for `dev` and `build`. `params`, `searchParams`,
  `cookies()` and `headers()` are **async**. Read
  `node_modules/next/dist/docs/` — the installed version ships its own docs, and
  `llms.txt` there is the index. Use it instead of recalling the API.
- Prisma 7: generator is `prisma-client` with an explicit `output` (`generated/prisma`),
  the datasource URL lives in `prisma.config.ts`, and the client needs a driver adapter
  (`@prisma/adapter-pg`). `npx prisma init` drops version-matched skills into `.agents/`.
  An **empty relation filter is dropped, not treated as "any related row"**: at the top
  level of a `where` that is harmless, because dropping it widens nothing that was
  narrowed, but inside an `OR` it deletes the disjunct and the rows only that branch
  would have matched. `visibilityFilter` returns `{}` for an office role, so anything
  nesting it in an `OR` must add a predicate that is always true of a reachable row —
  the related table's own `orgId` — and `queries/evidence.ts` does.
- Tailwind 4: configuration is CSS-first in `src/app/globals.css` via `@theme`. There is no
  `tailwind.config.js` and adding one is a regression.

## Adding an aggregate

1. Model it in `prisma/schema.prisma` with `orgId` and an index that leads with it.
2. `npm run db:migrate`.
3. Add it to the RLS migration pattern — copy the `tenant_isolation` policy block and the
   grant. A table without a policy is readable across tenants by the runtime role.
4. Add it to the "forgotten where" loop in `tests/integration/tenancy.test.ts`.
5. Only then write the query, behind a named permission.

## Mutations

Business operations live in `apps/web/src/server/services/*`, not in route handlers or
components. Each one takes `(db, ctx, input)` from `requireContext`, writes its `orgId`
explicitly, records an audit event, and is idempotent where a mobile client could retry it
— a replayed "arrived on site" must not move the arrival time later. Guards that keep
someone off site (lapsed subcontractor insurance, missing competency) are enforced in the
service, because that is the only path every caller shares.
