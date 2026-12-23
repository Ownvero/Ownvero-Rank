# Ownvero Rank V2 internal evaluation guide

14 December 2026 · [Release decision](COMPLETION.md) · [Founder checklist](FOUNDER-ACCEPTANCE.md) · [Security review](SECURITY-COMPLETION.md)

> **V2.1:** this guide describes the V2 release (migrations through 0014). For V2.1 (through 0018), use the [V2.1 operations guide](OPERATIONS-V2.1.md) and the [founder testing guide](FOUNDER-TESTING-GUIDE.md). The V2 procedures below still describe how to roll back to V2.

Use a disposable installation with fictional or approved test records. Keep supplier keys, paid schedules, real contact information and remote publishing disconnected. This branch retains the offline licensing implementation and independent PostgreSQL installation. The product manifests retain version 1.0.0. Identify this candidate by the revision in the package manifest, never by the manifest version alone.

## Choose a package

The source archive contains the application, migrations, Compose files, Python utility, MCP server, tests and documentation. Each Linux image archive contains the Ownvero Rank Node runtime for the API and worker plus the nginx web image. Use the matching architecture and pull the official PostgreSQL 16 Alpine image separately. A disconnected operator can transfer that image from a trusted registry in advance. The optional Python research profile requires its own Python 3.12 image. No paid API or Ownvero sibling product is needed for a local installation.

Use Docker Engine with BuildKit and Compose v2. Commands assume a Bash shell with OpenSSL and GNU checksum tools. Verify the trusted checksum list before unpacking. If you only have selected files, use `sha256sum --ignore-missing -c SHA256SUMS` and confirm that each required file was checked. A checksum detects changes and cannot authenticate who produced it.

```bash
sha256sum -c SHA256SUMS
case "$(uname -m)" in
  x86_64|amd64) export OWNVERO_RANK_ARCH=amd64 ;;
  aarch64|arm64) export OWNVERO_RANK_ARCH=arm64 ;;
  *) echo "Select a supported Linux machine"; exit 1 ;;
esac
docker load -i "ownvero-rank-v2-linux-$OWNVERO_RANK_ARCH.tar.gz"
docker image inspect --format '{{.Architecture}} {{.Id}}' "ownvero-rank-runtime:$OWNVERO_RANK_ARCH" "ownvero-rank-web:$OWNVERO_RANK_ARCH"
tar -xzf ownvero-rank-v2-source.tar.gz
cd ownvero-rank-v2
```

## Clean installation

Use a new directory, a unique Compose project and available loopback ports 4000, 5173 and 5432. Keep any existing installation offline during this test. The following command creates a new local secrets file and refuses to overwrite one. Keep the master key in separate protected recovery storage. A fresh key cannot decrypt an existing vault.

```bash
export COMPOSE_PROJECT_NAME=ownveroRankreview
(
  set -euC
  umask 077
  {
    printf 'POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 24)"
    printf 'OWNVERO_RANK_MASTER_KEY=%s\n' "$(openssl rand -hex 32)"
    printf 'OWNVERO_RANK_BOOTSTRAP_TOKEN=%s\n' "$(openssl rand -hex 28)"
  } > .env
)
function ownvero_rank_review() {
  docker compose -f docker-compose.yml -f docs/v2/compose.images.yml "$@"
}
ownvero_rank_review up --no-build --wait --wait-timeout 240
ownvero_rank_review ps
curl -fsS http://127.0.0.1:5173/healthz
curl -fsS http://127.0.0.1:5173/api/health
ownvero_rank_review exec -T postgres psql -U ownvero_rank -d signal -c 'SELECT id FROM schema_migrations ORDER BY id'
```

Expect four healthy services, an API status of ok and migrations through `0014_workbook_reports`. For a source-only build, use `docker compose up --build --wait` with the base file and the same environment. Do not mix source and prebuilt services from different revisions.

1. Visit [the local workspace](http://127.0.0.1:5173). Use **Set up Ownvero Rank** and the bootstrap token in your local protected file. Choose a unique owner password. Check sign-out and sign-in. The production containers start without sample data.
2. Create an isolated workspace for each trust boundary. Use a redacted HTML snapshot for onboarding. A live URL initiates an outbound request. Review discovered facts before saving. Never give an agency client a staff role to limit them to one project.
3. Follow the [acceptance checklist](FOUNDER-ACCEPTANCE.md). Do not enter live keys. Check **Automation** for schedules, running jobs and billing holds before shutting down.
4. Use `ownvero_rank_review stop` to preserve the volume. Keep the same directory, project name, architecture and secrets when restarting. Do not remove volumes during a rollback.

## Upgrade and rollback from workbench 0009

**Before changing data**, use a separate test database. Retain the old checkout, runtime, keys, volumes and configuration. Freeze scheduling and external dispatch, wait for outstanding work and reconcile uncertain charges and publication receipts. Stop both the API and workers. A running job may already have reached a supplier. Shutting down a process cannot cancel that remote effect.

1. Take a full database dump using a PG16 client and a protected direct database URL. Copy the dump and SHA-256 sidecar together. Store secrets separately. The compressed dump contains private records and is unencrypted.
2. Restore to a new, empty PostgreSQL 16 database. Preserve the authorised master key and database owner. Check the database name, project and tenant counts, sampled documents and migration IDs before changing the target.
3. Run the updated migration command against that copy twice. Expect 0010 crawl frontier, 0011 access controls, 0012 credential scopes, 0013 research snapshots and 0014 workbook reports, then no further work. PostgreSQL 15 or later is needed for the new uniqueness constraint. This run used 16.16.
4. Start the new API first. Review memberships, rotate previously unbound publishing credentials and check the exact destination. Legacy numeric budget amounts were retained. Review them in **USD cents** before enabling any paid execution. Check pending jobs, schedules, approvals and report access before resuming workers. See [connector changes](CONNECTOR-COMPLETION.md) and [supplier checks](PROVIDER-COMPLETION.md).
5. For rollback, stop all updated services and restore the trusted pre-upgrade dump into another empty database. Redirect the old checkout and keys to that restored copy. Verify 0009 and sample records before starting old processes. Never run an old worker against an upgraded queue. Reconcile any writes or remote effects since the dump separately. A rollback to an earlier dump loses subsequent local changes.

```bash
DATABASE_URL="${OLD_DIRECT_URL:?Set the stopped source database}" bash scripts/pg-backup.sh ./private-backups
DATABASE_URL="${NEW_EMPTY_URL:?Set the empty upgrade target}" bash scripts/pg-restore.sh "${DUMP_PATH:?Set the trusted .sql.gz path}"
DATABASE_URL="$NEW_EMPTY_URL" DATABASE_URL_UNPOOLED="$NEW_EMPTY_URL" pnpm db:migrate
DATABASE_URL="$NEW_EMPTY_URL" DATABASE_URL_UNPOOLED="$NEW_EMPTY_URL" pnpm db:migrate
# Use this last command only for a separate rollback rehearsal.
DATABASE_URL="${ROLLBACK_EMPTY_URL:?Set the empty rollback target}" bash scripts/pg-restore.sh "$DUMP_PATH"
```

The migration commands require Node 22+ and the pinned pnpm installation with `pnpm install --frozen-lockfile`. The runtime image also contains `node apps/api/dist/migrate.mjs`. For a Compose database, use `ownvero_rank_review run --rm --no-deps api node apps/api/dist/migrate.mjs` only after ensuring the correct database is running and reachable. No cloud deployment is required. Settings backups are scoped portable copies and exclude credentials, accounts, active work and grants. See [access and recovery](ACCESS-COMPLETION.md).

## Repeat the engineering checks

Use separate disposable databases. Never point migration tests at a populated installation. For the integration run supply `OWNVERO_RANK_TEST_PG_ADMIN_URL` for a loopback cluster where the test role can create databases and `OWNVERO_RANK_TEST_PG_MIGRATION_URL` for one empty migration database. The following test passes overlap.

```bash
pnpm install --frozen-lockfile
pnpm build
(cd apps/web && pnpm exec astryx doctor --built .)
pnpm audit --prod
pnpm test --hookTimeout=120000 --testTimeout=120000 --maxWorkers=2
unset OWNVERO_RANK_TEST_PG_ADMIN_URL OWNVERO_RANK_TEST_PG_MIGRATION_URL
pnpm test --hookTimeout=120000 --testTimeout=120000 --maxWorkers=2
pnpm typecheck
pnpm test:benchmarks
pnpm test:python
```

For Chromium tests use separate shells for API, UI and checks. Install Python Playwright, Chromium and axe-core 4.11.1. The scripts create a known test identity, change data and may create schedules. Keep this developer-only demo on loopback with an empty database, no worker, no injected credentials and no tunnel. Use a fresh database for a second run. Retain full screenshots privately until checked for secrets.

```bash
# Shell 1
OWNVERO_RANK_SEED_DEMO=true HOST=127.0.0.1 PORT=4099 DATABASE_URL="${DEMO_EMPTY_URL:?Set empty demo database}" pnpm exec tsx apps/api/src/server.ts
# Shell 2
OWNVERO_RANK_API_URL=http://127.0.0.1:4099 pnpm --filter @ownvero-rank/web exec vite preview --host 127.0.0.1 --port 4199 --strictPort
# Shell 3
export OWNVERO_RANK_WEB_URL=http://127.0.0.1:4199 CHROME_PATH=/usr/bin/chromium OWNVERO_RANK_BROWSER_TIMEOUT_MS=60000
export AXE_PATH="${AXE_PATH:?Point to axe.min.js}"
pnpm test:e2e
python3 scripts/inventory-check.py
python3 scripts/connector-check.py
python3 scripts/editorial-check.py
python3 scripts/client-report-check.py
pnpm test:visual
pnpm test:investigations
```

The [performance report](PERFORMANCE-COMPLETION.md) describes the longer scale tests. Browser checks cover specific paths, sizes and automated rules. Keyboard, screen reader, long translations, error recovery, upload limits, concurrent edits and empty data need additional human testing before wider access.
