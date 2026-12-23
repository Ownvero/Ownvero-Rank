# Ownvero Rank Independent Capability Audit & Commercial Release Gate

Classification key (Master Directive Section 2):
- **LIVE VERIFIED** — Executed end to end against real PostgreSQL, real browser/HTTP runtime, or real deterministic local engine with measured evidence. Never assigned from mocked third-party HTTP responses.
- **CONTRACT VERIFIED** — Adapter, wire protocol, schema, atomic budget reservation, error handling, and rollback verified against deterministic mocked HTTP/provider contracts; live external execution awaits tenant BYOK credentials.
- **PARTIAL** — Working core with documented operational or review dependency.
- **SIMULATED** — Explicitly labelled deterministic simulation/synthetic benchmark (never presented as live telemetry).
- **MISSING** — Not implemented.
- **BLOCKED** — Requires external credentials, customer consent, or environment access not available in this sandbox.

Last audited: 2026-11-30 (Ownvero Rank V1.0.0 Commercial Release), branch `main`.

## 1. Spending, Security & Infrastructure Hardening

| Capability | Classification | Evidence |
|---|---|---|
| Atomic budget reservation, idempotency deduplication, atomic lease-expiry release & settlement across ALL paid routes | **LIVE VERIFIED** | `packages/jobs/src/queue.ts`, `apps/api/src/metered-execution.ts`, `apps/api/src/hardening.test.ts`, `packages/jobs/src/jobs.test.ts` (30-way concurrency on real PostgreSQL 16) |
| Authentication, secure sessions, CSRF (`x-requested-with: ownvero-rank`), Helmet CSP/frameguard/referrer-policy & Vercel security headers | **LIVE VERIFIED** | `packages/db/src/auth.ts`, `apps/api/src/auth.ts`, `apps/api/src/app.ts`, `scripts/build-vercel.mjs`, Playwright E2E |
| Server-enforced RBAC (`canManageMember` blocks peer-admin demotion) + live per-call MCP token re-verification + Workforce tool RBAC | **LIVE VERIFIED** | `packages/contracts/src/rbac.ts`, `apps/api/src/auth.ts`, `apps/mcp/src/index.ts`, `apps/api/src/workforce-runtime.ts`, `hardening.test.ts` |
| Fail-closed production PostgreSQL guard (ephemeral PGlite forbidden when `NODE_ENV=production`) | **LIVE VERIFIED** | `packages/db/src/client.ts`, `apps/api/src/vercel.ts`, `hardening.test.ts` |
| Encrypted BYOK credential vault (AES-256-GCM), full-tenant 21-table SHA-256 backup/restore, project deletion & confirmed tenant erasure | **LIVE VERIFIED** | `packages/db/src/crypto.ts`, `packages/db/src/backup.ts`, `apps/api/src/app.ts`, `hardening.test.ts`, `db.test.ts` |
| DNS-aware SSRF protection, connector path validation & `redirect: 'error'`, payload limits (`413`) | **LIVE VERIFIED** | `packages/search-infra/src/safe-http.ts`, `packages/content-execution/src/connectors.ts`, `safe-http.test.ts`, `hardening.test.ts` |
| Non-destructive checksummed migrations (`0001`–`0005`) under PostgreSQL advisory lock | **LIVE VERIFIED** | `packages/db/src/migrations.ts`, `migrations.pg.test.ts` on `postgres:16-alpine` (3 concurrent runners, idempotency, tamper detection) |
| Dependency vulnerability remediation (`pnpm audit --prod`) | **PARTIAL** | Removed unused `@fastify/static` and upgraded `drizzle-orm` to `^0.45.2` (reduced 8 → 1 upstream transitive `zod <4.6.6` advisory pinned by `@modelcontextprotocol/sdk`) |
| Cross-tenant benchmark priors (`benchmarkOptIn: false` by default, `k >= 5` privacy threshold) | **PARTIAL** | Implemented & opt-in disabled by default (`api.test.ts`, `app.ts`); legal/privacy review recommended before multi-tenant production aggregation |

## 2. Product Capabilities

| Area | Classification | Evidence / Notes |
|---|---|---|
| Automated URL-first onboarding (discovery, custom audiences, removable competitors, audit, weekly crawl, onboarding handoff banner) | **LIVE VERIFIED** | `site-discovery.ts`, `app.ts`, `OnboardingView.tsx`, `App.tsx`, `api.test.ts`, `hardening.test.ts` |
| Search Intelligence: multi-seed Keyword Explorer, Domain Explorer, SERP & Rank Tracker, Backlinks, Content Gaps, RFC-4180 CSV import, persisted GSC/Bing sync & GA4/GBP adapters | **LIVE VERIFIED** (local UI/DB/CSV) · **CONTRACT VERIFIED** (DataForSEO/GSC/GA4/Bing/GBP) | `dataforseo-adapter.ts`, `first-party-adapters.ts`, `csv-import.ts`, `completion-routes.ts`, `hardening.test.ts` |
| Website Intelligence: Multi-page crawler, RFC 9309 robots AI-bot policy, **contextual internal linking opportunities**, orphan pages, crawl diffs, 27-rule technical & a11y audit, AI crawler logs | **LIVE VERIFIED** (crawler/audit/links/logs) · **CONTRACT VERIFIED** (PageSpeed/Lighthouse API) | `site-crawler.ts`, `opportunity-generator.ts`, `run-benchmarks.ts` (27/27 + 10/10 held-out, 0 FP), `hardening.test.ts` |
| AI Visibility: 8 AI surfaces + 2 organic SERP (no organic-as-AI citation fabrication, honest `409` when unconfigured) | **LIVE VERIFIED** (detectors/UI/DB) · **CONTRACT VERIFIED** (live provider HTTP) | `provider-registry.ts`, `provider-adapters.test.ts`, `run-benchmarks.ts` (100% primary & 100% held-out precision) |
| Versioned Strategy Memory, Regression Guardrail, Reversible Rollback, Experiment Creation & Pre-Spend BM25 Simulation | **LIVE VERIFIED** (API/DB/rollback) · **SIMULATED** (synthetic UCB1 benchmark explicitly labelled) | `adaptive-engine.ts`, `outcomes.ts`, `app.ts`, `hardening.test.ts` |
| Executable Ownvero Automate (Central Assistant + 6 specialists, dynamic intent, white-label reports, cascading cancel, task retry) | **LIVE VERIFIED** | `workforce-runtime.ts`, `completion-routes.ts`, `hardening.test.ts`, Playwright E2E |
| External Publishing Connectors (WordPress REST, GitHub PR, HMAC Webhook — create/update/disconnect, version guard & rollback) | **LIVE VERIFIED** (CRUD/guards) · **CONTRACT VERIFIED** (external HTTP publish/rollback) | `connectors.ts`, `completion-routes.ts`, `completion.test.ts`, `hardening.test.ts` |
| Commercial Reporting, Binary `%PDF-1.4` Export, Multi-Workspace Download, Ownvero CRM Attribution & Offline Ed25519 Perpetual Licensing | **LIVE VERIFIED** | `pdf-generator.ts`, `licensing.ts` (Ed25519 offline + cost separation), `hardening.test.ts`, Playwright E2E (`5,559`-byte `%PDF-1.4`) |
| Integration Centre (14 providers incl. Ownvero CRM) with Configure/Reconnect, Live Test & Revoke | **LIVE VERIFIED** (route/UI/unconfigured honesty) · **CONTRACT VERIFIED** (live provider auth ping) | `integration-tester.ts`, `completion-routes.ts`, `hardening.test.ts`, Playwright E2E |
| 9-Section Responsive Astryx Stone UI (Desktop 1440px, Tablet 768px, Mobile 390px, Light & Dark Stone, collapsible SideNav) | **LIVE VERIFIED** | `astryx doctor --built .` (`pass: 25, warn: 2, fail: 0`, `[ok] built-astryx-purity`), Playwright E2E (12/12, 0 errors) |
| Self-Hosted Docker Production Stack (non-root Node 22 runtime, Nginx web proxy, healthchecks, PG backup/restore scripts) & GitHub Actions CI | **LIVE VERIFIED** | `docker build --target runtime`, `docker build --target web`, `docker compose config -q`, `.github/workflows/release-gates.yml` |
| Hosted Vercel + Neon Production Deployment Verification | **LIVE VERIFIED** (local Build Output API v3) · **BLOCKED** (live Vercel/Neon credentials) | `pnpm build:vercel` clean (`.vercel/output`). No Vercel CLI token or Neon `DATABASE_URL` is mounted in this VM; pushing `main` triggers connected Vercel deployment once Vercel project env vars are verified. |
| Live third-party paid SaaS / provider accounts (DataForSEO, OpenAI, Perplexity, Gemini, Claude, Grok, GSC, GA4, Bing, GBP, WordPress, GitHub) | **BLOCKED** | Requires customer BYOK API keys / authorised OAuth accounts; never bypassed or fabricated. |

## 3. Measured Release Verification Summary (2026-11-30)

- **Workspace Typecheck (`pnpm typecheck`)**: 10/10 packages & apps clean (0 errors).
- **Vitest Suite (`pnpm test`)**: 16/16 suites passed (65/65 tests, 0 failures).
- **Real PostgreSQL 16 (`postgres:16-alpine`)**: 4/4 suites passed (**11/11 tests, 0 skipped**) — `jobs.test.ts` (6/6 incl. 30-way concurrency), `auth.test.ts` (2/2), `db.test.ts` (2/2), `migrations.pg.test.ts` (1/1 concurrent runners, idempotency, tamper detection).
- **Python Research Worker (`pnpm test:python`)**: 3/3 passed.
- **Quantitative Benchmarks + Held-Out Suite (`pnpm test:benchmarks`)**:
  - Primary: Brand **100%** precision/recall (50 cases), Citation **100%** (40/40), Technical SEO & a11y **27/27** (0 FP, 2.80 ms/page), Adaptive UCB1 synthetic **+14.37 vs +8.61 lift** (**3.06×** lift/£), Retrieval simulation **0.12 ms/run** (£0 compute).
  - Independent Held-Out (`verveacoustics.example`): Brand **100%** precision / **90%** recall (F1 94.74%), Citation **20/20 (100%)**, Technical SEO **10/10 (0 FP)**.
- **Astryx Design System Gate (`apps/web`: `astryx doctor --built .`)**: `pass: 25, warn: 2, fail: 0`, `[ok] built-astryx-purity` (0 inline style/icon/element violations, 3,063 core props verified).
- **Vercel Build Output API v3 (`pnpm build:vercel`)**: `.vercel/output` built cleanly with security headers and cron config.
- **Docker Production Builds**: `docker build --target runtime`, `docker build --target web`, and `docker compose config -q` all passed cleanly.
- **Playwright Customer-Journey E2E (`scripts/e2e_browser_check.py`)**: **12/12 passed**, 0 console errors, 0 page errors, binary `%PDF-1.4` (`5,559` bytes), Light & Dark Stone, Desktop (1440×900), Tablet (768×1024), and Mobile (390×844) visually verified.
