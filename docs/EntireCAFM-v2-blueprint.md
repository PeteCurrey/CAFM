# EntireCAFM v2 — Audit, Market Analysis and Build Blueprint

**Prepared for:** Pete Currey
**Date:** 16 December 2026
**Scope:** Audit of the Base44 v1 build (`PeteCurrey/entirecafm`), competitive research across
BigChange, Simpro, Joblogic, Jobber, Tradify, ServiceTitan and the UK CAFM incumbents
(MRI Evolution/Concept, Planon, Elogbooks, Concerto), and a concrete plan for rebuilding
in Claude Code.

> A note on the research: almost every public comparison of these products is written by one
> of their competitors. I have flagged where a claim comes from a vendor page. Treat pricing
> and ratings as indicative and confirm before using any of it in sales material.

---

## 1. Verdict on v1 in one paragraph

The Base44 build is a *very* good feature map and a poor product foundation. It proves the
surface area — 64 entities, 80+ backend functions, 44 screens, client portal, engineer app,
AI everywhere — and the partial Next.js migration (`app/`, `prisma/`) shows the right
instincts about where to go. But the Prisma schema that the new app actually runs on has
collapsed 64 Base44 entities into 17 flat models, and in doing so it dropped the things that
make a CAFM system sellable: there is no tenant, no contract, no job costing, no parts, no
timesheets, no structured forms or certificates, and a job can only ever be one visit by one
engineer. Those are not features you bolt on later; they are the shape of the schema. v2
should keep the feature map, throw away the schema, and rebuild on a domain model designed
for multi-visit, multi-party, contract-backed FM work.

---

## 2. What v1 actually is

### 2.1 Three codebases in one repository

| Area | Lines | What it is |
|---|---:|---|
| `legacy-src-backup/` | ~32,000 | The original Base44 React/Vite app — 44 pages, the real feature surface |
| `base44/` | ~14,600 | Base44 platform config: 64 entity `.jsonc` definitions, 80+ backend functions, 1 agent |
| `app/` + `components/` + `lib/` | ~15,800 | The in-flight Next.js 16 / Prisma / Supabase rebuild — 38 pages, 54 API routes |
| `src/`, `legacy-vite/` | ~4,700 | Base44 scaffolding and shadcn/ui primitives, mostly dead |

Four parallel trees, no tests anywhere (`find` for `*.test.*`, `*.spec.*`, `playwright`,
`vitest`, `jest` returns nothing), `package.json` still called `temp-next`, and `README.md`
is the unedited `create-next-app` boilerplate. The repo cannot tell a new contributor — or a
coding agent — which tree is live. That alone will cost you weeks.

### 2.2 The feature map is genuinely strong

Worth keeping, because it is ahead of most of the competition on paper:

- **Core FM:** jobs, sites, buildings, assets, PPM schedules, compliance records and
  requirements, documents, approvals, requests
- **Commercial:** quotes, invoices, pricebook items, parts, expenses, time entries, credit
  policies, dunning rules, payment scores
- **Client-facing:** client users, client portal with themes, portal activity, client
  messages, client feedback, public job request form
- **Field:** engineer app, engineer locations, map tracking, voice notes, QR asset scanning
- **Analytics/ESG:** daily org metrics, ESG metrics, sustainability scores, executive briefs
- **AI:** helpdesk triage, engineer scheduler, failure prediction (PAFE), parts demand
  forecast, quote optimiser, financial forecaster, voice handler, command executor,
  data import, director dashboard, chat agent
- **Growth:** SEO tracking, lead scoring, lead lifecycle, marketing attribution, content
  generation, social posting

### 2.3 Where it breaks

**(a) No multi-tenancy at all.** 54 API routes. 52 check that *someone* is logged in. **Zero**
reference an organisation, tenant or `orgId` (`grep -rl -iE 'orgId|organisationId|tenant'
app/api` → 0 results). `prisma/schema.prisma` has no `Organisation` model, even though
`base44/entities/Organisation.jsonc` exists. Any logged-in user sees every client, every
invoice, every site. For a system you intend to sell to multiple FM contractors — or even to
run one contractor with multiple clients under confidentiality — this is the single most
expensive thing to retrofit, because it touches every query, every index and every test.

**(b) Authentication is treated as authorisation.** The pattern in every route is:

```ts
const { data: { session } } = await supabase.auth.getSession();
if (!session) return new NextResponse('Unauthorized', { status: 401 });
```

…and then an unfiltered Prisma query. The `Role` enum (`ADMIN`, `OPERATIONS_MANAGER`,
`ENGINEER`, `CLIENT`, `CONTRACTOR`) exists in the schema and is enforced nowhere. An engineer
can call `/api/analytics/revenue`. A client user, once portal login exists, can list every
other client. There is a `base44/functions/rbacCheck` in the old app that the new app never
ported.

**(c) Money is stored as `Float`.** `Invoice.subtotal`, `tax`, `total`, `Quote.*`,
`Approval.value`, every ESG figure. IEEE-754 on currency will produce invoices that are a
penny out and will not reconcile against Xero. Must be `Decimal(12,2)` or integer minor units.

**(d) A job cannot have more than one visit.** `Job` carries a single `engineerId`, a single
`scheduledDate` and a single `completedAt`. Real FM work is: attend, diagnose, order part,
return, two engineers for a lift, a specialist subcontractor for the second visit. There is no
`Visit`/`Appointment` entity, so there is nowhere to record travel time per visit, arrival
against SLA per visit, or who was actually on site. Every scheduling and SLA feature you want
to build is blocked behind this.

**(e) No job costing, so no margin.** No labour cost, no materials cost, no subcontractor
cost, no purchase orders, no supplier invoices. `Invoice.lineItems` is an untyped `Json` blob
with no foreign key back to jobs or time entries. You cannot answer "did we make money on this
job", which is the question Simpro is bought for and the question Joblogic markets job costing
against. `TimeEntry`, `Part`, `Expense` and `PricebookItem` exist as Base44 entities and were
*not* carried into Prisma.

**(f) No contracts, and SLA is one nullable timestamp.** `Job.slaDeadline: DateTime?`, set by
hand at job creation. There is no contract, no service level definition, no response/fix
targets by priority, no coverage hours, no bank-holiday calendar, no SLA clock that pauses
when you are waiting on the client, no contracted rates or schedule of rates, no PPM
entitlement, no contract renewal date. For hard FM this is the commercial heart of the system
and it is absent. It also means PPM can never be driven from a contract, only from a site.

**(g) Compliance is decorative.** `lib/sfg20Mapping.ts` is a hand-written map of 9 asset
categories to ~20 tasks, with standards quoted as free text (`BS 5839-1`, `L8 ACoP`,
`LOLER 1998`). `PPMTask.certificate` is a nullable `String` — a URL. So a "compliance score" is
"what fraction of rows are marked done", with no evidence model, no certificate type, no
issuing engineer competency, no expiry, no statutory vs non-statutory split that survives
audit, and no link to the real SFG20 schedules (which are licensed and delivered via
Facilities-iQ's API, not transcribable by hand). A client's auditor will ask for the
certificate and the competency of the person who signed it. The schema cannot produce either.

**(h) The mobile app is offline in name only.** From `app/(app)/mobile/jobs/[id]/page.tsx`:

```ts
function queueOrFetch(url, method, body) {
  if (!navigator.onLine) {
    const q = JSON.parse(localStorage.getItem('cafm_offline_queue') || '[]');
    q.push({ url, method, body });
    localStorage.setItem('cafm_offline_queue', JSON.stringify(q));
    return null;
  }
  return fetch(url, ...);
}
```

Writes are pushed into a localStorage array. I can find no code that ever drains that queue.
Reads are a bare `fetch` on mount with no cache, so with no signal the screen is blank — the
engineer cannot even see today's jobs. Photos live in React state and are gone on refresh.
`navigator.onLine` returns true on a captive portal or 1-bar GPRS, so the queue is bypassed
precisely when it is needed. And `next-pwa@5` is unmaintained and does not support the Next 16
app router, so the service worker likely is not doing what you think. This is the single
loudest complaint category across all competitor apps — a vendor review-count study found weak
offline/sync in 42 low-star reviews across 7 of 8 field service apps — so shipping a worse one
is not an option.

**(i) Everything is a client component.** All 38 pages under `app/(app)/` start with
`'use client'` and fetch in `useEffect`. You are running Next 16 with React Server Components
available and using none of it: no streaming, no server-side data, request waterfalls on every
screen, and a spinner on every navigation. The dashboard alone hits `/api/dashboard/kpis`,
`/pipeline`, `/heatmap` and `/engineer-locations` sequentially from the browser.

**(j) Job numbers race.** `jobNumber` is generated as `count(*) + 1` inside the request:

```ts
const jobCount = await prisma.job.count({ where: { jobNumber: { startsWith: `EFM-${year}` } } });
const jobNumber = `EFM-${year}-${(jobCount + 1).toString().padStart(5, '0')}`;
```

Two concurrent creations produce the same number and the second violates the unique index; one
deletion makes every subsequent number a duplicate. Needs a Postgres sequence per tenant.

**(k) No audit trail.** `base44/entities/AuditLog.jsonc` exists; Prisma has `JobActivity`
(free-text strings) and `ApprovalActivity` and nothing else. No immutable who-changed-what-when
across clients, assets, invoices or certificates. FM clients and ISO 9001/14001 auditors ask
for this directly.

### 2.4 The AI: better than I expected, but not yet "functional"

Credit where due — `app/api/ai/assistant/route.ts` is a real Anthropic tool-use loop with six
tools over live Prisma data (`search_jobs`, `get_client_summary`, `get_compliance_summary`,
`get_engineer_workload`, `get_kpi_summary`, `find_overdue_items`), not a prompt-and-pray
wrapper. That is already ahead of a lot of "AI-powered" FSM marketing.

What stops it being useful:

- **Pinned to `claude-3-5-sonnet-20241022`** — two generations old.
- **Read-only.** Six tools, all queries. It can tell you a job is overdue; it cannot reschedule
  it, raise the quote, or chase the client. Advice with no hands is a demo.
- **No streaming.** The loop runs up to 5 turns server-side then returns one JSON blob, so the
  user stares at a spinner for 10–20 seconds.
- **No tenant or role scoping inside the tools.** Every tool queries globally. An engineer can
  ask the assistant for company revenue and get it. In a multi-tenant build this is a data
  breach with a chat interface on it.
- **No citations, no audit, no confirmation step.** Nothing links an answer back to the rows it
  came from, and there is no `AICommandLog` write in the new app.
- **The other four AI routes are thin** (61–95 lines each) and the 20+ interesting Base44 AI
  functions — `aiHelpdeskTriage`, `aiEngineerScheduler`, `pafe_predictFailure`,
  `pafe_partsForecast`, `quoteOptimiser`, `talkToQuote` — were never ported.
- **The marketing/SEO/lead AI is scope creep.** `SEOAudit`, `SEOKeyword`, `ContentPost`,
  `socialPoster`, `LeadProfile`, `CampaignAllocation` — a dozen entities and a dozen functions
  of agency tooling bolted onto a CAFM product. Cut it, or ship it as a separate product.

---

## 3. The market

### 3.1 Who you are actually up against

Two distinct clusters, and v1 straddles them without committing to either.

**Trade/job-management (SME, 1–50 engineers)** — Jobber, Tradify, Housecall Pro, Commusoft.
Self-serve, published pricing, fast onboarding. Tradify is widely listed at **£34/£37/£44 per
user/month** for Lite/Pro/Plus, month-to-month, no setup fee. Jobber is USD and tiered by
company not user (Core/Connect/Grow around $49/$139/$199/month plus $29 per extra user). These
win on *time to value*; they lose on compliance, assets, contracts and reporting.

**Mid-market FSM (20–300 engineers)** — Simpro, BigChange, Joblogic, ServiceTitan, AroFlo.
Quote-only pricing, multi-year contracts, paid onboarding. Note that **Simpro Group now owns
BigChange and AroFlo**, so three of your five named competitors are one company with one AI
roadmap.

**UK CAFM/IWMS (the client side of the table)** — MRI Evolution (the product formerly called
Concept Evolution, FSI having been absorbed into MRI in 2022), Planon, Concerto, Elogbooks,
QFM. These are what your *clients'* facilities managers run, and they are the systems you will
be asked to accept work orders from.

### 3.2 Where each one wins and loses

| Vendor | Wins on | Loses on |
|---|---|---|
| **BigChange** | Telematics and tracking built in, not bolted on; strong fleet story | 2026 reviews repeatedly cite contract inflexibility, rising cost, and weak reporting — particularly the inability to cost per division rather than one blended view. Trustpilot figures in circulation range 2.1–3.3 depending on who published the page |
| **Simpro** | Job costing and project depth; works from drawings as well as servicing; the pick when margin on projects is the problem | Quote-only with a complexity-priced setup fee; widely described as heavy for firms under ~15 engineers; long implementation |
| **Joblogic** | The closest to you: native UK compliance (F-Gas/REFCOM, gas certificates, SFG20 alignment), genuine PPM depth, software without compulsory hardware, published price (£45–£49/user/month, billed annually) | Vehicle tracking needs separately-sold hardware; contracts reported as 2–3 years auto-renewing; UI dated |
| **Jobber** | Scheduling UX, onboarding, self-serve | Reporting is the standing complaint; reviewers report layout churn without improvement and unhelpful support; **effectively no offline capability**; its written-review average has drifted down (one dataset: 4.81 all-time vs 3.55 over the last 100 written reviews) |
| **Tradify** | Price transparency, no contract, free setup, genuinely simple | Thin on assets, compliance, PPM, costing and portal — a one-van-to-ten-van tool, not a CAFM |
| **ServiceTitan** | Deepest commercial/residential feature set; `Atlas` AI assistant that takes actions, not just answers | Cost and learning curve are the two dominant complaints; QuickBooks integration friction; its **mobile app had 82% of 162 reviews at 1–3 stars** in one low-star study, vs 31% for Jobber's |
| **MRI Evolution / Planon / Concerto** | Estate-scale asset and space data, SFG20 regimes via Facilities-iQ API, ERIC/PAM statutory reporting, offline mobile | Enterprise price and implementation; built for the client-side FM, weak as a contractor's commercial system |

### 3.3 The universal failure modes

Across 1,589 low-star field service reviews, **reliability — crashes, freezes, "doesn't work" —
is the largest complaint category at 21%**. Offline/sync is the second. Reporting is third.
Nobody in this market loses because they lacked a feature; they lose because the app crashed on
site, the sync dropped an engineer's form, and the monthly report did not tie out.

**That is the whole opportunity.** Not more features — v1 already has more features on paper
than Tradify will ever have. The opportunity is a system where the mobile app never loses work,
the numbers reconcile, and the AI does something.

### 3.4 What the competition's AI actually is

Be clear-eyed, because this is where you have said you want to differentiate.

- **Simpro Group** shipped *Lightning* (May 2026) as an AI layer across Simpro, BigChange and
  AroFlo — dispatch prep, documentation, customer summaries, BigChange's `JobScribe` voice
  notes — then *RAIN*, reportedly 100+ AI enhancements with a shared assistant called `Cooper`.
- **ServiceTitan** has *Atlas*, pitched as a sidekick that answers questions and takes actions,
  sold through paid tiers and add-ons.
- **Salesforce Field Service** has the broadest AI capability and needs the most configuration.

Three things are true about all of it. (1) It is almost all 2026-vintage and shallow — agents
that draft text and summarise. (2) **No vendor publishes measured outcomes** — not first-time-fix
rate, not dispatch time, not callback reduction. (3) It is priced as a premium tier, because
vendors are still testing what customers will pay. Analysts expect these agent features to
reach the mid-market within 12–24 months.

So "integrated AI" is not a differentiator by 2027. **AI that is measurably in the critical path
of the work, with the numbers published, is.** See §6.

### 3.5 The position I would take

> **The compliance-grade CAFM for UK FM contractors who are too complex for Tradify and
> too sane for BigChange.** Joblogic's compliance depth, Simpro's costing honesty,
> Tradify's transparency, a mobile app that genuinely cannot lose work, and AI that
> closes the loop rather than narrating it.

Concretely, that means committing to:

1. **UK hard FM compliance as the wedge.** SFG20 (licensed, via Facilities-iQ API — do not
   transcribe it), statutory evidence, certificates with competency and expiry, L8, LOLER,
   BS 5839, BS 5266, EICR, F-Gas. This is the one area where Joblogic is the benchmark and
   everyone else is thin.
2. **Published pricing and a monthly option.** Joblogic's 2–3 year auto-renew and BigChange's
   contract complaints are the loudest recurring grievance in their own review sets. Undercut
   it with a price on the website and a 30-day rolling tier. It costs you nothing and it is the
   first thing a buyer who has been burned will look for.
3. **Hardware-optional.** Joblogic sells software without compulsory hardware and markets it;
   BigChange's bundled-hardware licence is a frequent objection. Phone GPS first, telematics
   integration second, no mandatory boxes.
4. **Two-sided from day one.** You are a contractor's system that *talks to* MRI Evolution,
   Planon, Elogbooks and Concerto. Inbound work order integration is a moat the SME tools do
   not have and the enterprise CAFMs will not build for you.

---

## 4. Domain model for v2

This is the part that must be right before any UI is written. 25 aggregates; the eight marked
**NEW** are the ones v1 lacks entirely and cannot be retrofitted cheaply.

### 4.1 Tenancy and identity

- **`Organisation`** — the tenant. Every other table carries `orgId`, every index leads with it,
  and Postgres **row-level security** enforces it so a forgotten `where` clause cannot leak.
- **`User`** — belongs to an org, has one or more `Membership`s.
- **`Membership`** **NEW** — `(userId, orgId, role, scopes[])`. Separates "who you are" from
  "what you can do here", and lets a client contact or a subcontractor hold a scoped membership
  rather than being a different kind of object.
- **`Team`**, **`Skill`**, **`Certification`** **NEW** — `Certification` carries issuer, number,
  issued/expiry dates and evidence. This is what makes "only a Gas Safe engineer can close a
  gas job" and "warn 60 days before an 18th Edition lapses" possible. v1's `User.skills:
  String[]` cannot.

### 4.2 Commercial frame

- **`Contract`** **NEW** — client, sites in scope, term, renewal date, value, coverage calendar
  (hours, bank holidays, out-of-hours), billing model (fixed PPM fee / reactive-on-application /
  schedule of rates / T&M), uplift rules.
- **`ServiceLevel`** **NEW** — per contract, per priority: response target, attend target, fix
  target, measured against the coverage calendar, with explicit **clock-stop reasons** (awaiting
  client access, awaiting parts, awaiting quote approval). Without clock-stops your SLA report
  is wrong and the client will prove it.
- **`RateCard`** / **`ScheduleOfRates`** / **`PricebookItem`** — labour rates by trade, band and
  time-of-day; SOR line items; markup rules.

### 4.3 Place and plant

- **`Client`** → **`Site`** → **`Building`** → **`Floor`/`Space`** — a real hierarchy. v1 jumps
  straight from site to asset.
- **`Asset`** — with `parentAssetId` (an AHU has filters, a lift has a controller),
  criticality, statutory flag, condition grade, replacement cost, expected life, QR/NFC tag,
  and a lifecycle log.
- **`MeterReading`** **NEW** — run hours, kWh, pressure, temperature. Required for condition-based
  maintenance and for any ESG claim that will survive scrutiny.

### 4.4 Work — the critical change

```
Request → Job → Visit(s) → Task(s) → Evidence
                   ↓
            TimeEntry / PartUsage / Expense  →  Cost
                   ↓
            JobCharge → Invoice line
```

- **`Job`** — the commercial unit of work: client, site, contract, priority, SLA clock, status.
- **`Visit`** **NEW** — the operational unit: one attendance window, one or more assigned people,
  travel start/arrive/leave timestamps, outcome (`fixed` / `return required` / `parts on order`
  / `no access` / `quote required`). **This single entity unblocks multi-visit jobs, multi-engineer
  jobs, subcontracted second visits, per-visit SLA, travel-time costing and honest utilisation.**
- **`Task`** — the checklist items within a visit, generated from PPM schedules or job templates.
- **`FormTemplate` / `FormResponse`** **NEW** — versioned, structured forms with typed fields,
  conditional logic, required photos and signatures. Not a PDF, not a free-text note. This is how
  a job sheet, a RAMS acceptance, an L8 temperature log and a service certificate all become
  queryable data rather than attachments nobody can report on.
- **`Evidence`** **NEW** — photos, signatures, readings, documents, each bound to a task or form
  field, each with capture timestamp, device, and geolocation. Immutable once synced.

### 4.5 Maintenance and compliance

- **`MaintenanceRegime`** **NEW** — the SFG20 (or in-house) schedule set, **versioned**, with its
  source and licence reference. Pull from Facilities-iQ's API; version it so that when SFG20
  changes a frequency you can show which version a past job was done to.
- **`PPMSchedule`** — regime applied to an asset or asset class under a contract, with frequency,
  tolerance window, and forward generation.
- **`ComplianceRequirement`** / **`ComplianceRecord`** — the statutory obligation per site/asset,
  and the evidence satisfying it.
- **`Certificate`** **NEW** — typed (LOLER thorough examination, EICR, gas safety, F-Gas,
  emergency lighting duration test, fire alarm service), with issuing engineer, their competency
  at the time of issue, issue and expiry dates, pass/fail, defects raised, and the generated PDF.
  This is the artefact the client's auditor asks for and the one v1 models as a nullable string.

### 4.6 Money

- **`Quote`** → **`QuoteRevision`** → approval → `Job`.
- **`PurchaseOrder`** / **`SupplierInvoice`** **NEW** — so subcontractor and materials cost lands
  against the job.
- **`CostLine`** **NEW** — the unified ledger: labour (from `TimeEntry` × rate), materials (from
  `PartUsage`), subcontractor (from `SupplierInvoice`), expense, travel. Every line references
  its job and visit.
- **`Invoice`** / **`InvoiceLine`** — typed lines with a foreign key to `CostLine`/`JobCharge`.
  **Money as `Decimal(12,2)`**, never `Float`. Application + recurring contract billing runs.
- **`Payment`**, **`CreditNote`**.

Margin then falls out of the schema instead of being a number someone types into a spreadsheet —
and it is reportable **per division, per contract, per client, per engineer**, which is exactly
the gap BigChange's own reviewers complain about.

### 4.7 Cross-cutting

- **`AuditEvent`** — append-only, every mutation, actor, before/after, request id.
- **`Notification`** / **`CommunicationEvent`** — one outbox for email, SMS and push.
- **`Integration`** / **`WebhookDelivery`** — Xero/QuickBooks, Facilities-iQ, telematics, and
  inbound client CAFM work orders.
- **`AIAction`** **NEW** — every AI tool call: inputs, outputs, model, cost, who approved it,
  what it changed. Both the audit trail and the dataset you need to prove the AI works.

---

## 5. Technical architecture

**Keep:** Next.js 16 + React 19, TypeScript, Postgres + Prisma, Tailwind + shadcn/ui, Anthropic
SDK, Resend. These are right. Ship Vercel + Neon/Supabase Postgres.

**Change:**

1. **Server-first rendering.** Server Components fetch data directly; client components only for
   genuine interactivity (schedule board, map, forms). Server Actions or a typed tRPC layer for
   mutations, not 54 hand-rolled `route.ts` files each re-implementing auth.
2. **One authorisation boundary.** A single `withAuth({ roles, scopes })` wrapper that resolves
   org and membership and returns a tenant-scoped Prisma client. Plus Postgres RLS as the
   backstop. Nothing touches the database except through it.
3. **A real offline engine for mobile.** Local-first store (SQLite via OPFS, or an IndexedDB CRDT
   layer), a durable mutation queue with monotonic sequencing, idempotency keys on every write,
   explicit conflict resolution (not last-write-wins — the sources are clear that silently
   dropping one of two offline edits is a top complaint), background sync, and **visible sync
   state on every screen**. Photos go to IndexedDB immediately, upload later, never live in React
   state. Replace `next-pwa@5` with Serwist or a hand-rolled service worker. Treat
   `navigator.onLine` as a hint, never as truth.
4. **Background jobs.** PPM forward generation, SLA breach detection, certificate expiry sweeps,
   dunning, report generation and AI batch work belong on a queue (Inngest or BullMQ), not in
   request handlers or Base44 cron functions.
5. **Testing, because this is a system of record.** Vitest for domain logic (SLA clock, PPM
   generation, cost roll-up, invoice totals — all pure functions, all cheap to test exhaustively),
   Playwright for the five critical journeys, and a seeded multi-tenant fixture so every test
   proves isolation.
6. **Observability.** Sentry, structured logs with request/tenant ids, and a synthetic check that
   completes a job offline every 15 minutes. Reliability is the #1 complaint category in this
   market; treat it as a feature with a dashboard.

**Repo hygiene first.** Delete `legacy-vite/` and `src/`, move `legacy-src-backup/` and `base44/`
to a `reference/` directory with a README stating they are read-only feature reference, rename the
package, and write a real `CLAUDE.md` describing the domain model, the authorisation rule and the
money rule. Right now `CLAUDE.md` contains one line: `@AGENTS.md`. An agent cannot build the right
thing from that.

---

## 6. AI that is functional, not a label

The test for every AI feature: **it either takes an action a human would otherwise have taken, or
it is deleted.** Three tiers.

### Tier 1 — Automations that need no chat (ship first, highest value)

These are not marketed as AI; they just work, and they are where the time is actually saved.

| Feature | What it does | Measure |
|---|---|---|
| **Helpdesk triage** | Inbound email/portal/phone request → classifies trade, priority, site and asset, drafts the job, matches it to the contract SLA, flags duplicates and recalls. Human confirms with one click. | % auto-accepted, time from receipt to dispatch |
| **Job-sheet writer** | Engineer dictates on site; produces the structured form response, the client-facing summary and the recommendation. (BigChange's `JobScribe` is exactly this — match it.) | Minutes per job sheet, % edited before send |
| **Quote from a visit** | Visit outcome + photos + pricebook → a priced quote with options, drafted before the engineer leaves site. | Quote turnaround, win rate |
| **Smart dispatch** | Suggests visit assignment from skills, live certifications, location, SLA risk, contract priority and parts availability — and **explains why**. Dispatcher accepts or overrides; overrides are the training signal. | % accepted, travel miles, SLA attainment |
| **Compliance sentinel** | Watches certificate and PPM expiries across the estate, raises the jobs before they lapse, flags statutory gaps and missing evidence. | Statutory compliance %, overdue count |
| **Invoice reconciliation** | Matches supplier invoices to POs and job costs, flags variance and un-invoiced completed work. | Un-invoiced value, days to invoice |

### Tier 2 — The assistant, done properly

Keep the tool-use architecture from `app/api/ai/assistant/route.ts`, then fix all six problems:

- **Current model**, not `claude-3-5-sonnet-20241022`.
- **Streaming**, so the first token arrives in under a second.
- **Write tools behind confirmation**: reschedule a visit, assign an engineer, raise a quote,
  chase an invoice, send a client update, generate a report. Mutating tools return a *proposed
  change* that the user approves; approval is logged to `AIAction`.
- **Tenant- and role-scoped tools.** Tools receive the caller's scoped Prisma client. An engineer's
  assistant physically cannot read revenue, because the client it holds cannot.
- **Citations.** Every claim links to the rows behind it. "3 jobs breach SLA tomorrow" is a link.
- **Logged and costed.** Every call in `AIAction` with model, tokens, cost and outcome.

### Tier 3 — Predictive (only once you have data)

`pafe_predictFailure` and `pafe_partsForecast` are the right ideas and will be worthless until you
have two years of real failure history. Build the data capture now — `MeterReading`, visit
outcomes, failure modes, parts usage — and ship the models when they can be validated. Do not ship
a failure-prediction screen backed by a heuristic; that is precisely the "sales label" you said you
want to avoid, and your clients' engineers will spot it within a week.

### The differentiator nobody else has

**Publish the numbers.** A per-tenant "AI impact" panel: hours saved on job sheets, dispatch
decisions accepted, SLA breaches prevented, days taken off invoicing — computed from `AIAction`
and real operational data, not estimated. No competitor publishes measured outcomes. Being the
only vendor whose AI claims are auditable *inside the product* is a stronger wedge than any
feature, and it is cheap because the data is already there.

### Cut

The entire marketing/SEO/lead-gen suite — `SEOAudit`, `SEOKeyword`, `SEOCompetitor`, `ContentPost`,
`socialPoster`, `LeadProfile`, `LeadJourneyEvent`, `CampaignAllocation`, `MarketingMetricsDaily`,
`attributionSync`, `contentGenerator`, `leadScoring`, `leadReactivation`. It is a dozen entities and
a dozen functions of a different product, it dilutes the positioning, and no FM contractor will buy
your CAFM because it also posts to LinkedIn.

---

## 7. UX principles

The competition's reviews tell you exactly what to do.

**Office.** One dense, keyboard-driven work surface, not 44 screens. Command palette (`⌘K`) that
can reach any record or run any action. Saved views and filters that persist. Bulk operations
everywhere. Optimistic updates with a real undo. **Never block on a spinner** — server-render the
shell, stream the data. The schedule board is drag-and-drop with live travel-time and SLA-risk
feedback as you drag, and it must stay smooth at 200 visits a day.

**Mobile.** Design it for a cold morning, gloves, one bar of signal, a phone at 12%. One screen
answers "where am I going and what do I do there". Status changes are one tap with a large target.
Forms save every keystroke locally. **Sync state is always visible** — "3 items waiting to send",
never a silent queue. Camera opens in one tap and photos are safe the moment they are taken.
Nothing in the app is ever blocked by the network. Dark mode by default, because vans are dark.

**Client portal.** Most FM clients only want four things: raise a request, see where it is, get the
certificate, see whether you met the SLA. Give them those four, beautifully, with the compliance
dashboard as the hero — it is the thing their own auditor asks them for, and it is the reason they
will renew.

**Reporting.** This is the third-largest complaint category across every competitor, and the one
BigChange is most criticised for. Build it as a first-class query layer over the cost and SLA data:
margin by contract, division, client and engineer; SLA attainment with the clock-stop reasons
itemised; statutory compliance by site; engineer utilisation from real visit timestamps. Scheduled,
branded, exportable, and reconcilable against the accounting system to the penny.

---

## 8. Build sequence

**Phase 0 — Foundations (2–3 weeks).** Repo cleanup. Domain model and Prisma schema with tenancy
and RLS. Auth/authz boundary. Money as `Decimal`. Audit log. Seed data and multi-tenant test
fixtures. CI with migration checks. *Nothing user-visible, and it determines everything.*

**Phase 1 — The operational core (4–6 weeks).** Clients, sites, buildings, assets with hierarchy
and QR. Contracts and service levels with the SLA clock and clock-stops. Jobs, **visits**, tasks.
Schedule board. Server-rendered office UI. *Exit criterion: dispatch a multi-visit job against a
real contract and have the SLA report come out right.*

**Phase 2 — The field (4–6 weeks).** Offline-first mobile: local store, durable queue, conflict
resolution, visible sync state, forms, evidence, signatures. Timesheets from visit timestamps.
*Exit criterion: airplane mode, complete a full job including a form, four photos and a signature,
force-quit the app, reconnect, and lose nothing. Run that as a CI test.*

**Phase 3 — Compliance (3–4 weeks).** Facilities-iQ/SFG20 integration with versioned regimes. PPM
generation and forward planning. Typed certificates with competency and expiry. Compliance
dashboard. Client portal. *Exit criterion: produce an audit pack for a site that a client's auditor
would accept.*

**Phase 4 — Money (4–5 weeks).** Quotes, pricebook, schedules of rates. Purchase orders and
supplier invoices. Cost lines and margin. Application and recurring contract billing. Xero.
*Exit criterion: job margin ties to the penny against the accounting system.*

**Phase 5 — AI (3–4 weeks, then continuous).** Tier-1 automations in the order above, then the
assistant with write tools, then the impact panel. *Exit criterion: every shipped AI feature has a
measured number on the panel.*

**Phase 6 — Integration (ongoing).** Inbound work orders from MRI Evolution, Planon, Elogbooks and
Concerto. Telematics. Public API and webhooks.

Roughly 5–6 months to something genuinely sellable, with a demonstrable product from the end of
Phase 2.

---

## 9. Decisions I need from you

1. **Who is the buyer?** A 15-engineer M&E contractor, a 150-engineer national FM provider, or the
   in-house estates team at the client end? The data model is shared, but the pricing, onboarding
   and reporting emphasis differ sharply. My recommendation: 15–75 engineers, hard FM, UK — the
   seam between Tradify's ceiling and Joblogic/BigChange's floor.
2. **Single-tenant or multi-tenant?** Are you running this for one business, or selling it? v1 is
   single-tenant by accident. Fixing it is cheap now and very expensive in a year.
3. **SFG20 licence.** Are you willing to pay for Facilities-iQ API access? If not, the compliance
   wedge has to be built on statutory standards and your own regimes, and we must not imply SFG20
   coverage we do not have.
4. **Native mobile or PWA?** A PWA can be made genuinely offline-capable and is far cheaper, but
   background sync, camera and push are second-class on iOS. Given that mobile reliability is the
   whole differentiator, React Native/Expo is worth considering for Phase 2.
5. **How much of the Base44 app is in production use today?** If there are live customers, Phase 0–2
   need a migration path and a parallel-run plan rather than a clean rebuild.
6. **Marketing/SEO suite — confirm I can cut it?**

---

## 10. Sources

Vendor-authored unless noted; treat feature and pricing claims accordingly.

- [Joblogic vs BigChange (2026)](https://www.joblogic.com/comparison/joblogic-vs-bigchange) · [Best field service management software (UK, 2026)](https://www.joblogic.com/blog/best-field-service-management-software/) · [Best job costing software for field service, UK 2026](https://www.joblogic.com/blog/best-job-costing-software-for-field-service-uk-2026) — Joblogic
- [10 Best BigChange Alternatives for UK Firms in 2026](https://fieldcamp.ai/uk/alternatives/bigchange/) · [Joblogic Alternatives UK 2026](https://fieldcamp.ai/uk/alternatives/joblogic/) · [Jobber vs ServiceTitan 2026](https://fieldcamp.ai/jobber-vs-servicetitan/) — FieldCamp
- [BigChange Review 2026: Pricing, Limits and Alternatives](https://fervorstudio.ca/news/bigchange-review-pricing-alternatives/)
- [Field service & trades software — 1,589 low-star reviews](https://research.district-ai.com/studies/field_service_trades/) — the most useful quantitative source here
- [Jobber Reviews 2026 (Capterra)](https://www.capterra.com/p/127994/Jobber/reviews/) · [Jobber on Trustpilot](https://www.trustpilot.com/review/getjobber.com?page=6) · [Jobber vs ServiceTitan (TrustRadius)](https://www.trustradius.com/compare-products/jobber-vs-servicetitan) · [ServiceTitan vs Jobber](https://job-dox.com/2024/08/07/servicetitan-vs-jobber/)
- [Best CAFM Software UK (2027)](https://www.concerto.co.uk/spotlight/blog/best-cafm-software-uk) · [Best SFG20 Software (2027)](https://www.concerto.co.uk/spotlight/blog/best-planned-maintenance-software-sfg20) — Concerto, itself a competitor
- [What Is a CAFM System? 5 Best CAFM Software in the UK](https://singu.com/blog/cafm-system/) · [PPM guide](https://comparesoft.com/facilities-management-software/ppm/) · [Planned Preventative Maintenance: UK Guide 2026](https://www.deltafirst.co.uk/blog/planned-preventative-maintenance-guide-uk/)
- [Estates & Facilities Standard Specification for Asset Information Capture](https://www.southampton.ac.uk/~assets/doc/estates-and-facilities/Standard%20Specifications/EF-SPE002%20Estates%20&%20Facilities%20Standard%20Specification%20for%20Asset%20Information%20Capture_rev01.pdf) — University of Southampton; the most neutral source on SFG20-aligned PPM in practice
- [Simpro launches RAIN with AI tools for field service](https://cfotech.news/story/simpro-launches-rain-with-ai-tools-for-field-service) · [AI Agents in FSM Software 2026: What's Worth Turning On](https://augmentedtrades.com/ai-agents-fsm-software-2026/) · [Simpro (Wikipedia)](https://en.wikipedia.org/wiki/Simpro) · [AI Features Every Field Service Software Should Have in 2026](https://gigacatalyst.com/blog/field-service-ai-features-2026)
- [Field service scheduling software: 7 tools compared (2026)](https://www.appfarm.io/blog/field-service-scheduling-software) · [Best Field Service Management Software: 14 Tools for 2026](https://www.simprogroup.com/blog/best-field-service-management-software) — Simpro
- [Offline-First vs Mobile-First: What Apps Get Wrong](https://naturalforms.com/blog/offline-first-vs-mobile-first-what-field-services-software-gets-wrong) · [Offline-First Field Service Apps: Sync, Conflicts and Device Management](https://timelinedigi.com/blog/offline-first-field-service-app-guide) · [Field Service Technician App Offline: Test Before You Sign](https://www.fieldpulse.com/articles/field-service-technician-app-offline/) · [Offline Field Service App for Crews in Low-Signal Areas](https://fieldproof.district-ai.com/offline-field-service-app/) · [Troubleshoot Field Service Mobile App Issues (Microsoft)](https://learn.microsoft.com/en-us/troubleshoot/dynamics-365/field-service/mobile-app/mobile-app-common-issues)
- [Job Management Software for UK Trades: The Real Monthly Cost in 2026](https://whito.co.uk/trades/job-management-software-uk-trades-cost/) · [Joblogic, Simpro or BigChange? Pricing, reviews and when to build your own](https://ridleydigital.co.uk/joblogic-simpro-bigchange-pricing-reviews) · [Joblogic Pricing (2026) and 10 Alternatives](https://identifydigital.co.uk/job-management-systems/joblogic-alternative/) · [7 Best Tradify Alternatives for UK Tradespeople in 2026](https://dashlink.media/tradify-alternatives-uk/)
