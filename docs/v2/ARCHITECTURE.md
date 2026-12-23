# Ownvero Rank V2 architecture and operator guide

For the 14 December build through migration 0014, start with [installation and recovery](INTERNAL-TESTING.md). Use PostgreSQL 16. The instructions below describe the earlier 0009 checkout.

12 December 2026 · Integration branch · [Feature and verification ledger](LEDGER.md) · [Measured performance](PERFORMANCE.md) · [Provider contracts](PROVIDERS.md)

Use this guide for a fresh installation or an upgrade from PostgreSQL schema 0005. The four additive migrations through 0009 add indexes, a daily search table and an exact URL key function. **Plan a write pause for existing installations.** A Vercel build with database credentials can apply migrations before the new application is ready. Run the rehearsal and backup steps before allowing that build.

[Runtime](#runtime-and-ownership) · [Data](#which-data-answers-which-question) · [Setup](#configure-the-runtime) · [Upgrade](#upgrade-from-0005) · [Recovery](#backup-restore-and-rollback) · [Verification](#verification-checklist)

## Runtime and ownership

| Component | Responsibility | Operational boundary |
| --- | --- | --- |
| [React 19 workspace](../../apps/web/src/App.tsx) | Ownvero Rank light and dark themes built on Astryx, [navigation](../../apps/web/src/navigation.ts), filtered reads and user actions | The URL carries route, workspace, project, range and selected filters. Keep sensitive data out of shareable query strings. Preferences are browser-local. Saved views belong to a workspace user. |
| [Fastify API](../../apps/api/src/app.ts) | Session and API token authentication, permissions, project reads, changes, schedules and approvals | [Membership checks](../../apps/api/src/auth.ts) resolve `x-ownvero-rank-tenant`. A bearer token is bound to one tenant. Cookie-authenticated writes require `x-requested-with: ownvero-rank`. The tenant or project in a URL grants no access. |
| [Drizzle and PostgreSQL](../../packages/db/src/client.ts) | Source of record for tenant data, encrypted provider credentials, observations, jobs, reservations, content and approvals | Production requires PostgreSQL. The [vault](../../packages/db/src/crypto.ts) uses AES-256-GCM. Keep the original master secret available separately for recovery. Treat documents, prompts, logs and exports as sensitive data. |
| [Durable queue](../../packages/jobs/src/queue.ts) and [job handlers](../../apps/api/src/job-runtime.ts) | Enqueue, reserve spend, claim work, checkpoint, retry and settle | PostgreSQL coordinates claims with `FOR UPDATE SKIP LOCKED`. Expired claims may be retried. A database transaction cannot undo an external HTTP request. Reconcile provider receipts before replaying uncertain work. |
| [MCP](../../apps/mcp/src/index.ts) | Optional stdio tools and project evidence | `pnpm dev:mcp` opens the database directly and checks `OWNVERO_RANK_API_TOKEN` at boot and on each tool call. Configure the same database and migration connection as the API. The Python research utility is a separate optional CLI. |

The persistent [worker](../../apps/api/src/worker.ts) runs up to 50 jobs per drain with a 55-second target and a five-second default idle wait. The HTTP alternative is `GET /api/cron/tick` with `Authorization: Bearer <CRON_SECRET>`. Each tick enqueues due schedules and processes up to 20 jobs with a default 20-second budget (`OWNVERO_RANK_CRON_BUDGET_MS`). These are drain limits. An in-flight operation can extend past the target. A running web interface alone does not service the queue.

## Which data answers which question?

### Current inventory and history

Paths below use `/api/projects/:projectId` as their prefix.

| Endpoint | Coverage and use |
| --- | --- |
| `GET /overview` | Legacy consumers retain the full keyword and audit arrays. This potentially expensive response preserves the existing KPI definitions. |
| `GET /overview?view=workspace` | The web client receives the 200 highest-volume keywords, nulls last, and 100 most recent audit rows. Counts and mean audit readiness cover all matching rows. Keyword clusters and keyword inputs to the graph use the sample. Observation, opportunity, revenue and job arrays can still grow. Crawls and automation tasks are limited to 10 and 25 respectively. |
| `POST /research/grid` | [Full inventory query](../../apps/api/src/research-grid.ts) with count, 25-row pages, selectable sort and ID tie-break. Text search matches literal substrings in term, cluster or target URL. Intent, origin and movement filters apply before paging. Deep offsets and substring scans can cost more. |
| `GET /research/grid/:id` | Up to 12 most recent snapshots for the row's market and case-insensitive term within the project. Check the returned engine on each record. History can span engines. A current keyword row and a dated rank observation are different units. |
| `PATCH /research/cluster` and `POST /research/export` | A cluster edit locks and verifies up to 250 IDs in one audited transaction. CSV export walks the selected or filtered inventory by ID in 500-row batches, independent of the visible page or sort. Concurrent changes can affect the export. |

The grid treats DataForSEO keyword metrics as provider estimates even when older rows recorded a live request. CPC uses minor units and a source-specific currency where available. Preserve missing values. Consult [the benchmark](PERFORMANCE.md) for tested sizes, hardware and limitations. Its million observations are synthetic rank snapshots, with 100,000 distinct current keywords.

### Page investigation and imported performance

[Page intelligence](PAGES.md) reduces audit, tracking, search import, link, answer and conversion evidence independently before joining. The inventory endpoint returns 25 rows per request. The detail route keys the exact URL by its UTF-8 SHA-256 digest. The digest enables short links and indexed retrieval. Every read still checks the tenant and project. Reviews lock the project row while checking for existing work and recording the task and audit entry in one transaction.

[Search imports](SEARCH-PERFORMANCE.md) store daily query/page pairs with their own date anchor. The API uses adjacent observed periods for comparisons, weighted position and aggregate clicks divided by aggregate impressions for CTR. The overview graph renders up to 90 dates ending at the latest sample. Charts leave gaps when there are no observations.

### Portfolio and period comparison

[`GET /api/portfolio`](../../apps/api/src/portfolio.ts) aggregates all projects in the selected tenant. `range` accepts `7d`, `30d` (default), `90d` and `all`. With a finite duration D, the current window includes both `asOf − D` and `asOf`. The preceding window runs from `asOf − 2D` up to, but excluding, `asOf − D`. All-time returns no prior period. By default each demo project selects `demo_seed` and other projects select `live_observed`. An explicit `source` selects one origin across projects, including `imported`.

- Answer counts exclude Google and Bing organic rankings. Mention, citation and recommendation counts refer to observation rows. An answer with one or more brand-owned citations contributes one cited observation. Repeated observations of a query carry repeated weight. The interface leaves rates unavailable when the denominator is zero.
- Readiness uses the latest audit per URL **inside each period**. A changing URL mix can move the average. The legacy overview API also exposes an average of historical audit rows.
- Conversion value sums only conversion events in minor units. [The UI](../../apps/web/src/views/Overview.tsx) uses the project currency and distinguishes missing events from zero conversions. The legacy overview sums all revenue-event values. There is no currency conversion here.
- Priorities and pending approvals are current workload counts. Last evidence is the latest included answer, audit or revenue timestamp. One fresh feed can mask an older feed.

### Provider evidence and experiments

[Provider adapters](PROVIDERS.md) distinguish returned API model labels, citation annotations, organic results and replayed inputs. API outputs do not establish consumer interface exposure. Retrieval-only URLs are discarded. Historical pricing labels were not backfilled. Estimates, fixture tests and actual invoices answer different questions. Verify supported models and tool charges before enabling paid schedules. [Atomic reservations](../../apps/api/src/metered-execution.ts) constrain the configured estimates. Stale or missing tariffs can understate actual spend.

[Experiment measurement](../../apps/api/src/outcomes.ts) uses live observations of the registered engine, exact treatment and control queries, and four seven-day bins before and after experiment creation. The API rejects more than 12,000 treatment plus control entries or 100,000 matching observations. An eligible comparison requires the following.

1. At least 16 distinct queries in each arm, no empty or overlapping normalised aliases across arms or holdouts, and a completed 28-day follow-up.
2. Each query has data every week. The recorded provider version, market, language and accepted collection method remain stable and verifiable.
3. Citation rates are averaged equally across weeks and queries. Adjusted lift equals the treatment change minus the control change. Repeating a query cannot increase the number of independent units.

Use `controlled`, `adjustedLift` and `reasons` together. Ineligible results have null adjusted lift and a legacy `netLift` of zero. The 95% Hoeffding interval assumes independent query changes. The reported p-value is an upper bound. At 16 queries per arm the half-width is about 96 percentage points. Creation time only approximates the intervention. Parallel trends, spillover and changes behind stable model labels remain unverified. Treat the comparison as association. Learning requires an eligible interval excluding zero, an active matching strategy and an unused live experiment. The [transaction](../../apps/api/src/app.ts) claims the outcome and versions the strategy together.

## Workflows that change state

The following project routes use the same `/api/projects/:projectId` prefix as the inventory routes.

**Crawling.** The synchronous `POST /crawls` remains available. `POST /crawls/queue` accepts a seed URL, 1–25 pages (default 12), spacing of 100–2,000 ms (default 250) and an optional idempotency key. Reuse the same key and payload for a retry. The default key changes by minute. Check `GET /jobs?type=site_crawl` under the project and cancel with `POST /api/jobs/:jobId/cancel`. [Static discovery](../../packages/search-infra/src/site-crawler.ts) checks robots policy, sitemaps and same-origin links. Spacing applies per job. There is no global host throttle or browser rendering. The worker saves a lease-checked checkpoint of up to 2 MiB and omits its internal queue from public job results. Cancellation prevents later commits but an issued request can still finish. The final crawl, audits and settlement commit together. An orphan finding is relative to the traversed site sample.

**Editorial work.** [The editor](../../apps/web/src/views/OpportunitiesAndContentViews.tsx) creates v1 explicitly. After 1.5 seconds of inactivity it saves a changed title or body on existing drafts. Wait for the saved status before switching sections. Source notes are transient until an approval request stores them. [`PATCH /content/:documentId`](../../apps/api/src/completion-routes.ts) locks the document, checks supplied `expectedVersion` and `expectedStatus`, and rejects stale writes with 409. Autosave requires a version and cannot submit or overwrite a non-draft. Older manual clients can omit preconditions and lose this protection. Upgrade them to send both fields.

The new `revisionHistory` array in the existing `briefJson` field retains up to five prior snapshots within 512 KiB. The previous body remains available separately for oversized documents or older records. Restoring creates a new draft. A versioned submission requires separate evidence. A failed factual gate can save a draft with no approval. Confirm the returned approval matches the new version before reporting success. Approval and external publication are separate actions. The publication guard in `5bf5a92` requires a signed binding to the project, exact revision, evidence, connector and previous content. New deployments must resubmit old unsigned approvals for review before external execution. Manual approval remains local. A failed or ambiguous dispatch may require manual reconciliation. Inspect `publishing`, `rolling_back` and `verification_required` records against the destination before any retry. The [security report](security_best_practices_report.md) lists required egress and recovery work.

**Schedules and reports.** POST `/api/projects/:projectId/schedules` accepts `type`, `payload` and `intervalMinutes`. Send `preview: true` for a quote without scheduling. The UI asks for confirmation on recurring metered work. A stored key alone cannot verify provider availability, contractual access or final price. Jobs can be due on the next worker tick. Pause or delete a schedule to prevent future enqueues. Cancel already queued work separately.

Scheduled reports create executive HTML in the archive. Manual generation also supports PDF and CSV. No automatic mail is sent. New executive reports use all-time answers of the project origin, exclude organic rankings, keep the latest audit per URL and count only conversion events as revenue. A project with imported evidence can differ from an explicit source filter in the portfolio. The historical archive remains unchanged and may use older totals. The [report tests](../../packages/content-execution/src/reporting.test.ts) check the calculation and spreadsheet cell handling.

## Configure the runtime

Use the repository root, Node 22 (locally measured on 22.23.4), pnpm 12.21.0 and `pnpm install --frozen-lockfile`. For development, `pnpm dev` starts Vite on 5173 with an API proxy to port 4000. Without PostgreSQL, development uses local PGlite. `OWNVERO_RANK_SEED_DEMO=true` enables fictional fixtures only in development. For a separate worker use PostgreSQL and the same master key as the API. `pnpm worker` starts the worker separately.

| Production setting | Operator action |
| --- | --- |
| `NODE_ENV=production`, `DATABASE_URL` | Set a PostgreSQL URL. The standard server pool defaults to 10 connections, the worker to 4 and the Vercel function to 3 per instance. Budget for replicas. `OWNVERO_RANK_PG_POOL_MAX` adjusts the server and function. |
| `DATABASE_URL_UNPOOLED` | Supply a direct URL for the **same database** if runtime uses pooling. The runner falls back to `DATABASE_URL` when the direct variable is absent. Unset unused variables instead of setting empty strings. [Neon transaction pooling](https://neon.com/docs/connect/connection-pooling) cannot preserve the runner's session-level advisory lock across transactions. |
| `OWNVERO_RANK_MASTER_KEY` | Use at least 32 characters, for example the private output of `openssl rand -base64 48`. Keep the same key across API and worker instances and deployments. Changing it alone breaks existing vault decryption. |
| `OWNVERO_RANK_BOOTSTRAP_TOKEN`, `CRON_SECRET` | Generate independent secrets. The first owner supplies the bootstrap token. Missing setup credentials lock production bootstrap. Missing cron credentials disable the tick. |
| `OWNVERO_RANK_ALLOWED_ORIGINS`, `OWNVERO_RANK_LICENSE_PUBLIC_KEY` | Leave origins empty for same-origin use or list exact approved origins. Configure the offline verification key for signed licences where applicable. Leave demo seeding off. |

### Self-hosted Docker Compose

For a new installation only, copy [`.env.example`](../../.env.example) to a private `.env` and populate the values above plus a strong URL-safe `POSTGRES_PASSWORD`. [Compose](../../docker-compose.yml) constructs its own database URL for the local PostgreSQL 16 service. Its `ownvero_rank_pgdata` volume holds durable data. An external database requires overriding the service configuration. Preserve existing credentials and volumes on upgrade.

Run `docker compose up -d --build` and `docker compose ps` after the maintenance steps below for upgrades. [Nginx](../../deploy/nginx.conf) serves the app and proxies `/api/` through loopback port 5173. Terminate HTTPS at a trusted proxy there because production cookies are secure. Keep 4000 and 5432 private. The worker healthcheck only proves a process can run. Inspect job progression and worker logs.

### Vercel with Neon

Use separate preview and production databases, credentials and access scopes. Set both database URLs for the intended environment, with the direct URL available at build time. Bind runtime secrets to the corresponding environment. Use the root [Vercel configuration](../../vercel.json) and [build script](../../scripts/build-vercel.mjs). The build migrates first if either URL is supplied. With neither URL it skips migrations and produces packaging evidence only.

The output includes static assets and one Node 22 API function with a configured 60-second duration. [Request handling](../../apps/api/src/vercel.ts) never migrates. The default cron expression is `0 5 * * *`. If changing `OWNVERO_RANK_CRON_SCHEDULE`, reconcile `vercel.json` with the generated `.vercel/output/config.json` and verify the deployed schedule. For frequent work run a trusted persistent worker against the same database. Verify that a scheduled tick or worker actually processes a queued job.

## Upgrade from 0005

1. Record the deployed revision, environment, worker count and database identity. Rehearse on an isolated restored copy with outbound jobs disabled. Check disk headroom for indexes, temporary files and WAL. Review long transactions and measure the write pause. [Local timings and index sizes](PERFORMANCE.md) are workload-specific.
2. Pause writers, schedules, cron and workers, drain in-flight work and prevent concurrent deployment builds. Take a verified backup using the procedure below. API, worker and MCP startup can all trigger migration through [the database client](../../packages/db/src/client.ts).
3. Run `pnpm db:migrate` from the target revision with the direct connection configured. For Compose, use a trusted host with access to the target Postgres service, or allow a single upgraded API instance to migrate first while traffic is paused. A fresh database applies 0001–0009 in order.
4. Check the migration and index queries below, then rerun `pnpm db:migrate`. Expect `up to date`. Start matching application and worker revisions and perform the smoke checks before lifting the write pause.

| [Migration](../../packages/db/src/migrations.ts) | Indexes and operational cost |
| --- | --- |
| `0006_investigation_indexes` | `keywords_demand_idx`, `page_audits_recent_idx`, `portfolio_answers_idx` and `portfolio_revenue_idx` support project inventory ordering and time-window reads. All four run in one transaction. |
| `0007_rank_history_lookup` | `rank_snapshots_term_idx` indexes tenant, project, market, `lower(term)` and descending observation time. Budget extra storage and ongoing insert cost. |
| `0008_search_performance` | Stores tenant, project, source, day and query/page pair keys with clicks, impressions and position. New installations start empty. Importing the same pair for the same date updates the stored metrics. |
| `0009_page_evidence_indexes` | Creates the immutable SQL function `ownvero_rank_page_key(text)` using SHA-256 over UTF-8, plus five expression indexes. Ensure the migration role can create a function in the target schema and that runtime connections use that schema. Allow space for index builds and extra write cost. See the [measured trade-off](PAGE-BENCHMARK.md). |

The runner serialises migrations using an advisory lock. Each migration commits its SQL and SHA-256 checksum together. These ordinary [PostgreSQL index builds](https://www.postgresql.org/docs/16/sql-createindex.html) block writes on the affected tables while allowing ordinary reads. Locks can persist until the transaction commits. Monitor `pg_stat_progress_create_index` and blocking sessions. `IF NOT EXISTS` does not verify an existing index definition. Compare all five definitions and validity flags with the source.

```sql
SELECT id, checksum, applied_at FROM schema_migrations ORDER BY id;

SELECT c.relname, i.indisvalid, i.indisready, pg_get_indexdef(c.oid)
FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid
WHERE c.relnamespace = current_schema()::regnamespace
  AND c.relname IN ('keywords_demand_idx', 'page_audits_recent_idx',
                    'portfolio_answers_idx', 'portfolio_revenue_idx',
                    'rank_snapshots_term_idx', 'page_lookup_audit', 'page_lookup_keyword',
                    'page_lookup_link', 'page_lookup_import', 'page_lookup_event')
ORDER BY c.relname;
```

On failure stop the rollout. A failed 0007 leaves a committed 0006 intact. Resolve connection, space or lock problems and rerun through the runner. On `MIGRATION_TAMPERED` compare the installed revision and recorded checksum with the original migration. Preserve the migration history and ship any correction as a new migration.

## Backup, restore and rollback

Use Bash, a compatible PostgreSQL client, gzip and `sha256sum`. The [backup script](../../scripts/pg-backup.sh) writes a compressed plain SQL dump and adjacent checksum. It omits owners and grants. Record required roles and privileges separately. A tenant JSON export covers selected records and cannot rebuild the full installation. Store dumps encrypted with restricted access and retain the master secret separately.

Set `SOURCE_DIRECT_URL` and `RESTORE_DIRECT_URL` via a secret manager. Confirm the restore target is a **different, empty, isolated database**. Run these commands in the same shell, setting `BACKUP_FILE` to the exact path printed by the first command. The checksum includes the original file path. The URL comparison below catches an identical string. Check the target independently because two distinct URLs can point to the same database.

```bash
umask 077
DATABASE_URL="${SOURCE_DIRECT_URL:?Set a direct source URL}" bash scripts/pg-backup.sh ./backups
```

```bash
(
  set -eu
  test "${SOURCE_DIRECT_URL:?Set the source}" != "${RESTORE_DIRECT_URL:?Set the empty restore target}"
  test -s "${BACKUP_FILE:?Set the exact dump path}.sha256"
  sha256sum -c "$BACKUP_FILE.sha256"
  gzip -t "$BACKUP_FILE"
  DATABASE_URL="${RESTORE_DIRECT_URL:?Set an empty restore target}" bash scripts/pg-restore.sh "$BACKUP_FILE"
)
```

With no `DATABASE_URL` the scripts target the local Compose `ownvero-rank` database. The explicit guards above avoid that fallback. [Restore](../../scripts/pg-restore.sh) validates the archive, checks the selected file against its sidecar if present and runs the plain SQL dump in a single transaction. Retry in a fresh empty target. Check migration history, grants, tenant and project counts, representative document versions, scheduled work and a controlled vault decryption. Keep recovered jobs offline until external activity and budget reservations are reconciled.

For an application regression, pause writers and redeploy the prior API, web and worker together. The added indexes, search table and key function can remain. The older application cannot display new search imports or reconstruct review comparisons. Keep the new data and the migration records intact. Review queued crawl checkpoints, current approval versions and provider metadata before allowing older software to write. An application rollback leaves newer data in place. For data loss, validate a separate restored database, account for writes since the backup, then switch all database URLs together. Retain the previous database for investigation. Neither recovery path reverses CMS actions or provider charges.

## Verification checklist

- Check `GET /api/health` and, on Compose, `GET /healthz`. Both are shallow responses. Sign in through HTTPS, read an authorised project, verify a different tenant is rejected and confirm the project survives a restart.
- In a disposable workspace, compare inventory counts with the research grid, export a filtered CSV and inspect rank dates. Edit a draft in two tabs and verify the stale save receives 409. Confirm a failed gate produces no approval. Queue a small authorised test site and verify progress, cancellation and completed audit records. Keep paid probes and publishing off during smoke checks.
- Run `pnpm check` and `pnpm build` locally. For real PostgreSQL tests use a test-only `OWNVERO_RANK_TEST_PG_ADMIN_URL` with permission to create disposable databases. The [migration test](../../packages/db/src/migrations.pg.test.ts) also requires `OWNVERO_RANK_TEST_PG_MIGRATION_URL` pointing to a fresh empty database for each run. Run `pnpm test:pg` and `pnpm test:pg:api`. Never use production test URLs.
- Run `(cd apps/web && pnpm exec astryx doctor --built .)` after building. For the browser journeys use only a disposable empty local database, demo seed enabled, no provider credentials, no worker or cron. Serve the development API on loopback with `OWNVERO_RANK_SEED_DEMO=true` and no production mode. Serve the built UI with Vite preview on port 4197 with `OWNVERO_RANK_API_URL` pointing to that API. The journeys bootstrap a known test account, create records and approve a manual-only demo revision. Never expose this instance publicly. Set `OWNVERO_RANK_WEB_URL` to the loopback URL. With Python Playwright and Chromium installed, run `pnpm test:e2e`, `pnpm test:investigations` and `pnpm test:visual`. Set up the browser and axe paths first. Allow the ordinary request quota to reset between suites if needed. The investigation suite writes HTML audits and page reviews in the demo and in a separate import fixture. Use a clean QA database for each complete run. Set `CHROME_PATH` for a custom browser and `AXE_PATH` to a local copy of axe-core 4.11.1's `axe.min.js`. Review screenshots separately.
- Verify Docker and `pnpm build:vercel` with isolated configuration. Local build success cannot establish deployment, real provider availability, commercial clearance or recovery readiness. Record actual outcomes and blockers in the [ledger](LEDGER.md).
