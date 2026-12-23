# Ownvero Rank V2 · Search intelligence

**V2.1 · 15 December 2026 · [READY_FOR_INTERNAL_TESTING](RELEASE_DECISION.md).** Install with the [V2.1 operations guide](docs/v2/OPERATIONS-V2.1.md), test with the [founder testing guide](docs/v2/FOUNDER-TESTING-GUIDE.md), and check status in the [requirements register](REQUIREMENTS-REGISTER.md). Commercial release remains on hold. The V2 notes below are kept for history and for rollback.

**14 December 2026 · Internal evaluation only.** Read the [completion decision](docs/v2/COMPLETION.md), [installation and upgrade guide through 0014](docs/v2/INTERNAL-TESTING.md), [verification results](docs/v2/VERIFICATION.md) and [founder checklist](docs/v2/FOUNDER-ACCEPTANCE.md) first. Commercial release remains on hold.

**Integration history.** See the [execution ledger](docs/v2/LEDGER.md), [requirement coverage](docs/v2/COVERAGE.md), [architecture and upgrade guide](docs/v2/ARCHITECTURE.md) and [security findings](docs/v2/security_best_practices_report.md) before deploying or enabling external writes. The prior release notes describe V1. Commercial approval is outstanding.

Ownvero Rank connects site audits, search terms, AI answers and conversion events with evidence, owner assignments and reviewed editorial work. The self-hosted stack uses React 19 with Ownvero Rank light and dark themes built on Astryx, Fastify, PostgreSQL and a durable worker. Provider-backed operations are optional.

**Try a page investigation.** In the demo, open Overview → Page performance. Follow the link for a converting page without an audit, inspect the URL and start a review. [Investigation guide](docs/v2/PAGES.md) · [Search Console imports](docs/v2/SEARCH-PERFORMANCE.md) · [Answer comparison](docs/v2/ANSWER-EVIDENCE.md) · [Crawl comparisons](docs/v2/WEBSITE.md)

## Quick Start (Local Development)

```bash
pnpm install
# Optional: enable fictional demo workspaces (development only; ignored in NODE_ENV=production)
OWNVERO_RANK_SEED_DEMO=true pnpm dev
```

- **Web App (Ownvero Rank workspace)**: `http://localhost:5173`
- **Fastify REST API**: `http://localhost:4000` (uses embedded PGlite at `.ownvero-rank-data/pglite` in development; requires PostgreSQL `DATABASE_URL` in production)
- **MCP Server**: `OWNVERO_RANK_API_TOKEN=<token> pnpm dev:mcp`

## Commercial Deployment

- **Self-Hosted Docker Compose (Customer-Owned Infrastructure)**:
  ```bash
  cp .env.example .env
  # Fill POSTGRES_PASSWORD, OWNVERO_RANK_MASTER_KEY (openssl rand -base64 48), OWNVERO_RANK_BOOTSTRAP_TOKEN
  docker compose up -d --build
  ```
  Starts hardened `postgres:16-alpine`, non-root Ownvero Rank API (`127.0.0.1:4000`), persistent background worker (`worker.mjs`), and Nginx web frontend (`127.0.0.1:5173`). Put Caddy/Nginx/Traefik TLS in front for public HTTPS.
- **Hosted Vercel + Neon PostgreSQL**:
  `pnpm build:vercel` runs checksummed migrations over `DATABASE_URL_UNPOOLED`, builds `@ownvero-rank/web`, bundles `@ownvero-rank/api` into Vercel Build Output API v3 (`.vercel/output`), and registers `/api/cron/tick` with production security headers. For high-frequency crawls/schedules beyond serverless limits, run the Docker `worker` service against the same Neon database.

See [Deployment, Self-Hosting & Migration Guide](docs/DEPLOYMENT_GUIDE.md) for full instructions covering backups (`scripts/pg-backup.sh`), restores (`scripts/pg-restore.sh`), upgrades, rollbacks, HTTPS, and offline perpetual licensing.

## Verification & Release Gates

```bash
pnpm check            # Typecheck + Vitest unit/integration/security + Quantitative & held-out benchmarks + Python worker tests
pnpm test:pg          # Real PostgreSQL 16 concurrency (30-way budget locking) & migration tests
pnpm test:benchmarks  # 50-case Brand Detection, 40-case Citation Extraction, 27-class Technical SEO, Held-out suite & BM25 simulation
pnpm build:vercel     # Production web + API bundle + Vercel Build Output API v3
python3 scripts/e2e_browser_check.py  # Live Playwright E2E across all 9 sections, PDF download, Dark mode & responsive viewports
```

## Documentation

- [Release Notes — Ownvero Rank V1.0.0](docs/RELEASE_NOTES_V1.0.0.md)
- [Deployment, Self-Hosting & Migration Guide](docs/DEPLOYMENT_GUIDE.md)
- [Commercial Demonstration & Customer Onboarding Guide](docs/COMMERCIAL_ONBOARDING_GUIDE.md)
- [Capability Audit & Release Gate Matrix](docs/CAPABILITY_AUDIT.md)
- [Measured Quantitative Benchmark Report](docs/benchmarks/BENCHMARK_REPORT.md)
- [System Architecture](docs/architecture/ARCHITECTURE.md)
- [ADRs (001–004)](docs/architecture/ADR-001-foundation-selection.md)
- [Third-Party License Ledger](docs/research/LICENSES.md)

## Provenance & Honesty Policy

- Live customer workspaces start cleanly via URL-first evidence-backed onboarding (`POST /api/onboarding/discover` → `POST /api/onboarding/complete`).
- Optional fictional demo workspaces (`Harbourline Drainage (Demo)`, `Ledgerly Ops (Demo)`, `Brightside Events (Demo)`) are strictly opt-in (`OWNVERO_RANK_SEED_DEMO=true`), disabled in `NODE_ENV=production`, and explicitly tagged `Demo data` (`demo_seed`).
- Missing third-party BYOK credentials never trigger fabricated responses; API routes return honest `409`/`424 PROVIDER_UNAVAILABLE` responses and unknown metrics remain `null` / `—`.
- Offline perpetual software licensing (`SIG-PERP-V2-*` Ed25519 signed keys and `SIG-PERP-*` offline keys) operates with zero external license-server phone-home and cleanly separates software usage rights from customer-borne hosting, search-data, and AI inference costs.
