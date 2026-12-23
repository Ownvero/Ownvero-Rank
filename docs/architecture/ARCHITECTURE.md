# Ownvero Rank V1.0 — System Architecture

```mermaid
flowchart LR
  Web["apps/web\nReact 19 + Meta Astryx (Stone)\n9-Section Responsive UI"] --> API["apps/api\nFastify REST + RBAC + Vault\nServer & Vercel Entrypoints"]
  Worker["apps/api/worker.ts\nPersistent Durable Worker\n(Docker / Cron Tick)"] --> DB["packages/db\nDrizzle PostgreSQL 16\n(Dev-only PGlite)"]
  MCP["apps/mcp\nTenant-Scoped MCP Server\n(Live Token Re-Verification)"] --> DB
  API --> DB
  API --> Jobs["packages/jobs\nAtomic Budget Queue + Schedules"]
  Worker --> Jobs
  API --> Search["packages/search-infra\n27-Rule Auditor + Multi-Page Crawler\nInternal Links + DataForSEO + 1P Adapters"]
  API --> AIVis["packages/ai-visibility\n8 AI Surfaces + 2 SERP Engines\nBrand/Citation Detectors + Wilson CI"]
  API --> Intel["packages/intelligence\nKnowledge Graph + BM25 Sim + UCB1\nFactual Gate + Versioned Rollback"]
  API --> Content["packages/content-execution\nStudio + WP/GitHub/Webhook Connectors\nBinary PDF-1.4 + Workforce + Ownvero CRM"]
  Search --> Contracts["packages/contracts\nZod + SSRF Guard + RBAC\nEd25519 Offline Licensing"]
  AIVis --> Contracts
  Intel --> Contracts
  Content --> Contracts
```

## Module Ownership & Boundaries

- **`@ownvero-rank/contracts`**: Shared Zod domain schemas (including explicit `DataOrigin` provenance), domain/brand matching, SSRF outbound URL guard, prompt-injection sanitizer, RBAC permission matrix (`owner`/`admin`/`editor`/`analyst`/`viewer`), cost/budget metering, and offline Ed25519 perpetual licensing (`licensing.ts`).
- **`@ownvero-rank/db`**: Single Drizzle PostgreSQL schema with checksummed advisory-locked migrations (`0001`–`0005`), `node-postgres` production driver (fail-closed: PGlite is forbidden when `NODE_ENV=production`), scrypt auth & SHA-256 session/API tokens, AES-256-GCM BYOK credential vault, audit trail, and full-tenant SHA-256 checksummed JSON backup/restore.
- **`@ownvero-rank/jobs`**: Durable PostgreSQL job queue with `FOR UPDATE SKIP LOCKED`, atomic monthly budget reservation and settlement, per-tenant idempotency keys, crash-safe lease recovery, exponential backoff, cancellation, and recurring schedules.
- **`@ownvero-rank/search-infra`**: DNS-rebinding-safe outbound HTTP (`safe-http.ts`), URL-first site discovery (`site-discovery.ts`), multi-page site crawler (`site-crawler.ts`) with RFC 9309 robots.txt AI-crawler evaluation, orphan & internal-linking opportunity detection, 27-rule deterministic HTML/Schema.org/a11y auditor, AI crawler server log analyzer, RFC-4180 CSV importer, DataForSEO v3 adapter, and first-party GSC/GA4/Bing Webmaster/GBP/Lighthouse adapters.
- **`@ownvero-rank/ai-visibility`**: 8-surface AI visibility adapter registry (ChatGPT, Google AI Overviews, Google AI Mode, Gemini, Perplexity, Claude, Grok, Copilot) + Google/Bing organic SERP, ≥98% precision brand detector, ≥98% accuracy citation extractor, Wilson 95% confidence intervals, and two-proportion significance tests.
- **`@ownvero-rank/intelligence`**: Proprietary Ownvero Rank Core — Search Knowledge Graph, 5-stage Observable Citation Failure Diagnosis, evidence-backed Opportunity Generator (including internal linking & orphan remediation), local BM25 + Extractability Retrieval Simulation Engine, UCB1 Contextual Adaptive Strategy Selector, Factual Fidelity Gate, versioned Strategy Memory with regression guardrails & rollback, opt-in `k >= 5` anonymised benchmarking network, and 10-stage Closed Optimisation Loop.
- **`@ownvero-rank/content-execution`**: Evidence-led brief generator, line-diff viewer, version-bound publishing & rollback connectors (WordPress REST, GitHub PR, HMAC-SHA256 Webhook), zero-dependency binary `%PDF-1.4` & white-label HTML/CSV report generators, Ownvero CRM attribution adapter, Agent Commerce readiness auditor, and 6-specialist executable Ownvero Automate registry.
- **`apps/api`**: Fastify REST server (`server.ts`), Vercel Build Output API v3 serverless handler (`vercel.ts`), persistent background worker (`worker.ts`), unpooled DB migration runner (`migrate.ts`), live integration tester (`integration-tester.ts`), and executable workforce runtime (`workforce-runtime.ts`).
- **`apps/web`**: React 19 + Meta Astryx (Stone Light/Dark) 9-section responsive web application (`Overview`, `Research`, `Visibility`, `Website`, `Opportunities`, `Content`, `Automation`, `Reports`, `Settings`) with URL-addressable navigation and `⌘K` universal search.
- **`apps/mcp`**: Model Context Protocol stdio server bound to a tenant API token (`OWNVERO_RANK_API_TOKEN`) re-verified live on every tool call with RBAC enforcement.
- **`workers/python-research`**: Standalone Python 3.12 extraction & statistical power analysis CLI utility (run on demand via Docker `--profile research`).
