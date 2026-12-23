# Ownvero Rank V2 completion register

Working branch [completion/ownvero-rank-v2](https://github.com/Ownvero/Ownvero-Rank/tree/completion/ownvero-rank-v2), from [dfc788c7](https://github.com/Ownvero/Ownvero-Rank/pull/3), 14 December 2026. This addendum supersedes individual rows of [coverage](COVERAGE.md) where evidence is newer. No production use or distribution is authorised by a test result.

## Release decision · PARTIAL

**Hold the full READY_FOR_INTERNAL_TESTING designation.** The branch supports a supervised local evaluation with disposable evidence. Do not enable real client sharing, paid schedules, autonomous writes or commercial distribution on the strength of this run. Several requested workflows remain absent, significant scale and access risks remain open, and provider and licensing sign-off are outstanding.

Start with [installation and recovery](INTERNAL-TESTING.md), the [founder acceptance checklist](FOUNDER-ACCEPTANCE.md) and the [workspace comparison](WORKSPACE-REVIEW.html). The [verification record](VERIFICATION.md) identifies the tested code and evidence. The [capability register below](#capability-register) supersedes the older status vocabulary in COVERAGE.md.

## Reconciliation and acceptance

Seven remote heads and 41 reachable commits inspected before starting. Main was dd54b17. The V1 feature and Claude branches are ancestors. PR 1 closed with the PostgreSQL fix present on main. The read-only preview has a separate write-disabled purpose. Draft PR 2 introduces licensing documents only, and explicitly withholds clearance. Draft PR 3 is open at the requested SHA, with no later workbench head. Preserve independent installation and the offline key contract.

| Defect or missing capability | Starting evidence | Acceptance test |
| --- | --- | --- |
| D1 • Unknown spend and provider identity | PROVIDERS.md and security §05 | Reject unknown tariffs before dispatch and keep reported model versions distinct. |
| D2 • Publication, credentials and deletion | Security §§01–05 | Prove project and destination binding, single use approval, tamper rejection, rollback on partial restore, and revocation. |
| D3 • 25 page ceiling | COVERAGE §6 | Persist more than 25 URLs, prove restart recovery, shared host delays, cancellation and safe limits. Verify large inventories separately. |
| D4 • Backlink changes | COVERAGE §9 | A second dated, complete inventory from the same source and scope identifies new and lost pairs. Missing coverage cannot prove loss. Distinguish broken and recovered targets by observed HTTP status. |
| D5 • Local and product evidence | COVERAGE §10 | Keep missing rank points unknown, compare only the same location, coordinates, query, engine and device. Identify a price mismatch by SKU, variant and currency, and show the exact evidence. |
| D6 • Research integrity | Research import and download routes | One imported snapshot on retry, explicit rights and coverage, conflicting replays rejected, sibling projects denied, safe spreadsheet cells and a traceable action. |
| D7 • Measurement and editorial depth | COVERAGE §§8 and 11 | Test dated holdouts, sparse data, conflicting revisions and approval boundaries through user-facing APIs. |
| D8 • Release gaps | LEDGER.md | Reproduce the pinned checkout, run full checks on the changed branch and compare databases after upgrade, backup and restore. Record external blockers separately. |

The tests use the requested API, database, worker and browser interfaces. Local fixtures test contracts. No local result can establish live customer coverage, real charges, cross-vendor accuracy or legal clearance.

## Interface direction

The workspace helps analysts decide which finding warrants action. Preserve the graphite Ownvero Rank themes, compact navigation and evidence tables. Existing research has six tools, several stacked cards and a separate provider lookup. Keep imported evidence in a dedicated table with an explicit source and date, a single comparison selector and a drilldown. Use a restrained accent for the active action and retain unknown values in every view.

## Defect outcomes

| ID | Status | Evidence and residual defect |
| --- | --- | --- |
| D1 | VERIFIED | [Cost and model controls](PROVIDER-COMPLETION.md) reject missing tariffs, guard against stale reservations and preserve uncertain charges for review. Invoice accuracy is EXTERNALLY BLOCKED. |
| D2 | VERIFIED | [Publication bindings](CONNECTOR-COMPLETION.md), [access controls](ACCESS-COMPLETION.md) and [failed restore](evidence/completion/restore-failure.txt) meet the local acceptance tests. A published body, remote reversal and recipient identity need independent checks. |
| D3 | VERIFIED | [Durable crawl tests](CRAWL-COMPLETION.md) cross worker turns, limit host load and publish staged inventories up to 100,000. Acquisition at that size remains PARTIAL. |
| D4–D6 | VERIFIED | [Snapshot checks](../../apps/api/src/snapshots.test.ts) cover comparable history, unknown ranks, product conflicts, permission, retries, denial and later evidence. [Browser journey](evidence/completion/checks/ship-inventory.txt) verifies the link review and workbook. User-supplied coverage can be wrong. |
| D7 | VERIFIED | [Search analytics](ANALYTICS-COMPLETION.md) and [editorial controls](EDITORIAL-COMPLETION.md) cover the specified holdouts and approval boundaries on test data. Future accuracy is unestablished. |
| D8 | PARTIAL | [Verification record](VERIFICATION.md) covers restoration, local services, CPU-specific images and automation. Native ARM64, live-provider qualification and exhaustive accessibility and permissions testing remain open. |
| D9 | VERIFIED | Production audit initially reported nine advisories. [Updated dependency snapshot](evidence/completion/frozen-audit.json) reports zero. [Schema checks](evidence/completion/checks/deps-differential.txt) compare both Zod versions. This snapshot excludes development tools and OS packages. |
| D10 | PARTIAL | [Data quality review](DATA-QUALITY.md) covers previous manual CRM events labelled live, invented aggregate log statuses, missing first-party values and inconsistent report cohorts. New records and exports are corrected. Historical records with ambiguous provenance still require independent review. |
| D11 | VERIFIED | An earlier dark recipient page failed contrast and Content overflowed 3 px at 390 px. The [four client views](evidence/completion/checks/ship-client-report.txt) and [110 initial views](evidence/completion/candidate-visual.json) passed on the updated bundle. |
| D12 | VERIFIED | The local proxy intercepted nginx health checks. Both Docker and Compose now bypass the proxy only for the local check. [Clean AMD64 installation](evidence/completion/checks/amd64-2.txt) passed. |
| D13 | PARTIAL | [Scale results](PERFORMANCE-COMPLETION.md) show a 19.28 s p95 for the initial 100,000-page attention list under shared load. Profile this query and large reports before promising interactive performance. |

## Capability register

Each status applies to the full requested area. A passing local component does not establish end-to-end parity. The numbered sections match the completion brief.

| Area | Status | Available scope | Open gate |
| --- | --- | --- | --- |
| 01 · Mission | PARTIAL | Independent self-hosted application, credentials owned by the operator and offline licence verification retained. | MISSING complete cross-workflow acceptance. EXTERNALLY BLOCKED for distribution clearance and independent market comparisons. |
| 02 · Recovery | VERIFIED | Pinned workbench, remote history, PRs, 0009 PostgreSQL, original test suite and 110-state baseline reproduced. | Main and both draft PRs remain unchanged. |
| 03 · Engineering | VERIFIED | Tests and fixtures drove changes in the existing API, SQL, React, worker and MCP stack. Deterministic local analysis and guarded supplier access remain available. | The [security review](SECURITY-COMPLETION.md) distinguishes automated evidence from independent assurance. |
| 04 · Competition | PARTIAL | [Eleven first-party product comparisons](COMPETITORS.md) cover workflows, cost, available evidence and limitations. | EXTERNALLY BLOCKED for equivalent paid accounts, comparable datasets, task timings and independent outcome quality. |
| 05 · Executive intelligence | PARTIAL | Portfolio comparisons, imported traffic, dated drilldowns, anomaly evidence and distinct ad hoc report sources. | MISSING a configurable cross-domain KPI builder, reliable market share and universal metric-to-observation links. |
| 06 · Keywords | PARTIAL | Discovery and provider contracts, filters, saved research, exact search evidence, clustering, ranking history, page overlap and spreadsheet exports. | MISSING complete city, language, device and engine history, seasonal feature archives, semantic journey maps and deep competitor gaps. Licensed coverage is EXTERNALLY BLOCKED. |
| 07 · Technical SEO | PARTIAL | [Static crawler, checkpoints, host controls, comparisons and change previews](CRAWL-COMPLETION.md). | MISSING isolated JavaScript rendering and subrequest control, complete hreflang, arbitrary CSS/XPath and bounded regex extraction, complete site-level verification and CrUX collection. A full external crawl is EXTERNALLY BLOCKED. |
| 08 · AI search | PARTIAL | [Provider controls](PROVIDER-COMPLETION.md), prompt evidence, imported answers, citation and brand inspection, model provenance and review tasks. | MISSING approved-fact reconciliation, robust uncertainty estimates for language analysis and complete surface coverage. Account-specific probes and consumer observations are EXTERNALLY BLOCKED. |
| 09 · Content | PARTIAL | [Evidence briefs, revision comparison, autosave, planning, approvals](EDITORIAL-COMPLETION.md), guarded dispatch and receipts. | MISSING full semantic competitor inventories, autonomous approved calendar dispatch, independent fact verification and complete remote revision recovery. Live CMS evidence is EXTERNALLY BLOCKED. |
| 10 · Authority and PR | PARTIAL | [Dated link comparison](INVENTORIES.md) identifies change in complete scope and tests a later target status. | MISSING a full link graph, unlinked mention discovery, prospect relationship history, reviewed outreach and Ownvero Leads integration. An authoritative link index is EXTERNALLY BLOCKED. |
| 11 · Local and commerce | PARTIAL | Imported business rank points and offer evidence, missing-rank handling, shared URLs and price, currency and stock conflicts. | MISSING map visualisation, listing consistency, review approval, merchant and category monitoring, Shopify and WooCommerce synchronisation and verified purchase linkage. Property access is EXTERNALLY BLOCKED. |
| 12 · Learning | PARTIAL | Page evidence joins, click-change decomposition, dated forecast tests, intervention reviews and guarded experiments. | MISSING a full entity graph and strategy calibration against representative outcomes. Holdouts and before/after observations cannot establish causality. |
| 13 · Action Centre | PARTIAL | Assignable reviews, queues, retries, audit records, schedules, local specialist operations and specific follow-up verification rules. | MISSING universal action-specific closure checks, one global emergency suspension control and end-to-end scoped Ownvero Automate integration. Stop workers and pause schedules when intervening. |
| 14 · Agency | PARTIAL | Workspace roles, branded exports, weekly HTML archive, project report access with expiry and revocation. | MISSING project-limited staff roles, verified client identities, flexible report templates, regular external delivery, full workload and profitability views. Keep clients in separate workspaces. |
| 15 · Integrations and safety | PARTIAL | [Role, destination, billing and recovery controls](SECURITY-COMPLETION.md), first-party metric validation and signed Ownvero CRM events. | MISSING comprehensive OAuth renewal, durable first-party daily series, a general local model adapter and complete sibling product adapters. EXTERNALLY BLOCKED for live properties, commercial sources, receipt matching and production egress assurance. |
| 16 · Experience | PARTIAL | Astryx, saved views, deep links, desktop and mobile evidence drawers, calendar, comparison views and [reviewed screen pairs](WORKSPACE-REVIEW.html). | MISSING exhaustive nested permission, loading, failure, screen-reader and visual testing. Dense automation cards and structured details in the action drawer still need refinement. |
| 17 · Release | PARTIAL | [Tests, build and recovery](VERIFICATION.md), [measured workloads](PERFORMANCE-COMPLETION.md), installation archives, checksums and founder guide. | MISSING native ARM64 acceptance, production-scale mixed workloads, independent security and operator sign-off. Live qualification and commercial rights remain EXTERNALLY BLOCKED. |

## Conditions for a wider test

1. Demonstrate isolation for individual client and staff roles, independent approval where required, emergency suspension and recovery after an uncertain publication. Demonstrate safe credentials and egress in the target infrastructure.
2. Exercise crawls on permitted properties at representative scale, qualify JavaScript and field-data handling, and repeat high-latency list and report workloads on a controlled host. Record any unresolved limitations.
3. Validate real first-party properties, licensed data rights, source identity, tariff ceilings, actual invoices, CRM outcomes and CMS rollback in authorised environments. Keep unavailable surfaces visibly unavailable.
4. Finish or obtain an explicit change to the requested scope for the missing software workflows above. Rehearse native ARM64 setup and rollback, complete accessibility and permission review, and record a dated [founder decision](FOUNDER-ACCEPTANCE.md). Obtain legal clearance before commercial distribution.

---

## Ownvero Rank V2.1 Addendum (15 December 2026)

Branch `completion/ownvero-rank-v2.1` (from `06bad116673b3d8477063e0be8e371095592eef3`) reconciles the software deficiencies reported above while preserving the honest separation between locally verified engineering controls and externally blocked live/legal gates. See [V2.1-COMPLETION.md](V2.1-COMPLETION.md) for the complete register, exact commit SHAs, and benchmark tables.

- **D13 (Scale & Performance) -> VERIFIED (local PostgreSQL 16.16)**: Statement-triggered page intelligence snapshots (`0015_v21_scale_and_governance`), GIN brand-citation index, and SQL executive summaries reduced 100,000-URL `attention` p95 from `4,270.09 ms` (and `19,283.69 ms` on shared host) to **`14.98 ms`** (285x faster p95), `filtered` p95 to **`255.17 ms`**, and `detail` p95 to **`18.73 ms`** with 100% parity across all segment counts, rows, and evidence assertions.
- **Governance, Client Isolation & Serving Edge -> VERIFIED**: Added project-scoped staff and named `'client'` roles enforced across API, downloads, portfolio, API tokens, and MCP tools; added one-click global emergency suspension (`HTTP 423` + worker fail-closed); added optional dual-approval cosign for destructive deletions; hardened `deploy/nginx.conf` with strict CSP, `/assets/` headers, `server_tokens off`, and `2m` global / `16m` restore-only upload caps.
- **Platform Workflow Depth -> VERIFIED**: Implemented custom CSS/XPath/bounded-regex extraction, reciprocal hreflang, 64-bit SimHash near-duplicates, BFS click depth, source-vs-rendered DOM diff, uncapped crawl issue CSV/XLSX export, canonical-aware keyword cannibalisation, multi-dimensional rank snapshots, durable GA4/GBP daily series, OAuth 2.0 refresh renewal, AI approved-fact reconciliation, prompt-clustered 95% bootstrap CIs, 3-state fan-out/shopping provenance, local OpenAI-compatible model adapter, Ghost/Webflow/Shopify connectors, editorial comments & coverage, approved calendar auto-dispatch, Link Intersect, unlinked mentions, outreach pipeline, NAP consistency, approval-gated Review Inbox, Schema.org Product/Offer vs Feed reconciliation, agency report templates, cross-project workload API, pure-Astryx `LocalRankGridMap` & governance UI, and structured Opportunity evidence tables.
- **Verification**: 50/50 Vitest files (224/224 tests) passed on PostgreSQL 16.16; 49/50 files (222 passed, 2 PG-only skipped) passed on PGlite; `0014` -> `0016` upgrade rehearsal passed with zero data loss; `astryx doctor --built .` passed **27/27 checks (0 warnings, 0 failures)**; `pnpm audit --prod` reported **0 vulnerabilities**.
- **Remaining EXTERNALLY BLOCKED gates**: Live paid provider accounts/invoices, authorised customer GSC/GA4/GBP/CMS properties, native ARM64 hardware boot/rollback, independent third-party penetration testing, and written legal/commercial distribution clearance.

