# Ownvero Rank V1.0.0 — Release Notes

**Release Date**: 2026-11-30  
**Branch**: `main` (consolidated from `claude/gifted-wright-4gjea2` with full V1.0 commercial hardening)  
**Historical Branches Preserved**: `feat/signal-v1`, `claude/gifted-wright-4gjea2`, `preview/ownvero-rank-v1-readonly`

## Highlights

### 1. Unified Search, GEO, AEO & AI Visibility Platform
- **Multi-Page Technical SEO & Accessibility Auditing**: 27 single-page rules + site-level duplicate detection, RFC 9309 multi-agent `robots.txt` AI-crawler analysis, sitemap-index discovery, orphan page detection, and **contextual internal linking opportunity recommendations** (`sourceUrl → targetUrl` with suggested anchor text and shared-topic evidence).
- **8 AI Surfaces + Organic SERP**: Grounded adapters for ChatGPT, Google AI Overviews, Google AI Mode, Gemini, Perplexity, Claude, Grok, and Microsoft Copilot (+ Google/Bing organic SERP). Absent AI SERP blocks are never fabricated from organic links; missing BYOK credentials return honest `409`/`424 PROVIDER_UNAVAILABLE`.
- **14 Supported External Integrations**: OpenAI, Perplexity, Google (Gemini + PageSpeed/Lighthouse), Anthropic, xAI, DataForSEO (multi-seed keywords, SERP, domain, backlinks, content gaps), Google Search Console, Google Analytics 4, Bing Webmaster Tools, Google Business Profile (with required `dailyRange` parameters), WordPress REST, GitHub PR, HMAC-SHA256 CMS Webhook, and Ownvero CRM Revenue Attribution — with live connection testing, credential revocation, connector update/disconnect, and persisted first-party keyword sync.

### 2. Proprietary Intelligence, Versioned Strategy Rollback & Executable Ownvero Automate
- **Search Knowledge Graph, BM25 Pre-Spend Simulation & Factual Fidelity Gate**: Local deterministic retrieval simulation (`0.12 ms/run`, £0 compute) and Factual Fidelity Gate (self-validation bypass eliminated).
- **Versioned Strategy Memory & Rollback**: `POST /api/projects/:projectId/experiments`, controlled net-lift measurement (`outcomes.ts`), bounded regression guardrail (`detectStrategyRegression`), immutable superseded version snapshots, and reversible `POST /api/strategies/:strategyId/rollback`.
- **Executable Ownvero Automate**: Central Assistant + 6 specialists generating real persisted DB deliverables (opportunities, evidence-grounded content drafts with dynamic intent classification, version-bound approvals, and white-label reports with tenant branding + crawl issues), task cancellation cascading to linked pending approvals, and `POST /api/automation/tasks/:taskId/retry`.

### 3. Security, Tenant Isolation, Commercial Self-Hosting & Offline Perpetual Licensing
- **Fail-Closed Production PostgreSQL**: `createDatabase()` forbids ephemeral PGlite storage whenever `NODE_ENV=production`.
- **Security & RBAC Hardening**: Helmet CSP + `X-Frame-Options: DENY` + `Referrer-Policy` on API and Vercel Build Output API v3; strict `canManageMember` (non-owner admins cannot modify peer admins); live per-call `OWNVERO_RANK_API_TOKEN` re-verification + RBAC on every MCP tool; path-segment validation & `redirect: 'error'` on publishing connectors; atomic lease-expiry budget release; full-tenant SHA-256 JSON backup/restore across all 21 tables; project deletion (`DELETE /api/projects/:projectId`) and confirmed tenant erasure (`DELETE /api/admin/tenant`).
- **Offline Ed25519 Perpetual Licensing**: Supports cryptographically signed `SIG-PERP-V2-*` Ed25519 keys verified completely offline (zero vendor phone-home), `POST /api/admin/license` activation, `maxProjects`/`maxMembers` enforcement, and explicit separation of perpetual software license rights from customer-borne hosting, search-data, and AI inference costs.
- **Production Docker & CI Release Gates**: Non-root Node.js 22 runtime image, dedicated Nginx `web` image with `/api/` reverse proxy and security headers, localhost-only bindings, container healthchecks, PostgreSQL backup/restore scripts (`scripts/pg-backup.sh`, `scripts/pg-restore.sh`), and repeatable GitHub Actions CI (`.github/workflows/release-gates.yml`).
- **Dependency Remediation**: Removed unused `@fastify/static` and upgraded `drizzle-orm` to `^0.45.2` (reducing `pnpm audit --prod` from 8 advisories to 1 upstream transitive `zod <4.6.6` advisory pinned by `@modelcontextprotocol/sdk`).

### 4. Production Responsive Astryx Stone Interface
- Zero Astryx purity warnings (`astryx doctor --built .`: `pass: 25, warn: 2, fail: 0`, `[ok] built-astryx-purity`).
- All 32 grids converted to responsive reflowing `{ minWidth, max }` layouts, collapsible `SideNav`, clean mobile 390px `TopNav`, Astryx Stone data tokens (`--color-data-orange-3` / `--color-data-gray-3`) for crisp Light & Dark Stone chart contrast, multi-workspace tenant-aware binary PDF/report downloads, and complete onboarding handoff banner.

## Verified Screenshots

| Light Desktop (1440×900) | Dark Stone (1440×900) |
| :---: | :---: |
| ![Overview Light](screenshots/01_overview.png) | ![Overview Dark](screenshots/10_overview_dark.png) |

| Settings & 14 Integrations (1440×900) | Mobile Responsive (390×844) |
| :---: | :---: |
| ![Settings](screenshots/09_settings.png) | ![Mobile](screenshots/12_overview_mobile.png) |

## Verification Summary (2026-11-30)

- **Typecheck**: 10/10 workspaces clean.
- **Unit, Integration & Security Tests (`pnpm test`)**: 16/16 suites passed (65/65 tests, 0 failures).
- **Real PostgreSQL 16 (`postgres:16-alpine`)**: 4/4 suites passed (11/11 tests, 0 skipped — 30-way atomic budget locking + concurrent advisory-locked migrations `0001`–`0005` + tamper detection).
- **Python Research Worker (`pnpm test:python`)**: 3/3 passed.
- **Quantitative & Held-Out Benchmarks (`pnpm test:benchmarks`)**: Brand 100% precision/recall (50 cases), Citation 100% (40/40), Technical SEO 27/27 (0 FP, 2.8 ms/page), Simulation 0.12 ms/run (£0), Held-out Brand 100% precision / 90% recall, Held-out Citation 20/20, Held-out Technical 10/10, Adaptive UCB1 +14.37 vs +8.61 fixed baseline (3.06× lift/£).
- **Astryx Doctor (`apps/web`)**: `pass: 25, warn: 2, fail: 0` (`[ok] built-astryx-purity`).
- **Playwright E2E (`scripts/e2e_browser_check.py`)**: 12/12 checks passed, 0 console errors, 0 page errors, binary `%PDF-1.4` verified (5,559 bytes), Light/Dark Stone, Desktop/Tablet/Mobile verified.
- **Production Builds**: `pnpm build:vercel` (`.vercel/output` clean), `docker build --target runtime` & `docker build --target web` passed cleanly.
