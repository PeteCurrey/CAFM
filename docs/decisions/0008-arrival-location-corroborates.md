# 0008 — An arrival location corroborates an attendance; it never gates one

Status: accepted
Date: 2026-12-18

## Context

An FM contractor is paid for attendance and penalised for missing it. The attendance SLA
on a P1 is the single most disputed number in the business: a client asserts nobody came,
the contractor asserts somebody did, and the only evidence is a timestamp the contractor's
own engineer produced by tapping a button in the contractor's own app. That is not nothing
— it is contemporaneous and it is audited — but it is self-serving, and everybody in the
room knows it.

A position fixes that, cheaply. The handset already asks for the camera; asking where it
is when the engineer taps *I'm on site* costs one permission prompt and a few seconds, and
turns "we say we attended at 09:05" into "the handset was eleven metres from the recorded
position of the site at 09:05". Every competitor does this, and several sell it as the
headline feature.

Several of them also do the next thing, which is where this decision bites: they refuse
the arrival unless the device is within a radius of the site. The feature is usually
called geofencing and it is usually described as preventing fraud.

## Decision

The handset captures a position on arrival where it can. The server stores it, the office
reads it, the engineer is shown it — and **nothing in the system is ever conditional on
it.** No arrival is refused, no SLA is recalculated, no job is flagged, no engineer's
record is marked. A location corroborates an attendance that was asserted by a person; it
never authorises one.

Three things follow:

- `transitionVisit` takes the position as an optional argument and stores it. An absent
  position is ordinary, not an error. The only thing it refuses is a position that is not
  on Earth, because that is a bug in a caller rather than a fact about a van.
- `apps/engineer/src/work/location.ts` never throws, never blocks and gives up after six
  seconds. Permission refused, services off, no fix, module missing: all `null`, and the
  arrival goes into the outbox exactly as it would have.
- The verdict in `packages/domain/src/geo.ts` is an *interval* judgement, not a point one.
  A fix 600 m from the site with ±800 m of claimed accuracy is reported as uncertain, not
  as away, because the device is saying it does not know and it would be our error to read
  that as the engineer's.

## Why not gate it

**Because GPS fails exactly where this business works.** The jobs are in basements, risers,
lift motor rooms, steel-clad industrial units, and behind two sets of fire doors. These are
not edge cases; they are the median P1. An arrival button that spins for twenty seconds and
then refuses is an arrival button an engineer learns to press in the car park, where there
is sky — and the position recorded then is both precise and wrong, which is strictly worse
than no position at all. A gate does not produce honest data; it produces data that has been
shaped by the gate.

**Because the site's own coordinates are frequently wrong.** They are geocoded from an
address, and an address on a 40-hectare manufacturing estate, a hospital campus or a retail
park resolves to a gatehouse, a postcode centroid, or the client's head office in another
county. Our 150 m radius is a guess about a building whose position is itself a guess.

**Because a gate is a disciplinary instrument dressed as a data-quality one.** The moment
an arrival can be refused by a radius, the radius is adjudicating whether a person is
telling the truth, and an engineer standing in a plant room being told by their phone that
they are not where they are will reasonably conclude the employer thinks they are a liar.
That is a real cost, it is paid by the people whose cooperation the entire evidence chain
depends on, and it buys a defence against a fraud — an engineer faking attendance at a site
they drove past — that a signature, a photograph and a task list already make expensive.

**Because the evidence is better as a fact than as a filter.** A stored position that is
sometimes absent and sometimes rough is readable: a human being decides what it means, in
the dispute where it matters, with the signature and the photographs beside it. A position
that only exists where it was within 150 m proves nothing, because its presence is a
tautology and its absence is unexplainable.

## What is stored, and why that much

`arrivalLatitude`, `arrivalLongitude`, `arrivalAccuracyM`, `arrivalMocked`, on the first
arrival only — a replayed `visit.arrive` must not move the arrival time (ADR 0005) and must
not move the position either.

Accuracy is stored because **a distance is unreadable without it.** "200 m from the site"
means the engineer was across the car park or in the next postcode depending entirely on
whether the fix was ±15 m or ±900 m, and a system that keeps the first number and discards
the second has kept the half of the measurement that invites the wrong conclusion.

`arrivalMocked` is the operating system's own word that the position came from a mock
provider or a simulator. It is recorded because the platform offers it and a compliance
product should not pretend otherwise, and it is recorded rather than acted on: a flagged fix
is a conversation, and an unflagged one is not proof of anything either. Null means the
device never said, which is not the same as genuine.

## The engineer sees it

The visit screen shows what was recorded, in plain words, the moment it is recorded. A
position taken from a person and never shown to them is surveillance; one that may be read
out in a dispute about their attendance and never shown to them is worse. The wording is
factual and never a reproach — *away* is an ordinary thing that happens at gatehouses and
badly geocoded sites.

## Consequences

- Attendance evidence is stronger in the common case and unchanged in the hard one, which
  is the right way round.
- The office gets a verdict, not two coordinates: `corroborateArrival` is the single place
  the rule lives, so a page cannot quietly implement a second one.
- We own a radius (`SITE_RADIUS_M`, 150 m) that is a judgement about typical UK sites. It
  is one constant, in a pure module, with tests — changing it is a line, not a migration.
- Nothing here needs background location, so neither app asks for it. That keeps both
  stores' review simple and is also the truth: we read the position when a person presses
  a button, and at no other time.
