# Architecture

How the pieces fit, and why. The *what* is in `prisma/schema.prisma`; the rules are in
`CLAUDE.md`. This is the reasoning.

## Tenancy: two locks on the same door

Multi-tenancy is the thing that cannot be retrofitted cheaply, so it is enforced twice.

**Lock one — the query layer.** Every request-serving path goes through
`requireContext(permission, fn)`, which resolves the caller's `Membership`, checks the
permission, and runs the callback inside `withTenant(orgId, …)`. Queries still write
`where: { orgId: ctx.orgId }` by hand. This is the lock that produces correct, indexed
queries.

**Lock two — the database.** The runtime connects as `cafm_app`, which is not a superuser
and does not own any table. Every tenant-owned table has `FORCE ROW LEVEL SECURITY` and a
`tenant_isolation` policy reading `app.current_org_id()`. `withTenant` sets that for the
duration of a transaction:

```sql
SELECT set_config('app.org_id', $1, true)
```

Unset, the function returns `NULL`, every policy evaluates to `NULL`, and nothing is
visible — the failure mode is an empty result, never another tenant's data.

Two consequences worth stating plainly:

- **Every tenant-scoped read and write happens inside a transaction.** `SET LOCAL` is
  transaction-scoped, so that is the price of the second lock. At FM volumes it is the right
  trade; if a hot read path ever proves otherwise, the answer is a dedicated pooled
  connection per request, not switching the lock off.
- **`adminDb` exists and bypasses RLS.** It is used by migrations, the seed, and exactly one
  query in the application: the `(userId, orgId)` membership lookup in `getMembership`,
  which cannot be tenant-scoped because it is what establishes the tenant. Anything else
  reaching for `adminDb` is a bug.

Tables with no `orgId` of their own — `client_contact`, `contract_site`, `coverage_window`,
`membership_skill`, `team_member` — resolve their policy through the parent that has one.
`user` is a shared identity (the same person may work for two FM companies) and is visible
only where a membership in the current tenant exists.

## Authorisation

Next's own guidance for new projects is a Data Access Layer: server-only, performs the
authorisation check, returns minimal DTOs. `src/server/auth.ts` is that layer, and it is the
only way into the database from a request.

Roles map to named permissions in `src/server/permissions.ts`, with per-membership `scopes`
for the exceptions that every real business has. Three properties are tested rather than
assumed:

- An **engineer** holds `job.read.assigned`, not `job.read`, and holds no `cost.read`,
  `invoice.read` or `report.financial`. This is what stops an engineer — or an engineer's AI
  assistant — asking for company revenue and getting it.
- **Operations** can dispatch but not approve invoices; **finance** the reverse.
- A **client** user sees their own estate, compliance evidence and invoices, and nothing of
  ours.

RLS pins the tenant but cannot express "only visits assigned to me", so narrowing for
`CLIENT`, `SUBCONTRACTOR` and `ENGINEER` memberships is composed into list queries by
`visibilityFilter`. A `CLIENT` membership with no client attached sees nothing rather than
everything — the default is closed in both directions.

## The work model

```
Request ─▶ Job ─▶ Visit ─▶ Task ─▶ Evidence
                   │
                   ├─ TimeEntry · PartUsage · Expense ─▶ CostLine ─▶ InvoiceLine
                   └─ FormResponse ─▶ Certificate
```

A **Job** is commercial: what we owe the client under a contract, and what we bill. A
**Visit** is operational: one attendance window, with its own travel and on-site timestamps
and one or more assignees.

Separating them is the single most consequential decision in the schema. A job that carries
one engineer and one date — which is how the previous system modelled it — cannot express a
return visit, a two-man lift job, a subcontracted second attendance, per-visit SLA, travel
costed separately from site time, or honest utilisation. Every one of those is ordinary FM
work, so the schema has to hold them.

`VisitOutcome` is a closed set (`FIXED`, `RETURN_REQUIRED`, `PARTS_ON_ORDER`, `NO_ACCESS`,
`QUOTE_REQUIRED`, `NO_FAULT_FOUND`, `REFERRED_TO_SPECIALIST`) because those seven outcomes
are what drive the next action, the clock-stop reason and the remedial job.

## SLA

An SLA target is a number of **coverage minutes**, not wall-clock minutes, measured against
the contract's `CoverageCalendar` — its windows, its timezone and its bank holidays — and
reduced by `SlaClockStop` periods.

A four-hour attend target on a Mon–Fri 08:00–17:00 contract, raised at 16:00 on the Friday
before a bank holiday, is due at 11:00 on the Tuesday. A job held three working days
awaiting client access does not breach because of the client's delay. Both are implemented
in `src/domain/coverage.ts` and both are tested, because this is the difference between an
SLA report the client accepts and one they disprove.

Clock-stops are merged before subtraction, so two concurrent stops never remove the same
minute twice, and an open stop runs to the measurement instant.

## Money and costing

`numeric(12,2)` in Postgres, `Decimal` in TypeScript, half-up rounding applied once per line
before VAT, so `net + vat === gross` holds exactly and the ledger reconciles against the
accounting system. The previous system stored money as `Float`, which cannot represent 0.10
and produces invoices a penny out.

Every cost becomes exactly one `CostLine`, keyed by `(sourceType, sourceId)` under a unique
constraint, so the ledger is rebuildable and a time entry can never be counted twice.
Margin is therefore a property of the data, reportable by job, contract, client, engineer
and division — which is precisely the gap BigChange's own reviewers complain about.

Travel is costed but not charged by default: most FM contracts price a callout inclusive of
travel, and billing it separately is the quickest route to a disputed invoice. It stays
visible as cost so that margin and utilisation stay honest.

## Maintenance and compliance

`MaintenanceRegime` is **versioned** (`code` + `version`), so when SFG20 changes a frequency
you can still show which revision a past job was carried out to. SFG20 content is licensed
and synchronises from Facilities-iQ; it is never transcribed by hand. In-house regimes cite
public standards by reference.

Recurrence runs from the schedule's anchor, not from the completion date, so a service done
a fortnight late does not drag the rest of the year with it and the client keeps their
twelve visits. Month arithmetic clamps to the end of a short month, so an annual service
anchored on 31 January falls due on 28 February rather than drifting into March.

`toleranceDays` is first-class: compliance reporting without it marks compliant work as
late.

A `Certificate` records the issuer **and the competency they held at the time of issue**,
snapshotted rather than followed, so a later lapse does not retrospectively invalidate a
valid certificate — and an auditor can be shown both.

## Reference numbers

Allocated from a `NumberSequence` counter row under an upsert, inside the same transaction
as the record being numbered, so a rolled-back create does not burn a number. The previous
system used `count(*) + 1`, which hands the same number to two concurrent creations and
renumbers from the start after any deletion. There is a 25-way concurrency test.

## What Phase 0 deliberately leaves out

No UI beyond a holding page, no identity provider, no background queue, no file storage, no
SFG20 sync. `getSession` is an interface with a development implementation, so swapping in
the real provider touches one function. Those are Phase 1 and later; the point of Phase 0 is
that none of them can be built wrong on a schema that cannot hold them.
