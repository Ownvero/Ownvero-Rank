# ADR-004: Design System (Astryx) & Unslop Product Direction

- **Status**: Accepted
- **Date**: 2026-11-26

## Design System Authority
- **Exclusive UI Library**: Meta **Astryx** (`@astryxdesign/core@0.7.17`, `@astryxdesign/theme-stone@0.7.17`, verified via `@astryxdesign/cli doctor`).
- **Icons**: Single line icon set (`lucide-react`, 16px, 1.5 stroke) aligned in fixed-width columns. Zero emojis anywhere in interface chrome.

## Unslop 5-Line Direction (derived from Ownvero Rank, applied before implementation)
- **Product**: Ownvero Rank is a commercial search, AI visibility, and adaptive optimisation workbench for in-house growth teams and agencies.
- **Character**: Exact, editorial, instrument-grade.
- **World**: Pressroom telemetry and precision cartography — warm stone neutrals (`@astryxdesign/theme-stone`), hairline ink rules, and calibrated data figures.
- **Moments**: (1) The primary multi-engine visibility & organic ranking trajectory chart on the Command Centre and AI Visibility views, where each engine carries a restrained, purposeful series hue; (2) The 10-stage Optimisation Loop & Evidence Inspector showing real diffed content, citation provenance, and measured confidence intervals.
- **Signature**: Calibrated mono provenance tags (`Live`, `Simulated`, `Seed`) paired with hairline tabular-figure readouts and keyboard keycaps (`⌘K`).

## Enforced Unslop Redlines
- 4px spatial grid (`4, 8, 12, 16, 20, 24, 32`), quiet 248px sidebar, fluid main canvas capped at 1520px.
- Sentence case everywhere — zero uppercase tracked labels (`NAVIGATION`, `OVERVIEW` forbidden).
- Weights 400 and 500 (600 sparingly); `font-variant-numeric: tabular-nums` on every metric and table figure.
- Zero purple-on-dark gradients, zero glows, zero decorative badges, zero exclamation marks, zero trailing periods on headings/labels/buttons, zero generic greeting banners.
- Honest data-origin labeling: every screen clearly distinguishes `Seed / Pilot` data from `Live Observed` crawls and `Simulated` predictions.
