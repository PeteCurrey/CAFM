# 3. A light, quiet interface in Work Sans

Date: 2026-12-16

## Status

Accepted. Supersedes the dark default introduced with the first screens.

## Context

The first pass at the office screens was dark, on the reasoning that engineers work in vans
and plant rooms and the office runs a wall-mounted dispatch board. That reasoning was about
the *engineer* app. The office application is used all day on desks, under office lighting,
next to spreadsheets and email, and it is the surface a prospective FM company is shown in
a sales demo. It is also, unavoidably, dense: tables of jobs, deadlines and asset registers.

The brief is a crisp, clean, modern interface, with Work Sans Light or Extra Light
throughout, taken from two design references: a near-white canvas, white cards separated by
hairline borders rather than shadows, generous whitespace, large corner radii, pill-shaped
controls, and a single orange accent used sparingly against otherwise grey type.

## Decision

The office application is light by default, and its design language is fixed in
`apps/web/src/app/globals.css`:

- **Surfaces.** A near-white canvas (`--color-surface`) with white cards
  (`--color-surface-raised`) on it. Separation is a 1px hairline (`--color-line`), never a
  shadow. Cards use `--radius-card` (1rem); controls are fully rounded.
- **Type.** Work Sans only, at weights 200 and 300. There is no bold. Hierarchy comes from
  size, colour and space. Page titles are `font-extralight` at `text-3xl`; labels use the
  `.label` class — 12px, extra-light, widely tracked, muted. Numbers, references and
  timestamps carry `.data` for tabular figures.
- **Ink.** Three steps only: `--color-ink` for content, `--color-ink-muted` for labels and
  secondary text, `--color-ink-faint` for the nearly decorative.
- **Accent.** One orange, `--color-accent`. It marks the primary action, the current
  section, and a link. Nothing else may use it.
- **Semantic colour.** Priority and SLA state each have one shape and never borrow the
  other's. Priority is a small dot and a letter. SLA state is an outlined pill, except
  `BREACHED`, which is filled — the one loud thing in the interface. `NOT_APPLICABLE`
  renders as a dash, not an empty pill: nothing owed is not the same as nothing recorded.

The typeface is **self-hosted** (`apps/web/src/app/fonts/`, SIL OFL 1.1). The build
therefore needs no network, and no request leaves a user's browser for a third party when a
page loads — which also keeps the application defensible under a client's own IT review.

Every colour that carries text clears **WCAG AA**, 4.5:1, against both the canvas and a
card, and every colour used as a fill clears 4.5:1 with white on top of it. This is not
only decency: UK public-sector facilities work is tendered against WCAG 2.2 AA, and a
palette chosen by eye does not pass — the first draft of this one failed on six tokens,
including the accent used for every job reference on the board. `scripts/contrast.mjs`
reads the tokens out of `globals.css` and checks them; CI runs it. `--color-ink-faint` is
the single exception, held to 3:1, and is for placeholders and em-dashes only — never for
anything a user has to read.

## Consequences

- A dark theme is not ruled out, but it is a variant to be added deliberately, with the
  light theme as the base. The Expo engineer app (ADR 0001) is a separate surface and may
  well want a dark, high-contrast treatment for outdoor and plant-room use; that is its
  decision to make, not an inheritance from here.
- Because there is no bold weight loaded, a component that reaches for `font-semibold` will
  silently render at 400. That is intended: the constraint is the point.
- Semantic colours were retuned for a light background. Any new state colour must be
  defined in `@theme` and checked against the canvas, not picked at the call site.
