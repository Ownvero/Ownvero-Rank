# Ownvero Rank V2 • integration ledger

The [completion register](COMPLETION.md) records the next run against the pinned workbench, including the current branch, checks and release decision.

This is a draft for review. The dated V1 release reports describe a different build. Commercial sign-off remains outstanding in the upstream [licensing review](https://github.com/Ownvero/Ownvero-Rank/blob/c8752c8/COMMERCIAL-LICENCE-AUDIT.md).

## Baseline • 12 December 2026

Inspected all six remote heads and v1.0.0. Use main dd54b17. The v1 and hardening heads are ancestors, the CI repair has the same tree, the preview disables writes, and compliance c8752c8 adds documents only. Inspected AGENTS.md, workspace manifests, APIs, workers, storage, migrations 0001–0005, view flows, tests and release reports. The active substrate is three applications, seven shared packages and the optional Python utility. Keep API compatibility for non-web consumers. Keep tenant scope and all paid and external actions behind existing server authorisation.

| Baseline check | Measured locally |
| --- | --- |
| [pnpm check](evidence/base-check.log) | 65 passed, two database-only cases skipped, quantitative benchmarks and three Python tests passed |
| [Real PostgreSQL 17.3](evidence/base-pg.log) | 11 passed including isolated migration database and 30 concurrent budget claims |
| [Production](evidence/base-build.log) and [Vercel output](evidence/base-vercel.log) | Built with Node 22.23.4, pinned pnpm 12.21.0, frozen lockfile. Vercel build ran without a migration URL. |
| [Browser](evidence/base-browser.log) and [before](evidence/before.png) | 12 checks on a disposable local demo with the Linux-only executable path adapted to system Chrome. Zero reported errors after sign-in. |
| [Astryx](evidence/base-doctor.log) | 25 passed, 2 warnings, zero failures |

## Contract decisions

Preserve the legacy overview endpoint. Use a bounded web read and a tenant-scoped research query for large inventories. Saved filters use the existing user-owned saved_views record. Keep the synchronous crawl contract and extend queued jobs independently. Do not introduce mandatory providers. External credentials, commercial clearance and deployment remain separate gates.

## Data milestone

GET /api/portfolio accepts range and optional source with server-enforced tenant selection. [Period tests](../../apps/api/src/portfolio.test.ts) cover disjoint windows, empty sources, demo isolation, conversion-only sums and organic exclusion. The web overview requests view=workspace for the 200 highest demand keywords and 100 most recent audits with full counts. Only the full legacy endpoint keeps the original unbounded inventories. Graph and cluster detail in the compact read use the sample. Migration 0006 adds indexes only.

## Durable crawl milestone

[Worker](../../apps/api/src/job-runtime.ts), [frontier](../../packages/search-infra/src/site-crawler.ts), [recovery](../../apps/api/src/crawl-jobs.test.ts) and [policy cases](../../packages/search-infra/src/crawl-policy.test.ts). POST to the project crawls/queue endpoint, monitor jobs, then cancel through the existing job API. Progress lives in the job result, guarded by lease and trimmed for public job responses. The queued path needs a worker or cron. It supports 25 pages, six sitemap requests, 2 MiB bodies and checkpoint limit, same-origin redirects and per-job spacing. Recovery uses simulated HTML against local PostgreSQL. No Chromium execution or cross-worker host throttle.

## Search, measurement and workspace

- [Research](../../apps/api/src/research-grid.ts) uses server pagination, literal search, intent, provenance and rank movement, column controls, history and tenant-scoped cluster assignment. [Tests](../../apps/api/src/research-grid.test.ts) cover scope, input, imports, budgets and exports. CSV reads in batches by ID and can reflect concurrent changes. [Scale evidence](PERFORMANCE.md) includes the cost of index migration 0007.
- [Outcome measurement](../../apps/api/src/outcomes.ts) requires disjoint, complete live cohorts, stable recorded versions and conservative uncertainty bounds. [Tests](../../apps/api/src/outcomes.test.ts) include single-use learning and transaction rollback. Creation time is an intervention proxy. The comparison cannot establish causal impact.
- [Provider evidence](PROVIDERS.md) distinguishes returned model identity and citation annotations. [Research matrix](COMPETITORS.md) covers documented workflows, costs, licensing questions and adoption decisions.

## Interface milestone

[Shell](../../apps/web/src/App.tsx) and [routing](../../apps/web/src/navigation.ts) restore membership-checked tenant, project, route, time window, tabs, query and evidence drawers. [Overview](../../apps/web/src/views/Overview.tsx) separates conversion value from enquiries, and no data from zero. [Keyword grid](../../apps/web/src/components/ResearchGrid.tsx) provides bulk operations and exports. [Editor](../../apps/web/src/views/OpportunitiesAndContentViews.tsx) stores up to five earlier drafts within a 512 KiB history cap and uses guarded draft-only autosave. [Revision tests](../../apps/api/src/content-revisions.test.ts) cover concurrent saves and approval status. The saved view record is scoped to the signed-in user and workspace.

## Integration checkpoint · 12 December 2026

[Draft PR 3](https://github.com/Ownvero/Ownvero-Rank/pull/3) targets main from `feat/signal-v2-workbench`. The [requirement ledger](COVERAGE.md) maps all 15 sections to implementation, test paths and remaining work. Start with the [security review](security_best_practices_report.md) and [operator guide](ARCHITECTURE.md) before enabling writes or migrating an installation.

| Area | Evidence and decision |
| --- | --- |
| Approval and publication | `0cebd14` serialises [local decisions](../../apps/api/src/app.ts). `7e4b2e0` binds the exact evidence, connector, project and revision, claims the operation before dispatch and verifies rollback metadata. [Publication fixtures](../../apps/api/src/publication-guard.test.ts) check concurrent decisions and uncertain results. Resubmit legacy unsigned approvals. Reconcile ambiguous receipts manually. |
| Schedules | `5bf5a92` fixes creation and display fields and adds validated rank and report schedules. [API tests](../../apps/api/src/api.test.ts) prove a cost preview creates no schedule and an authenticated tick generates downloadable HTML. [Browser](../../scripts/v2_browser_check.py) checks creation, pause and confirmed removal. No mail delivery. |
| Reports and imports | [Tests](../../packages/content-execution/src/reporting.test.ts) cover text cell safety, source filtering, conversions, latest readiness and missing values. New automated and manual executive reports share a calculation. Existing archives and the legacy overview API retain older semantics. V1 word-range metadata remains for compatibility. Future briefs omit the fixed summary length from required sections. |
| Metered operations | The [guard](../../apps/api/src/metered-execution.ts) rejects collisions across projects, operations and parameters. A [regression test](../../apps/api/src/hardening.test.ts) reuses a key without causing another provider request. Keys and tariff estimates do not establish live provider access or a hard cap on invoices. |

### Verification record

The code and test checkpoint is `0c5f78b`. The Chrome captures used `5bf5a92` plus the updated journey scripts. The only subsequent product edit changes one checklist instruction for newly generated briefs. Historical briefs retain their original text. Local execution used Node 22.23.4, pnpm 12.21.0, PostgreSQL 17.3, Python 3.13, Playwright 1.66.0 and system Chrome 158.0.8127.108 on an Apple M2 with 8 GiB memory. Logs omit local home and checkout paths.

| Gate | Status | Result |
| --- | --- | --- |
| [Frozen installation](evidence/frozen2.log), [production build](evidence/final-build.log), [Vercel output](evidence/final-vercel.log) | LIVE VERIFIED | Build Output API v3 applied migrations 0001–0007 to an empty local database. The web entry chunk is about 1.82 MB minified, 559 kB gzip, above Vite’s warning threshold. No hosted deployment. |
| [pnpm check](evidence/final-check.log) | LIVE VERIFIED | All workspaces typechecked. 108 Vitest cases passed, two PostgreSQL-only cases skipped here, three Python cases passed. [A parallel run](evidence/parallel-check.log) timed out starting six PGlite suites during a build. Capped workers at three and allowed 30 seconds for setup. Reran the entire gate successfully. |
| [Measured algorithm suite](evidence/deterministic.md) | SIMULATED | All targets passed on labelled fixtures, held-out samples and a synthetic reward model. Results are specific to those cases. |
| [pnpm test:pg](evidence/final-pg.log) and [pnpm test:pg:api](evidence/final-pg-api.log) | LIVE VERIFIED | 11 jobs and database cases, including the two PostgreSQL-only cases. Nine API suites passed 47 tests with disposable server databases. Some pure and embedded cases overlap the default run. Do not sum these totals. |
| [Upgrade](evidence/final-upgrade.log) and [full backup and restore](evidence/final-restore.log) | LIVE VERIFIED | A V1 clone advanced from five to seven migrations. A second run applied none. All 54 data rows in 28 tables were unchanged. The packaged shell scripts separately dumped and restored the exercised demo to an empty database. Checksum passed, 74 rows across 29 tables including migration history matched. Each comparison used a SHA-256 digest of sorted JSON rows per table. No production records or vault secrets were present. |
| [Baseline journeys on V2](evidence/final-browser.log) and [additional journeys](evidence/final-v2-browser.log) | LIVE VERIFIED | 12 and 11 checks passed on a standalone demo with zero reported browser errors. These include navigation, CSV contents, binary PDF, saved views, audit inspection, queue cancellation, approvals, restoration, scheduling and a missing-key API response. No worker ran during the cancellation journey. Queue recovery was tested separately. |
| [Visual and accessibility scan](evidence/checks.json) and [Astryx Doctor](evidence/final-doctor.log) | LIVE VERIFIED | 100 initial route states across ten sections, five widths and two themes. No wrong themes, detected page overflow, exposed controls outside the viewport, console errors or axe violations. Doctor passed 27 checks with zero warnings or failures. |
| [Scale tests](PERFORMANCE.md) | LIVE VERIFIED | Real timings with synthetic data. A 100,000-URL audit inventory, 100,000 current keywords and 1,000,000 rank snapshots. Keyword history p95 dropped from 223.80 to 2.55 ms after migration 0007. Filtered grid p95 was 27.11 ms. Storage and insertion costs increased. |
| [Docker production images and service startup](https://github.com/Ownvero/Ownvero-Rank/actions/runs/48910286813) | LIVE VERIFIED | GitHub Actions at `5bf5a92` built runtime and web targets, started isolated Compose services, checked proxied API and web health and confirmed the worker startup message. [Local Docker](evidence/docker.log) was unavailable. No images were published. Check the PR for CI on subsequent commits. |
| Provider observations, external CMS and rollback, signed events | CONTRACT VERIFIED | Local fixtures exercise the adapter and connector boundaries. No paid observations, real third-party writes, client mail, or production secrets. |
| Accessibility conformance, security and feature completeness | PARTIAL | [Coverage](COVERAGE.md) and [security](security_best_practices_report.md) track open work. The scans exclude most nested states, screen-reader use, zoom and cross-browser interactions. |
| External datasets, public launch and commercial distribution | BLOCKED | Require verified rights, live account testing, credential destination controls, reliable recovery and release review. |

### Visual review

The [V1 overview](evidence/before.png) and [V2 overview](evidence/overview-1440-light.png) show fictional data. Screenshots after actions have extra tasks and saved records. Screen comparisons demonstrate layout and state, never commercial improvement. During review, the research grid, breakpoint-specific tab selector, mobile metric strip, theme controls and owner labels were adjusted. The final overview was inspected at each size. Additional desktop and phone views were sampled. The [scan](../../scripts/visual-check.py) covers all initial section states with axe-core 4.11.1 using WCAG A and AA tags. The run took a median 175 ms per axe scan and p95 288 ms. Scrollable data regions are intentional. The downloadable evidence pack also contains complete, unscaled captures of all 100 states.

| Width | Light | Dark |
| --- | --- | --- |
| 1920 | [Desktop](evidence/overview-1920-light.png) | [Desktop](evidence/overview-1920-dark.png) |
| 1440 | [Workspace](evidence/overview-1440-light.png) | [Workspace](evidence/overview-1440-dark.png) |
| 1280 | [Laptop](evidence/overview-1280-light.png) | [Laptop](evidence/overview-1280-dark.png) |
| 768 | [Tablet](evidence/overview-768-light.png) | [Tablet](evidence/overview-768-dark.png) |
| 390 | [Phone](evidence/overview-390-light.png) | [Phone](evidence/overview-390-dark.png) |

Additional journeys show [portfolio](evidence/13_portfolio.png), [research](evidence/research-1440-light.png), [phone research](evidence/research-390-dark.png), [keyword evidence](evidence/14_keyword.png) and [revision comparison](evidence/15_revisions.png).

### Resume without repeating discovery

1. Check out `feat/signal-v2-workbench`, inspect PR 3 and compare `git log origin/main..HEAD` with the checkpoints. The pinned dependency graph no longer requires the Stone theme. The product version number stays unchanged pending release.
2. Reconcile the open high-priority findings in the [security review](security_best_practices_report.md). Keep publication disabled in production until egress, credential binding, reconciled receipts and client permissions are verified. Review the legacy destructive endpoints and tenant-level restore separately from the verified PostgreSQL shell scripts.
3. Use [coverage stages A–F](COVERAGE.md#resume-order) for downstream work. Extend source-consistent reporting and analytics, the editor, worker containment and specialist coverage before expanding licensed observations. Validate on representative infrastructure with genuine supplier permissions.
4. Follow the [operator checks](ARCHITECTURE.md#verification-checklist) and record evidence for the exact candidate. Keep this PR in draft until security, access, accessibility and product scope are reviewed.

## Second integration pass · 12 December 2026

This pass builds on the initial draft at `52954b9`. The verification record above describes the original checkpoint. Migrate through **0009_page_evidence_indexes** before running this code. The 0008 table stores tenant and project scoped query/page/day rows from first-party CSV files. A revised [page API](../../apps/api/src/page-intelligence.ts) combines exact-URL evidence and persists human-started review tasks. [Website comparisons](../../apps/api/src/website-investigation.ts) avoid treating absent URLs as resolved defects. The new suites are part of `pnpm test:pg:api`.

### Product changes

| Revision | Working path | Evidence |
| --- | --- | --- |
| 7e983fd and adb9a7f | [Search performance](SEARCH-PERFORMANCE.md), [answer investigation](ANSWER-EVIDENCE.md), [crawl comparison](WEBSITE.md) and [page evidence](PAGES.md) | [Imported data](evidence/second/search-performance.png), [paired answers](evidence/second/visibility-compare.png), [two audits](evidence/second/website-audit-comparison.png) |
| 5fe0280 | Dashboard and worklist, conversion coverage, captured evidence and verification | [Coverage](evidence/second/overview-coverage.png), [drawer](evidence/second/page-evidence-desktop.png), [review](evidence/second/page-review-desktop.png), [phone](evidence/second/page-review-390.png) |
| 8376d9b and 80d9412 | Collapsible navigation, split section loading and indexed page details | [100,000 URL run](PAGE-BENCHMARK.md), [sample and gap tests](../../apps/web/src/pulse.test.ts) |
| edb9c35 | Keyboard navigation from a missing-audit alert, tablet and phone onboarding | [Interaction checks](evidence/second/overview-check.log), [Chrome overview](evidence/second/overview-1440-light.png), [phone](evidence/second/overview-390-dark.png) |

### Verification on the second pass

- [Frozen install](evidence/second/install.log) and [pnpm check](evidence/second/check.log) passed with 134 tests, two database-only skips, [quantitative benchmarks](evidence/second/benchmarks.md) and three Python checks. [PostgreSQL 17.3](evidence/second/pg.log) passed 11 jobs and database cases. [API on PostgreSQL](evidence/second/api.log) passed 62 cases, including concurrent review creation and source isolation. Counts overlap across database engines.
- [Build](evidence/second/build.log), [Vercel build against a disposable database](evidence/second/vercel.log) and [Astryx Doctor](evidence/second/doctor.log) passed. The latter reported 27 passes, zero warnings and zero failures. [GitHub Actions on edb9c35](https://github.com/Ownvero/Ownvero-Rank/actions/runs/48915551099) passed all 23 steps, including PostgreSQL 16, image builds and a production Compose smoke test.
- [Migration](evidence/second/upgrade.log) from a populated local 0005 copy through 0009 preserved the contents of 28 original data tables and all 54 rows. The second run applied nothing. A [separate checksum-verified restore](evidence/second/restore.log) compared every public table by the SHA-256 of sorted JSON rows. All 30 tables and 134 rows matched, including 42 search records and nine migration records. No backup data is included.
- [Core Chrome journey](evidence/second/e2e_browser_check.log) and [extended journey](evidence/second/v2_browser_check.log) passed 12 and 11 checks. [Investigation checks](../../scripts/overview-check.py) exercised another 20 states including open selectors, Back, side navigation and mobile dialogs. [The review journey](evidence/second/pages-check.log) created one review and checked saved values after a reload. [Search](evidence/second/search-performance-check.log) downloaded the template and imported 42 fixture rows twice without double counting. [Website](evidence/second/website-check.log) verified two resolved rules and remaining issues using pasted HTML. [Visibility](evidence/second/visibility-check.log) checked local comparisons, disabled provider behaviour and input validation with probe submission blocked.
- [110 initial states](evidence/second/checks.json) covered 11 sections, both themes and 1920, 1440, 1280, 768 and 390 widths. No axe violations, recorded browser errors, horizontal overflow or out-of-bounds controls were found in the final checks. [Automation was checked again](evidence/second/automation-visual.log) after a loading skeleton appeared on a 1280-wide capture. The final matrix substitutes that one fully loaded state. The scan covers the configured WCAG tags. It cannot establish full accessibility conformance.
- Early runs exposed a stale authentication response during workspace switching, sidebar controls visible while collapsed and a clipped Cancel action. The revised shell and tests address these. An ambiguous browser selector also found a hidden priority instead of the project control. The journey now checks the exact accessible button name. Main feature suites ran on the application through 80d9412. The subsequent onboarding copy and layout fix was built and verified in the full visual matrix. The full 110-state scan precedes the follow-up below.

### Rechecking a changed URL

The [search-to-review journey](evidence/second/search-performance-check-extra.log) adds a sixth check using a new local fixture. It follows an imported search result from the [dashboard](evidence/second/imported-overview.png) into a review and applies a different HTML snapshot. After reload the [comparison](evidence/second/review-comparison.png) retains the original eight defects and shows the latest six. Both columns display 14 clicks through 14 March 2025. The first summary is labelled as historical. This is a controlled application check with fictional data. It does not measure a ranking change.

The follow-up adds the import end date to the investigation response and saved review. Earlier snapshots remain readable. [Nine focused checks](evidence/second/final-recheck.log), [the existing review on mobile and desktop](evidence/second/pages-check-extra.log), [production build](evidence/second/build-extra.log) and [Doctor](evidence/second/doctor-extra.log) passed. Page lookup timings were recorded before the additive date field. [The prior checkpoint](https://github.com/Ownvero/Ownvero-Rank/actions/runs/48916085986) passed 23 CI steps. Check the PR for the latest head.

### What remains open

All screenshots use local fictional records. No live Google extraction, paid answers, external crawling campaign or external publication was performed for this pass. Missing coverage is distinct from a resolved defect. Exact URL joins provide context for review and cannot establish causality. Repeat with an authorised real property and a separate test installation before drawing customer conclusions. The [security findings](security_best_practices_report.md), [coverage map](COVERAGE.md) and [deployment checklist](ARCHITECTURE.md) remain the handoff for production work.
