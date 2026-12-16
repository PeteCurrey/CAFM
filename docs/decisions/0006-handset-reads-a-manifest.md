# 0006 — A handset learns what to forget from a manifest, not a tombstone log

Status: accepted
Date: 2026-12-16

## Context

ADR 0005 settled how a handset sends work. This is the other direction: how it gets the
work in the first place, and keeps a cache that is correct with no signal.

Sending is the easy direction. The device is the author of what it sends, so there is
never a conflict — only a delivery problem, which ordered streams and idempotency solve.
Reading is harder, because the device is a *reader* of records the server owns, and the
hard part is not learning what arrived. It is learning what left.

An incremental pull filters on "assigned to me, in this window, changed since X". A visit
that a dispatcher reassigns to another engineer at 07:00 stops matching that filter
entirely. The next pull cannot mention it — not because of a bug, but because a query
returns rows that match and that row no longer does. A device that updates its cache from
whatever arrives will therefore show an engineer a job that is not theirs, with the client's
access codes attached, until someone reinstalls the app. Two engineers turn up; one of them
is holding instructions nobody meant them to have.

So the pull has to be able to say *remove this*, and the design question is how.

## Options

**Tombstones.** Keep a row for every removal, and serve the ones newer than the device's
watermark. This is the textbook answer and it is wrong here for two reasons. The first is
that a removal is not an event the domain produces: a visit leaves a device's scope because
an assignment changed, or a job was cancelled, or a date moved past the horizon, or time
simply passed — the last of which emits no row at all. Writing a tombstone for "this fell
out of a time window" means running a job to notice. The second is that tombstones need
garbage collection, and collecting them too early silently resurrects work on a device that
was offline across the boundary.

**A device registry.** Track what each handset holds and compute a delta. Correct, and it
makes the server stateful about devices — a table that grows with installs, has to be
cleaned up after a factory reset, and turns a read into a write. It also means a device
that reinstalls is indistinguishable from one that is lying about what it holds.

**Full refresh every pull.** Simple and correct. It also sends an engineer's entire
fortnight over the connection that is the scarce resource, every time, which is the thing
the offline design exists to avoid.

## Decision

Every pull returns **the complete set of visit ids in scope**, alongside incremental detail
for the ones that changed. The device deletes any cached visit whose id is absent from that
set.

The manifest and the detail are built from the identical scope predicate; only the detail
narrows further, by `updatedAt`. That is a correctness requirement, not a tidiness one — the
device trusts the manifest to be complete, so a manifest narrower than the detail's scope
would delete live work.

Two supporting decisions fell out of building it:

**The watermark comes from the database clock**, read with `SELECT now()`, not from the app
server's. Every `updatedAt` it is compared against was stamped by Postgres, and an app
server running a few seconds fast would hand back a watermark in the database's future —
every row written in that gap would then be older than the next pull's `since` and gone from
the device for good. The scope window can afford the app clock because it is measured in
days. A watermark cannot.

**The watermark is handed back five seconds behind the read.** `updatedAt` is stamped when a
row is written, not when its transaction commits, so a row written at 10:00:00.1 inside a
transaction that commits at 10:00:02 is invisible to a pull at 10:00:01 and carries an
earlier timestamp. A strict `>` would never send it again. Overlapping re-sends a handful of
rows per pull; the cache is keyed by id and applies by upsert, so a duplicate costs bytes
and a gap costs an engineer the instruction that told them the panel is live.

## Consequences

- There is no tombstone table, no garbage collection, and no record of which device holds
  what. The server answers the same question for every caller and keeps no device state.
- A handset that missed a week of pulls converges on one. There is no "too far behind to
  resume" state, which is the failure mode a watermark-only design has and cannot detect.
- The manifest is the cheap half: a day's work is a few hundred bytes of UUIDs against a
  payload measured in tens of kilobytes. Sending it unconditionally costs almost nothing.
- `SyncMirror` in `packages/sync` applies a pull in one transaction — upsert, then delete
  what the manifest omits, then move the watermark, in that order. Out of order it would be
  possible to advance past records that were never stored.
- A malformed response must not be read as an empty manifest. `pullWork` passes `null`
  rather than `[]` when the manifest is not a list of strings, and the mirror treats that as
  "the server did not say" and deletes nothing. `{}` wiping an engineer's day is the one
  failure this design could have that the tombstone design could not.
- The wire contract lives in `packages/domain/src/handset.ts`, because both ends compile it.
  Its enums mirror the schema's as string unions and the server assigns Prisma's own enum
  types into them, so adding a `VisitStatus` and forgetting the handset fails to compile.
  That mirror is the drift guard, not the drift risk — as long as the server keeps returning
  the contract rather than a local interface.
- Nothing commercial crosses the wire: no rates, no cost lines, no margin, no invoice state.
  `cost.read` is withheld from the engineer role for the same reason, and a handset is the
  most likely device in the estate to be lost in a plant room. The cache should not be worth
  stealing.

## Revisit if

A device needs to hold more than a fortnight of work — an asset survey across a large
estate would — at which point the manifest stops being the cheap half and scope needs
splitting by job rather than by time. The reconciliation rule does not change; only what
counts as in scope.
