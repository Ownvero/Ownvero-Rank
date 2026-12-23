# Ownvero Rank V2.1 operations guide

15 December 2026 · [Founder testing guide](FOUNDER-TESTING-GUIDE.md) · [Release decision](../../RELEASE_DECISION.md) · [Security record](SECURITY-COMPLETION.md)

This guide installs, upgrades, backs up, restores and rolls back a self-hosted Ownvero Rank V2.1 on Linux. Every procedure here was rehearsed on disposable Compose projects; the transcripts are linked from each section. Use fictional or approved test data while Ownvero Rank is in internal testing.

## Requirements

* Linux on amd64 (x86-64) or arm64 (aarch64). The amd64 release was verified natively. The arm64 release was verified **only under QEMU emulation** on an x86-64 host. See [ARM64](#arm64).
* Docker Engine with Compose v2 and BuildKit. The rehearsals used Docker 29.9.3 and Compose 5.7.1.
* OpenSSL, GNU coreutils (`sha256sum`), `curl` and Python 3 (only for the smoke script).
* Free loopback ports 4000 (API), 5173 (web) and 5432 (PostgreSQL). Nothing is published beyond 127.0.0.1. Put a TLS reverse proxy in front for remote access.
* No cloud account, paid API or Ownvero sibling product is required.

## The release kit

| File | Contents |
| --- | --- |
| `SHA256SUMS` | Checksums of every file below |
| `install.sh` | One-command installer (the same file as `scripts/install.sh`) |
| `ownvero-rank-v2.1-source.tar.gz` | Source, migrations, Compose files, scripts and documentation |
| `ownvero-rank-v2.1-linux-amd64.tar.gz` | `ownvero-rank-runtime:amd64` (API and worker) and `ownvero-rank-web:amd64` (nginx) |
| `ownvero-rank-v2.1-linux-arm64.tar.gz` | The same images for arm64 |

PostgreSQL is the official `postgres:16-alpine` image. Docker pulls it on first start. For a disconnected host, transfer it from a trusted registry in advance.

A checksum detects a damaged or altered file. It cannot prove who produced the kit. Obtain `SHA256SUMS` from a source you trust: the private release store described in [release/README.md](release/README.md), cross-checked against [release/SHA256SUMS](release/SHA256SUMS) on the `completion/ownvero-rank-v2.1` branch.

## Install with one command

From the directory that holds the kit:

```bash
bash install.sh
```

The installer:

1. Verifies the checksums of the source and the image archive for this CPU.
2. Loads the images and checks their architecture.
3. Unpacks the source into `./ownvero-rank-v2.1`. It refuses if that directory exists.
4. Writes `.env` with a new database password, master key and bootstrap token (mode 600). It never overwrites an existing file.
5. Starts PostgreSQL, API, worker and web, and waits until all four report healthy.

Options: `--dir <path>` and `--project <compose project name>`. Then:

1. **Copy `.env` to protected recovery storage.** Without `OWNVERO_RANK_MASTER_KEY` the encrypted credentials in the database cannot be recovered. A new key cannot decrypt an old vault.
2. Open <http://127.0.0.1:5173>, choose **Set up Ownvero Rank** and enter `OWNVERO_RANK_BOOTSTRAP_TOKEN` from `.env`. Only one owner can be claimed this way.

Verified: [fresh install transcript and smoke results](evidence/v21/install/) (13/13 on amd64, 13/13 on arm64 under emulation).

## Daily operation

Run every command from the installation directory:

```bash
export COMPOSE_PROJECT_NAME=signal OWNVERO_RANK_ARCH=amd64   # arm64 on ARM hosts
alias signal='docker compose -f docker-compose.yml -f docs/v2/compose.images.yml'
signal ps
curl -fsS http://127.0.0.1:5173/healthz
curl -fsS http://127.0.0.1:5173/api/health
signal logs --tail 100 worker
```

* **Health.** Each service has a Docker health check. `signal ps` shows `healthy` for all four.
* **Users.** The API and worker run as `node`, the web server as `nginx`. Only PostgreSQL's official entrypoint starts as root, before it drops to `postgres`.
* **Data.** All state lives in the `<project>_ownvero_rank_pgdata` volume. `signal stop` and `signal up` keep it. `signal down -v` **deletes it**. Never use `-v` on a real installation.
* **Crash recovery.** Every service uses `restart: unless-stopped`. In the rehearsal, killing the API or worker process made Docker restart it, it became healthy again, and a new job was processed afterwards ([recovery log](evidence/v21/install/recovery.log)). A job that was running when its worker died is reclaimed after its lease expires.
* **More workers.** `signal up -d --scale worker=3`. Workers coordinate through PostgreSQL leases.
* **Stopping work safely.** Before maintenance, an owner can use **Emergency suspend** in **Automation**, or let running jobs finish. Stopping a process cannot recall a request that a supplier already received.

### Smoke check after any change

`scripts/compose-smoke.py` runs an offline journey through nginx. It never contacts a real site: the audit uses pasted HTML and the crawl targets a reserved `.invalid` host.

```bash
python3 scripts/compose-smoke.py setup  --env .env --state /secure/path/smoke-state.json   # new installation only
python3 scripts/compose-smoke.py verify --state /secure/path/smoke-state.json              # after restart, upgrade or restore
```

`setup` claims the owner account. Use it only on a disposable installation. The state file holds that account's password, so keep it out of Git.

## Back up

Stop the API and worker so that the dump is consistent with no work in flight. Then run:

```bash
signal stop web worker api
bash scripts/pg-backup.sh /secure/backups
signal up -d --wait
```

The script writes `ownvero-rank-pg-<UTC time>.sql.gz` and a `.sha256` sidecar, with owner-only permissions, and never overwrites a file. The dump holds private records and is **not encrypted**. Store it encrypted, and separately from `.env`.

**Settings → Projects, license & backup** also offers an encrypted, tenant-scoped portable export. It is a complement, not a replacement: it excludes credentials, accounts, active work and grants.

## Restore into an empty database

Restore only into a **new, empty** database, never over a live one:

```bash
export COMPOSE_PROJECT_NAME=ownvero-rank-restore OWNVERO_RANK_ARCH=amd64
cp /secure/recovery/.env .env              # the original master key
signal up -d --wait postgres               # new empty volume; do not start the API yet
bash scripts/pg-restore.sh /secure/backups/ownvero-rank-pg-<time>.sql.gz
signal up -d --wait
```

`pg-restore.sh` checks the sidecar checksum and the gzip stream before sending any SQL. It restores in a single transaction and stops at the first error. A damaged or failing dump therefore leaves the target empty and unchanged.

**Recovering from a failed restore.** If the script exits non-zero, the target has no partial data. Fix the cause and run the same command again against the same empty database, or use another dump. Do not start the API against a half-restored database. The script makes that impossible, but check with `signal exec -T postgres psql -U ownvero_rank -d signal -c '\dt'` if in doubt.

Verified: a tampered dump (exit 1) and a dump that fails after loading most rows (exit 3) both left 0 tables, and the good dump then restored and passed 5/5 checks ([rehearsal](evidence/v21/install/rehearsal-amd64/rehearsal.log), step 5).

## Upgrade from V2 (migration 0014) to V2.1 (0018)

V2.1 adds migrations `0015`–`0018`. They are additive, take an advisory lock and are safe to run twice.

1. **Freeze.** Pause schedules and external dispatch, let running jobs finish, and reconcile any uncertain charges or publication receipts.
2. **Back up** the V2 database, as above, and keep the old source directory, images and `.env`.
3. **Load the V2.1 images** and unpack the V2.1 source into a new directory. Copy the existing `.env` into it unchanged.
4. **Migrate**, then run the migration again to confirm there is nothing left:

   ```bash
   export COMPOSE_PROJECT_NAME=<same project name as V2> OWNVERO_RANK_ARCH=amd64
   signal stop
   signal up -d --wait postgres
   signal run --rm --no-deps -T api node apps/api/dist/migrate.mjs   # applied 0015 … 0018
   signal run --rm --no-deps -T api node apps/api/dist/migrate.mjs   # up to date
   signal up -d --wait
   ```

5. **Verify.** Sign in, check that projects, evidence and job history are present, then resume schedules. The Pages inventory now reports freshness. A first request on a large project may return *Preparing the page inventory* while the snapshot builds in the background.

The same project name keeps the same data volume. Verified from the V2 baseline `06bad11` on amd64 and on arm64 under emulation ([amd64](evidence/v21/install/rehearsal-amd64/), [arm64](evidence/v21/install/rehearsal-arm64/)).

## Roll back

Migrations are not reversed. A rollback returns to the **pre-upgrade backup**:

1. Stop every V2.1 service. Never run an old worker against an upgraded database.
2. Restore the pre-upgrade dump into a new, empty database under a **new** project name, using the old release's directory and the original `.env`.
3. Start the old release against it and verify migrations end at `0014_workbook_reports`.

Anything written after the backup is not in the restored copy. Reconcile it separately. Keep the upgraded volume until you have decided.

Verified: step 6 of both rehearsals restored the pre-upgrade dump, ran the V2 images and passed 5/5.

To repeat the whole rehearsal on your own hardware:

```bash
OLD_TAG=<old image tag> NEW_TAG=amd64 OLD_SRC=<old source checkout> \
  bash scripts/release-rehearsal.sh /tmp/ownvero-rank-rehearsal
```

It uses its own Compose projects and volumes, and removes only those.

## ARM64

The arm64 images were built and tested under QEMU user-mode emulation on an x86-64 host. Every container, PostgreSQL included, reported `aarch64`. Install, crash recovery, upgrade, restore, failed restore and rollback all passed. Emulation proves the images contain working arm64 binaries. It does **not** prove native performance or behaviour on ARM hardware. A native ARM64 run of `release-rehearsal.sh` is still required before ARM64 is supported (**EXTERNALLY BLOCKED**: no ARM hardware was available). The rehearsal prints `execution=NATIVE` or `execution=EMULATED` so that the two cannot be confused.

## Offline licensing

Licences are verified locally with no network call. An owner enters the key under **Settings → Projects, license & backup** (`POST /api/admin/license`).

* `SIG-PERP-V2-…` keys carry an Ed25519 signature. Set `OWNVERO_RANK_LICENSE_PUBLIC_KEY` (PEM) in `.env` to verify them. Without it, Ownvero Rank runs Starter entitlements and states why.
* Legacy v1 keys are still accepted but are not cryptographically protected. See the [security record](SECURITY-COMPLETION.md#findings-still-open). The move to signed keys is described in [LICENSE-TRANSITION.md](LICENSE-TRANSITION.md). Put the public key in `.env` as a quoted multi-line value.

## Building images yourself

```bash
docker build --target runtime -t ownvero-rank-runtime:amd64 .
docker build --target web -t ownvero-rank-web:amd64 .
```

Behind a TLS-inspecting proxy, add `--secret id=build_ca,src=/path/to/ca-bundle.pem`. The CA is mounted for the dependency install step only and is never stored in an image layer.

## Remove a disposable installation

```bash
signal down -v    # deletes the database volume
```
