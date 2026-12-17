# 5. An ordered-stream outbox for offline sync

**Date:** 2026-12-16 · **Status:** Accepted

## Context

ADR 0001 committed to Expo on the grounds that *the app cannot lose your work* is the
claim the product's positioning rests on — reliability is the largest complaint category
in low-star field service reviews, and offline/sync the second. It also committed to the
sync engine being a platform-agnostic package with a storage adapter, so that the shell
stays a replaceable decision.

The blueprint's Phase 2 exit criterion is the specification: *airplane mode, complete a
full job including a form, four photos and a signature, force-quit the app, reconnect,
and lose nothing. Run that as a CI test.*

## Decision

`packages/sync` is a durable outbox of **ordered streams**.

- Every intent is an entry with a **client-generated id**, appended to storage before the
  engineer is told their work is saved.
- Entries carry a **stream**, normally a job id. Within a stream they are delivered in the
  order the work was done; separate streams are independent.
- Files are entries too, and a mutation refers to one as `{ $blob: id }`. The engine
  substitutes the server's storage key once the upload lands.
- The engine owns **no timer**. The host calls `flush()` on reconnect, on foreground and
  from a background task; `now()` is injected. The package reads no ambient clock and
  touches no global, so it compiles with no DOM and no Node types — like `packages/domain`,
  and for the same reason.

## Why these three, specifically

**Streams rather than one global queue.** A single FIFO is simpler and wrong: one job the
server keeps refusing would hold up every other job on the device. That is the failure the
competitor reviews describe. Streams keep causal order where it exists — an arrival before
a departure, a photo before the report that embeds it — and nowhere else.

**Stop the stream, do not skip the entry.** When an entry cannot go, the ones behind it
wait. Skipping would deliver a visit completion before the arrival it depends on, and the
server would be right to reject it. The cost is that a visit completion waits behind its
four photos, which is also correct: the office should not see a job closed before the
evidence for closing it exists.

**Refusal and unreachability are different.** A 4xx on the merits — a lapsed certificate,
a visit already closed — will say the same thing for ever, so the stream **parks** and a
person is told why. Only a transient failure retries, with doubling backoff and jitter. A
transport that throws is unreachable, never a refusal: discarding an engineer's afternoon
over a dropped socket is the worst thing this component could do.

## Delivery is at-least-once, so the server deduplicates

A device can be killed after the server has committed and before the device records that
it did. There is no way around this from the client, so the engine re-sends anything it
cannot prove landed, and **every handler must be idempotent on the mutation id**. The
schema already anticipated this: `FormResponse.clientMutationId` is unique per
organisation. `transitionVisit` is already written this way — a replayed arrival does not
move `arrivedAt` later.

`tests/offline-job.test.ts` kills the disk mid-flush and asserts that the server applies
each mutation exactly once while receiving some of them twice.

## Consequences

- The server sync endpoint is `POST /api/sync` (`src/server/sync/`). It dispatches named
  mutations to the existing services and deduplicates on `sync_mutation`, claiming the
  mutation id **before** running the handler so that a concurrent duplicate loses on the
  unique index rather than applying the work twice. A refusal rolls the claim back, so an
  engineer who fixes the cause can legitimately send the same work again.
  `apps/web/tests/integration/offline-to-server.test.ts` runs the exit criterion against
  the real services and a real Postgres, not a fake.
- Files go to `POST /api/sync/uploads`, separately from the mutation that refers to
  them, and the **server mints the storage key** — a hash of tenant, device and the
  device's blob id. That makes a retried upload land in the same place (which is what
  lets `{ $blob: id }` resolve), keeps one tenant from naming another's file, and means
  nothing a device sends ever reaches the filesystem as a path segment. An upload never
  overwrites: the same key with different bytes is refused with 409, because replacing
  a photo a certificate already cites is the one thing this must not do.
- `FilesystemEvidenceStore` is for development and CI. Production needs object storage;
  `EvidenceStore` is the three-method seam it slots into. The upload endpoint's size cap
  is advisory — `formData()` buffers first — so a body limit at the edge is required.
- `MemorySyncStorage` is a reference implementation and **not durable**. The engineer app
  must use SQLite via `expo-sqlite`; shipping the memory adapter would lose work. It now
  does: `SqliteSyncStorage` takes a two-method `SqlDriver`, which `apps/engineer` satisfies
  with `expo-sqlite` and the tests satisfy with `node:sqlite`. The same rows, the same
  assertions, no device. `nextSequence` reads a durable counter rather than
  `max(sequence) + 1`, which would hand out a number again once a stream drained — and
  ordering is the one thing the queue sells.
- This ADR covers sending only. How a handset *reads* its work, and how it learns that a
  visit stopped being its own, is ADR 0006 — a different problem, because the device is the
  author of what it sends and merely a reader of what it receives.
- A screen never waits for a send and never writes an engineer's action into the mirror.
  It renders the mirrored record with the outbox laid over it (`applyIntents`), because a
  pull replaces mirrored records wholesale and would erase a local edit while the push was
  still queued. Intent lives in the queue, so the overlay cancels itself when the entry is
  delivered. The overlay is a second implementation of each mutation's meaning, and is
  held to the services by a convergence test rather than by care.
- The engine owns no timer: the host calls `flush()`. On the handset that host is the
  Today screen and its pull-to-refresh, which calls `resume()` first, because a reconnect
  is new information and anything waiting out a backoff is due again.
- Backoff survives a restart, so the host must call `resume()` on a connectivity change or
  an engineer who walks out of a basement waits out a delay for nothing.

## Revisit if

Two engineers routinely work the same job on the same day. Streams are ordered per job, so
concurrent edits from two devices are resolved by arrival order at the server rather than
by anything cleverer. That is fine for one engineer per visit, which is what the work model
enforces, and would need real thought if it stopped being true.
