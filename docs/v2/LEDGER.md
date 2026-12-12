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
