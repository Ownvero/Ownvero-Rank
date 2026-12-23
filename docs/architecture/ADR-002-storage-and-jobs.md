# ADR-002: Storage, Multi-Tenancy, Durable Jobs & Security Model

- **Status**: Accepted
- **Date**: 2026-11-26

## Storage Strategy
- **Single PostgreSQL Schema (`packages/db/src/schema.ts`)** authored in Drizzle ORM (`drizzle-orm/pg-core`).
- **Production Runtime**: `node-postgres` (`pg`) connecting to PostgreSQL 16 (`DATABASE_URL`).
- **Local / Zero-Config / CI Runtime**: `@electric-sql/pglite` running real PostgreSQL in-process with identical SQL DDL, constraints, indexes, transactions, and JSONB queries — eliminating SQLite dialect drift.
- **Backup & Restore**: First-class tenant-scoped JSON snapshot export/import with SHA-256 integrity verification and transactional restore.

## Multi-Tenancy & Security
- Every domain record carries `tenant_id` (and `project_id` where scoped). All repository queries require an explicit `TenantContext` and enforce row-level tenant filtering; cross-tenant ID access returns `404` / `403` and is verified by automated isolation tests.
- **Credentials Vault**: AES-256-GCM authenticated encryption with per-record random 12-byte IV and key derivation (`OWNVERO_RANK_MASTER_KEY`). Secrets are never returned in API responses or logs.
- **SSRF Protection**: All user-supplied crawl/webhook/CMS URLs pass through `assertSafeOutboundUrl()` rejecting private IPv4/IPv6 ranges (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `::1`, `fc00::/7`, `fe80::/10`, link-local metadata endpoints, non-HTTP(S) schemes).
- **Prompt-Injection Resistance**: External HTML, crawler snippets, and AI engine answers are wrapped in untrusted-data boundaries and scanned by `sanitizeUntrustedContent()` before any prompt construction or automated action.
- **Approval Gates & Rollback**: All write-side execution (CMS publishing, schema injection, content updates) requires an explicit `approved` state transition recorded in `audit_logs`, preserving a full `before_snapshot` for deterministic one-click rollback.

## Durable Jobs, Deduplication & Budget Metering
- PostgreSQL-backed `jobs` table with `idempotency_key` unique constraint per tenant so duplicate paid requests (LLM probes, SERP API calls, crawls) return the existing job/result instead of double-billing.
- Per-project monthly GBP/USD budget cap (`budget_limit_cents`) checked atomically before queueing or executing any paid provider call.
- Lease-based worker claims with `lease_expires_at` enable automatic crash recovery when a worker terminates mid-job; explicit `cancelled` transitions halt in-flight/queued work cleanly.
