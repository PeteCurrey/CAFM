# 2. The marketing, SEO and lead suite is out of scope

**Date:** 2026-12-16 · **Status:** Accepted

## Context

The Base44 build carried roughly a dozen entities and a dozen backend functions of agency
tooling: `SEOAudit`, `SEOKeyword`, `SEOCompetitor`, `SEOKeywordHistory`, `ContentPost`,
`socialPoster`, `contentGenerator`, `LeadProfile`, `LeadEvent`, `LeadJourneyEvent`,
`LeadSource`, `CampaignAllocation`, `MarketingMetricsDaily`, `attributionSync`,
`leadScoring`, `leadReactivation`, `marketingCampaignInsight`.

## Decision

None of it is ported into this repository. It stays in `PeteCurrey/entirecafm`, where the
code and schema remain in git and are recoverable at any time. Nothing is deleted.

## Why

It is a different product inside the system of record. It dilutes a positioning that
depends on being *the compliance one*, and no FM contractor evaluates a CAFM on whether it
also posts to LinkedIn — but a procurement team will wonder what else is half-finished.

## What is kept, because it is genuinely CAFM

- Inbound enquiries landing as `Request`.
- Contract renewal pipeline — `Contract.renewalNoticeOn` already exists for it.
- Quote win-rate reporting from `Quote` and `QuoteRevision`.

That is pipeline for an FM contractor, not marketing automation.

## Consequences

If the marketing tooling is wanted later it is a better product on its own, or a separate
app against this one's public API — not twelve tables in the system of record.
