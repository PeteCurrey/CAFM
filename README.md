# CAFM

Compliance-grade computer-aided facilities management for UK FM contractors: planned and
reactive maintenance, statutory compliance evidence, job costing and a field app that does
not lose work.

Multi-tenant. [EntireFM](https://entirefm.co.uk) is the first tenant and the pilot; the
product is built to be sold to other FM contractors from the same codebase.

## Status

**Phase 0 — foundations. Complete.** Tenancy with row-level security, the authorisation
boundary, reference allocation, and the costing, SLA and maintenance-recurrence domain
logic.

**Phase 1 — operational core. Service layer complete; office UI next.** Jobs, visits and
tasks; SLA targets derived from the contract's service level and coverage calendar, with
clock-stops; competency and subcontractor-insurance enforcement at the point of work; the
SLA attainment report.

132 tests, including tenant isolation proved against a real Postgres and a full multi-visit
job dispatched against a contract with the SLA report checked to the minute.

Phases 2–6 are set out in [`docs/EntireCAFM-v2-blueprint.md`](docs/EntireCAFM-v2-blueprint.md),
along with the competitor analysis the positioning came from. Decisions taken since are in
[`docs/decisions`](docs/decisions).

## Stack

Next.js 16 (App Router, Server Components, Turbopack) · React 19 · TypeScript ·
PostgreSQL 16 with row-level security · Prisma 7 · Tailwind 4 · Vitest. The engineer app
will be Expo/React Native — see [ADR 0001](docs/decisions/0001-expo-for-the-engineer-app.md).

```
apps/web          the office, dispatch board and client portal
packages/domain   pure shared logic, compiled by the web app and the Expo app alike
```

## Getting started

```bash
npm install
cp .env.example .env
```

Start Postgres and create the databases:

```bash
pg_ctlcluster 16 main start
```

```bash
createdb -O cafm cafm_dev && createdb -O cafm cafm_test
```

Apply migrations and seed:

```bash
npm run db:migrate && npm run db:seed
```

The seed gives every seeded account the same password and prints it, with the addresses,
when it finishes. Sign in at `/sign-in` — `pete@entirefm.co.uk` is the EntireFM owner, and
`dave@entirefm.co.uk` is an engineer with a day's work on the handset.

```bash
npm run dev
```

## Tests

```bash
npm test
```

Postgres does not always come up on its own in a fresh container. If the integration tests
fail with opaque Prisma errors, start it first:

```bash
pg_ctlcluster 16 main start
```

`tests/domain` is pure and runs anywhere. `tests/integration` needs `cafm_test` and proves
that a query which forgets its tenant filter returns nothing rather than another tenant's
data — add every new aggregate to it.

## Contributing

Read [`CLAUDE.md`](CLAUDE.md) first. It carries the ten rules that are expensive to
retrofit, and the versions of Next, Prisma and Tailwind whose APIs changed recently enough
that they should be checked rather than recalled.
