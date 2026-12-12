# SIGNAL V2 • integration ledger

This is a draft for review. The dated V1 release reports describe a different build. Commercial sign-off remains outstanding in the upstream [licensing review](https://github.com/Ownvero/Seo-Signal/blob/c8752c8/COMMERCIAL-LICENCE-AUDIT.md).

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
