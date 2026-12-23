# Ownvero Rank V2 requirement coverage

Read the [14 December register](COMPLETION.md) first for changed capabilities and remaining requirements. The rows below preserve the earlier baseline.

Use this alongside the [integration ledger](LEDGER.md) for run results, screenshots, commits and release gates. The [architecture notes](ARCHITECTURE.md) describe deployment and migration decisions. The [competitor matrix](COMPETITORS.md) records external evidence and proposed acceptance tests. The [provider review](PROVIDERS.md) and [performance report](PERFORMANCE.md) bound the claims below.

Status applies to the **specific scope** in each row. LIVE VERIFIED means an actual local runtime or database check in the cited evidence. CONTRACT VERIFIED means a local test of behaviour, including HTTP fixtures. SIMULATED means a synthetic input or proxy outcome. PARTIAL means narrower functionality or incomplete verification. MISSING means no implemented workflow identified. BLOCKED means the named prerequisite is unavailable. No row certifies a paid account, production traffic, commercial clearance or release readiness.

Paths use [api](../../apps/api/src/), [web](../../apps/web/src/), [views](../../apps/web/src/views/), [search](../../packages/search-infra/src/), [ai](../../packages/ai-visibility/src/), [intel](../../packages/intelligence/src/), [content](../../packages/content-execution/src/), [db](../../packages/db/src/), [jobs](../../packages/jobs/src/) and [contracts](../../packages/contracts/src/) as source roots. Test files cover the indicated implementation only. A dash means no dedicated implementation or test. Browser references use [journeys](../../scripts/e2e_browser_check.py), [V2 journeys](../../scripts/v2_browser_check.py) and [visual checks](../../scripts/visual-check.py). Screen names match route keys and capture filenames. See the ledger for retained images, starting with [before](evidence/before.png).

## Resume order

| Stage | Work that can be resumed independently | Evidence needed to close |
| --- | --- | --- |
| A | Correct data provenance, spending limits and isolation before expanding collection or distributing reports. | Compare UI, downloads and scheduled totals on one mixed-source fixture. Exercise failure, concurrent reservation and denied access. |
| B | Finish local workspace, portfolio, research and editorial journeys. | Reload saved state, switch roles, edit conflicting drafts, recover versions and export the same filtered results. |
| C | Extend the worker, crawler, technical findings and action lifecycle. | Restart mid-fetch, race cancellation, reject unsafe destinations and prove a fix through a second crawl. |
| D | Extend measurement, graph retrieval and forecasting. | Freeze cohorts and holdouts, record interventions, test exclusions and publish calibration against observed outcomes. |
| E | Validate authorised external providers, then build local, commerce, authority, publishing and agency extensions. | Record data rights, real costs, redacted responses, reconciliation and a reversible sandbox write where supported. |
| F | Repeat integration, security, scaling, visual and release gates after each milestone. | Keep logs, reviewed screenshots, restore evidence, exact commit and unresolved blockers in the ledger. |

## 1. Engineering doctrine

| Scope | Status | Implementation and checks | Remaining work |
| --- | --- | --- | --- |
| Baseline inspection, compatibility and incremental delivery | PARTIAL | [Baseline and contract decisions](LEDGER.md), `AGENTS.md`, `api/app.ts`, `api/api.test.ts`, `db/migrations.pg.test.ts` | F · Rehearse upgrades on a restored customer-shaped database and compare legacy clients and exports. |
| TypeScript, React, Fastify, PostgreSQL, workers, Astryx, offline use | PARTIAL | `package.json`, `api/worker.ts`, `web/astryx-themes.ts`, `contracts/licensing.ts`, `api/hardening.test.ts` | F · Validate disconnected installation, image startup and licence recovery. |
| Compute first, dependencies, external engineering and licensing | PARTIAL | [Repository and licence review](COMPETITORS.md#repository-and-licence-review), `scripts/run-benchmarks.ts`, `scripts/benchmark-inventories.ts` | A/F · Benchmark candidates before adoption, review redistribution rights and clear the outstanding commercial audit. |

## 2. Discovery and competitive intelligence

| Scope | Status | Implementation and checks | Remaining work |
| --- | --- | --- | --- |
| Reproduce dd54b17 locally | LIVE VERIFIED | [Baseline logs](LEDGER.md) cover checks, PostgreSQL, builds, Doctor and Chrome | F · Keep these results separate from feature branch runs. |
| Ten named competitors, specialised products, costs and acceptance criteria | PARTIAL | [Capability comparisons and sources](COMPETITORS.md) | E · Verify plan entitlements and contractual storage, resale and export rights before using datasets. Published capabilities give no parity guarantee. |

## 3. Experience and design

| Scope | Status | Implementation and checks | Remaining work |
| --- | --- | --- | --- |
| Light, dark, system preference, type, spacing and reusable components | PARTIAL | `apps/web/themes/ownvero-rank/`, `web/astryx-themes.ts`, `web/components/RankPrimitives.tsx`, visual checks | B/F · Review remaining card-heavy screens, table density, focus, contrast, timelines and editor layouts at all widths. |
| Grouped collapsible shell, switching, breadcrumbs, palette, shortcuts, notifications | PARTIAL | `web/App.tsx`, `web/navigation.ts`, journeys | B · Date controls apply to overview and visibility. Extend period semantics and notification history, test keyboard dismissal and return focus. |
| History, deep links, filters, saved state and drawers | CONTRACT VERIFIED | `web/navigation.test.ts` checks allowed state and workspace scope in `web/navigation.ts`. V2 journeys cover the palette and Back | B · Exercise stale entities, saved views across memberships and simultaneous edits in two browser tabs. Column controls are research-specific. |
| Authentication, onboarding, empty, loading, error and provider setup | PARTIAL | `web/AuthGate.tsx`, `views/OnboardingView.tsx`, `api/api.test.ts`, journeys · settings | B/F · Check guest, empty installation, unreachable site, revoked credentials and interrupted setup across devices. |

## 4. Executive command centre

| Scope | Status | Implementation and checks | Remaining work |
| --- | --- | --- | --- |
| Tenant portfolio, adjacent periods, source, readiness, AI, conversions and value | CONTRACT VERIFIED | `contracts/portfolio.ts`, `api/portfolio.ts`, `api/portfolio.test.ts`, [local timings](PERFORMANCE.md) | B · Add organic and competitive changes, configurable metrics, trend series, annotations and freshness by source. |
| Project comparison, drilldowns, evidence, owner, priorities and attention | PARTIAL | `views/Overview.tsx`, `components/PerformancePulse.tsx`, [Chrome checks](../../scripts/overview-check.py) | B · Extend selectable metrics to configurable dashboard layouts and annotation history. |
| Exact-URL investigation and conversion coverage | LIVE VERIFIED | [Guide](PAGES.md), [database checks](../../apps/api/src/page-intelligence.test.ts), [Chrome](../../scripts/pages-check.py), [100k URLs](PAGE-BENCHMARK.md) | D · Investigate redirects and canonical groups separately. No causal assignment from shared URLs. |

## 5. Search and keyword intelligence

| Scope | Status | Implementation and checks | Remaining work |
| --- | --- | --- | --- |
| Seed suggestions, volume, difficulty, CPC, intent and clustering | CONTRACT VERIFIED | `views/OverviewAndResearchViews.tsx`, `search/dataforseo-adapter.ts`, `search/seo-adapters.ts`, `search/search-completion.test.ts`, `search/search-infra.test.ts` | B/E · Verify the five-seed sequence and partial failures against provider limits. Add related questions, semantic retrieval, seasonality and traffic potential with licensed evidence. |
| Domains, sampled top pages, rivals and gaps | PARTIAL | `api/completion-routes.ts`, `api/research-grid.test.ts` | B/E · Latest 100 snapshots support a top-ten competitor gap. Add subdomain, directory and URL scopes, rank distributions, overlap, cannibalisation and emerging topics. |
| SERP features, history and scheduled rank checks | PARTIAL | `api/job-runtime.ts`, `api/research-grid.ts`, `api/research-grid.test.ts`, `jobs/jobs.test.ts` | B/E · Compare fixed device, location and language cohorts, add tags, volatility alerts and a documented visibility denominator. Keep grid ranks distinct from snapshots. |
| Daily Search Console CSV, query and page evidence, adjacent periods, declines, CTR and multi-page overlap | LIVE VERIFIED | [Import and methodology](SEARCH-PERFORMANCE.md), [tests](../../apps/api/src/search-performance.test.ts), [browser check](../../scripts/search-performance-check.py) | E · Customer exports are required. Live Search Console collection, completeness and low-volume suppression remain unverified. |
| Keyword CSV, Search Console and Bing adapters | CONTRACT VERIFIED | `search/csv-import.ts`, `api/completion-routes.ts`, `search/search-completion.test.ts` | E · Add resumable refresh and conflict review. |
| Filtered pages, movement, quick wins, bulk clusters, evidence and full CSV | LIVE VERIFIED | `api/research-grid.ts`, `api/research-grid.test.ts`, [PostgreSQL grid and export](PERFORMANCE.md), `web/components/ResearchGrid.tsx` · research, V2 journeys | B/F · Verify saved columns and selection across pages after concurrent edits. ID-ordered batches can reflect concurrent writes. Bound browser memory for very large downloads. |

## 6. Technical SEO and website intelligence

| Scope | Status | Implementation and checks | Remaining work |
| --- | --- | --- | --- |
| Pasted HTML, scope-aware crawl comparison and issue investigation | LIVE VERIFIED | [Method](WEBSITE.md), [browser](../../scripts/website-check.py), [coverage tests](../../apps/api/src/website-investigation.test.ts) | C · Real public crawl and restart under load remain separate checks. |
| Static crawl queue, scheduling, robots, sitemaps, redirects, throttling, cancellation and recovery | CONTRACT VERIFIED | `search/site-crawler.ts`, `api/job-runtime.ts`, `search/crawl-policy.test.ts`, `api/crawl-jobs.test.ts` · website, V2 journeys | C · Current queued limit is 25 pages, six sitemap requests and per-job spacing. Test shared host budgets, larger frontiers and real network failures. |
| Indexability, status, canonicals, JSON-LD, titles, headings, thin and duplicate content | PARTIAL | `search/technical-auditor.ts`, `search/search-infra.test.ts` | C · Add pagination, reciprocal hreflang, near duplicates, fetched asset failures and schema-specific validation. |
| Orphans, suggested links and anchors, severity, evidence and remediation | PARTIAL | `search/site-crawler.ts`, `intel/opportunity-generator.ts`, `search/search-completion.test.ts`, `api/hardening.test.ts` | C · Compare crawl runs, visualise links and authority, assign URL issues and close regressions only after reinspection. |
| Mobile and desktop lab metrics, accessibility and performance | CONTRACT VERIFIED | `search/first-party-adapters.ts`, `search/search-completion.test.ts`, `views/VisibilityAndWebsiteViews.tsx` | C/E · Verify PageSpeed responses, distinguish field Core Web Vitals, add resource waterfalls and node-level findings. |
| Sandboxed Chromium, source comparison, staging, CSS, XPath and bounded regex | MISSING | — | C · Isolate the renderer, restrict every subrequest and credential boundary, test extraction limits and authorised comparison targets. |
| AI bot policies, server logs and referrals | PARTIAL | `search/crawler-logs.ts`, `search/search-infra.test.ts`, `api/completion.test.ts` | C · User-agent and referrer matches are spoofable. Verify bot identities and compare policy with observed fetches and agent accessibility. |
| Validated sitemap, robots, redirect and schema patches | MISSING | — | C · Generate previews, validate against fixtures, require approval and prove deployment reversal. |

## 7. AI visibility, GEO and AEO

| Scope | Status | Implementation and checks | Remaining work |
| --- | --- | --- | --- |
| OpenAI, Claude, Gemini, Perplexity, Grok, Google AI Overviews and AI Mode | CONTRACT VERIFIED | `ai/provider-registry.ts`, `ai/provider-adapters.test.ts`, [surface restrictions](PROVIDERS.md) | A/E · Repair retired requests and tariff mismatches. Verify returned model identity, billing and permitted access. Model APIs cannot establish consumer ChatGPT behaviour. |
| Copilot and additional consumer or shopping surfaces | BLOCKED | [Provider review](PROVIDERS.md), `ai/provider-adapters.test.ts` | E · Require an authorised surface-specific capture. Bing organic results cannot establish Copilot visibility. |
| Prompt portfolios and discovery | PARTIAL | `search/site-discovery.ts`, `api/app.ts`, `search/site-discovery.test.ts`, `api/completion.test.ts` | B/D · Link generated candidates to site, question, demand and observed sources. Complete audience, persona, topic, market, language, intent and stage filters. |
| Mentions, position, sentiment, recommendations, citations and uncertainty | CONTRACT VERIFIED | `ai/brand-detector.ts`, `ai/citation-extractor.ts`, `contracts/statistics.ts`, `ai/ai-visibility.test.ts` | D · Calibrate heuristic labels against human judgements. Wilson intervals on responses require care with repeated prompts. |
| Paired answer inspection, competitor and source drilldowns | LIVE VERIFIED | [Method](ANSWER-EVIDENCE.md), [browser](../../scripts/visibility-check.py), `web/visibility.test.ts` | D/E · Local answers only. Validate retrieval traces and provider-specific fan-out where available. |
| Claim correction against approved knowledge and product recommendations | MISSING | — | D/E · Record claim spans, conflicting facts and correction destinations. Tie observed recommendations to product IDs. Referrals and readiness are covered in §§6 and 10. |
| Sampling, fixed cohorts and model identity | PARTIAL | `api/outcomes.ts`, `api/outcomes.test.ts`, `ai/provider-adapters.test.ts` | D · Automate balanced repeat collection and version breaks. Imported, simulated and unverified versions must stay outside learning. See §11. |

## 8. Content intelligence and editorial studio

| Scope | Status | Implementation and checks | Remaining work |
| --- | --- | --- | --- |
| Topic structure, target pages, gaps and briefs | PARTIAL | `intel/knowledge-graph.ts`, `content/studio.ts`, `content/content-execution.test.ts` | B · Add pillar planning, semantic coverage, audience, citations and suggested links. Replace fixed word ranges with evidence-based guidance. |
| Markdown drafts, guarded autosave, previews, restore and approval | PARTIAL | `views/OpportunitiesAndContentViews.tsx`, `api/completion-routes.ts`, `api/content-revisions.test.ts`, V2 journeys · content | B · History retains up to five previous drafts within 512 KiB. Add rich text, comments, collaborative merges, side-by-side evidence and claim-level validation. |
| Optimisation, metadata, FAQ, schema and answer tools | PARTIAL | `content/studio.ts`, `intel/adaptive-engine.ts`, `intel/intelligence.test.ts` | B/D · Combine performance, SERP changes, freshness and business relevance. Validate every proposed artifact and cite evidence for each change. |
| WordPress, GitHub and signed webhook publish and rollback adapters | CONTRACT VERIFIED | `content/connectors.ts`, `content/completion.test.ts`, `api/hardening.test.ts`, `api/publication-guard.test.ts` | A/E · Exercise authorised sandbox publish, uncertain responses and rollback. Add Shopify, Webflow and Ghost adapters with separate credentials. |
| Calendar, publishing schedules, bulk audits and decay refresh | MISSING | — | B/C · Queue only approved revisions. Record due dates and remeasure refreshed pages. |

## 9. Backlinks, authority and digital PR

| Scope | Status | Implementation and checks | Remaining work |
| --- | --- | --- | --- |
| Licensed samples, imported backlinks, referring pages, anchors, targets and follow status | CONTRACT VERIFIED | `search/dataforseo-adapter.ts`, `search/csv-import.ts`, `search/search-completion.test.ts`, `api/completion.test.ts` · research | E · Verify permissions, attribute provider metrics, add independent observations, editorial context and uncertainty. The latest 100 records cannot establish global coverage. |
| Gained, lost, broken and reclaimed links, domain changes and gaps | MISSING | — | C/E · Compare dated inventories with equal coverage, aggregate anchors and validate unlinked mentions and competitor opportunities. |
| PR prospect relationships and human-approved outreach | MISSING | — | E · Store source evidence, permissions, relationship history, suppression and explicit approval for each send. |

## 10. Local SEO and ecommerce

| Scope | Status | Implementation and checks | Remaining work |
| --- | --- | --- | --- |
| Business Profile performance | CONTRACT VERIFIED | `search/first-party-adapters.ts`, `api/completion-routes.ts`, `search/search-completion.test.ts` | E · On-demand location totals need authorised account selection, token renewal, location history and reconciliation. |
| Multi-location ranks, maps, grids, rivals, consistency, reviews and responses | MISSING | — | E · Connect licensed observations to locations and landing pages. Compare identical coordinates, audit listings and gate responses on approval. |
| Product and offer markup, pricing, quotation and agent readiness | PARTIAL | `content/studio.ts`, `content/content-execution.test.ts`, journeys · website | C/E · Page heuristics need product-level schema validation, catalogue and category checks, facet handling and Merchant Center reconciliation. |
| Traditional and AI product visibility, leads, bookings, purchases and revenue | PARTIAL | `api/portfolio.ts`, `api/portfolio.test.ts`, `content/studio.ts` | E · Join observed product IDs to consented events. Project-level conversion value cannot establish item-level attribution. |

## 11. Ownvero Rank intelligence engine

| Scope | Status | Implementation and checks | Remaining work |
| --- | --- | --- | --- |
| Knowledge graph and explainable priorities | PARTIAL | `intel/knowledge-graph.ts`, `intel/opportunity-engine.ts`, `intel/intelligence.test.ts` | D · Add indexed entity and backlink traversal beyond the sampled keyword graph. Calibrate commercial value, effort, cost, confidence and risk against measured results. |
| BM25 retrieval, extractability and adaptive benchmark | SIMULATED | `intel/simulation-engine.ts`, `intel/adaptive-benchmark.ts`, `scripts/run-benchmarks.ts` | D · Compare optional local embeddings on held-out queries. Simulated lift measures a local proxy only. |
| Anomaly detection, decomposition, decay and calibrated scenario forecasts | MISSING | — | D · Backtest against time-ordered baselines, report errors and withhold forecasts when evidence is sparse. |
| Controlled citation comparisons, bounded learning and strategy rollback | CONTRACT VERIFIED | `api/outcomes.ts`, `api/outcomes.test.ts`, `api/app.ts`, `intel/adaptive-engine.ts`, `api/hardening.test.ts` | D · Require four complete weeks on each side and at least 16 disjoint queries per arm. Equal query and week weights and conservative 95% bounds guard learning. Record actual intervention time and confounders, test power, independence, spillover and parallel trends. No causal conclusion follows. |

## 12. Workforce and Action Centre

| Scope | Status | Implementation and checks | Remaining work |
| --- | --- | --- | --- |
| Assistant, six specialists, permission-checked tools and deliverables | CONTRACT VERIFIED | `content/workforce-executor.ts`, `api/workforce-runtime.ts`, `content/completion.test.ts`, `api/hardening.test.ts` | C/E · Add authority, local, ecommerce and commercial specialisation, contextual entry points and outcome checks for every tool. |
| Manual reviews, ownership, filtering, preserved snapshots and rechecking | LIVE VERIFIED | [Guide](PAGES.md), `web/worklist.test.ts`, [browser](../../scripts/pages-check.py) | C · Recheck outcomes independently. The snapshot cannot prove that an intervention caused a change. |
| Discovery, investigation, recommendation, assignment, approval, execution, verification and learning | PARTIAL | `intel/opportunity-generator.ts`, `api/completion-routes.ts`, `api/outcomes.ts`, journeys · opportunities, automation | C · Connect findings, cost, owner, permission, evidence, external receipt, recheck and controlled result in one history. Enforce approval for each destructive or external action. |
| Schedules, bounded execution, retries, cancellation, deduplication and atomic spend | CONTRACT VERIFIED | `jobs/queue.ts`, `jobs/jobs.test.ts`, `api/metered-execution.ts`, `api/hardening.test.ts` | A/C · Add audited rules, alerts, safe failover and tenant-scoped caching. Reconcile remote side effects and billed failures before replay. |

## 13. Reporting, attribution and agencies

| Scope | Status | Implementation and checks | Remaining work |
| --- | --- | --- | --- |
| Branded executive HTML and PDF, dataset CSV, prospect audit and scheduled generation | PARTIAL | `content/reporting.ts`, `content/pdf-generator.ts`, `api/completion-routes.ts`, `api/job-runtime.ts`, `api/hardening.test.ts`, journeys · reports | A/B · New reports separate conversion events, currency and evidence origin. Add period selection and reconcile legacy archives. Add reusable layouts and configurable technical, keyword, competitor, local, commerce, visibility and campaign reports. |
| XLSX, scheduled delivery and client-facing views | MISSING | — | E · Test safe spreadsheet cells, private delivery, scoped access, expiry and revocation. |
| Signed Ownvero CRM events, GA4, Search Console and Bing | CONTRACT VERIFIED | `api/api.test.ts`, `content/studio.ts`, `search/first-party-adapters.ts`, `search/search-completion.test.ts` | A/E · Persist GA4 history, support independent CRM and conversion imports, distinguish observed, modelled and self-reported credit and reconcile deduplicated totals. |
| Agency portfolio, permissions, assignment and approvals | PARTIAL | `api/portfolio.ts`, `db/auth.ts`, `db/auth.test.ts`, `api/content-revisions.test.ts` | B/E · Add project-specific client roles, approval history and client-visible activity with cross-client denial tests. |

## 14. Data, providers and commercial integrity

| Scope | Status | Implementation and checks | Remaining work |
| --- | --- | --- | --- |
| BYOK encryption, memberships, tokens, RBAC, offline licence, fail-closed storage and restore | CONTRACT VERIFIED | `db/crypto.ts`, `db/backup.ts`, `db/db.test.ts`, `db/auth.test.ts`, `api/api.test.ts`, `api/hardening.test.ts` | A/F · Rehearse rotation, restore with the original key and tenant isolation across exports, workers and MCP. |
| Provider setup, free and imported data, cost previews and missing keys | PARTIAL | `api/integration-tester.ts`, `contracts/cost.ts`, `api/completion.test.ts`, journeys · settings | A/E · Deny unknown tariffs, cap tool charges, verify quota and retry semantics and show freshness, coverage and methodology throughout. |
| SSRF, redirects, credential boundaries and untrusted instructions | PARTIAL | `search/safe-http.ts`, `search/safe-http.test.ts`, `contracts/security.ts`, `contracts/contracts.test.ts`, `content/completion.test.ts` | A/C · Audit every outbound connector and future browser request, test credential forwarding and injection beyond current fixtures. |
| API, MCP, Docker, optional Vercel and Neon | PARTIAL | `api/server.ts`, `apps/mcp/src/index.ts`, `docker-compose.yml`, `scripts/build-vercel.mjs`, [operator guide](ARCHITECTURE.md) | F · Verify clean installs, token revocation during a session, worker drains, private environment configuration and deployed rollback. |

## 15. Execution and release gates

| Scope | Status | Implementation and checks | Remaining work |
| --- | --- | --- | --- |
| Database, security, migration, concurrency, rollback and adapter checks | PARTIAL | [Run evidence](LEDGER.md), `db/migrations.pg.test.ts`, `jobs/jobs.test.ts`, `api/crawl-jobs.test.ts`, `api/content-revisions.test.ts` | F · Run `test:pg:api` alongside `test:pg` after changes. Retain per-commit logs and security findings. |
| 100k URL inventory, 1m rank snapshots, filters and concurrent queue operations | LIVE VERIFIED | [Measured run](PERFORMANCE.md), [raw timings](evidence/inventory.json), `scripts/benchmark-inventories.ts` | F · Measure heavy payloads, other unbounded collections, virtualisation, concurrent client latency and separate worker processes on target hardware. |
| Crawl interruption and recovery benchmark | SIMULATED | [Recovery conditions](PERFORMANCE.md#concurrent-queue-and-recovery), `api/crawl-jobs.test.ts` | C/F · Synthetic HTML and forced lease loss exercise a saved boundary. Repeat under real latency and process termination. |
| Browser coverage, accessibility and visual review | PARTIAL | Journeys, [V2 journeys](../../scripts/v2_browser_check.py), visual checks, [screenshots and results](LEDGER.md) | F · Extend route-level screenshots to every nested interaction in both themes. Include keyboard, assistive technology, zoom, clipping and console errors. Axe and Doctor alone cannot certify WCAG 2.2 AA. |
| Production Docker build and startup | LIVE VERIFIED | `Dockerfile`, `docker-compose.yml`, [CI run](https://github.com/Ownvero/Ownvero-Rank/actions/runs/48915551099) | F · Repeat on target hardware and check worker recovery and restored volumes under load. |
| Builds, hosted CI, backup, branch milestones, draft PR and handoff | PARTIAL | `scripts/pg-backup.sh`, `scripts/pg-restore.sh`, [operator guide](ARCHITECTURE.md), [current gate results](LEDGER.md) | F · Match available CI and local results to the reviewed commit. Retain release blockers and before/after images with the draft. Keep main stable pending sign-off. |
