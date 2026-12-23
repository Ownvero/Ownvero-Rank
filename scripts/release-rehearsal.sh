#!/usr/bin/env bash
# Rehearse an Ownvero Rank release on disposable Compose projects: upgrade from an
# older release, idempotent migrations, backup, restore into an empty database,
# failed-restore recovery and rollback to the older release.
#
# Every stack uses its own Compose project and volume. Nothing here touches an
# existing installation, and the script removes only the projects it created.
#
# Usage:
#   OLD_TAG=v2-baseline NEW_TAG=amd64 OLD_SRC=<old checkout> \
#     scripts/release-rehearsal.sh <work-dir>
#
#   OLD_TAG / NEW_TAG  image tags: ownvero-rank-runtime:<tag> and ownvero-rank-web:<tag>
#   OLD_SRC            checkout of the older release (its compose file and scripts)
#   NEW_SRC            checkout of this release (default: this repository)
#   OLD_LEGACY=1       the older release predates V2.1 inventory freshness
set -euo pipefail

WORK="${1:?Usage: $0 <work-dir>}"
OLD_TAG="${OLD_TAG:?Set OLD_TAG}"
NEW_TAG="${NEW_TAG:?Set NEW_TAG}"
OLD_SRC="${OLD_SRC:?Set OLD_SRC to the older release checkout}"
NEW_SRC="${NEW_SRC:-$(cd "$(dirname "$0")/.." && pwd)}"
OLD_LEGACY="${OLD_LEGACY:-1}"
SMOKE="$NEW_SRC/scripts/compose-smoke.py"
PREFIX="${PREFIX:-signalrh}"
BASE="http://127.0.0.1:5173"

mkdir -p "$WORK"
WORK="$(cd "$WORK" && pwd)"
LOG="$WORK/rehearsal.log"
: > "$LOG"
say() { printf '\n== %s\n' "$*" | tee -a "$LOG"; }
run() { printf '$ %s\n' "$*" >> "$LOG"; "$@" >> "$LOG" 2>&1; }
legacy_flag() { if [[ "$OLD_LEGACY" == 1 ]]; then echo --legacy; fi; }

# A release directory holds that release's compose file, the image override,
# its backup scripts and the shared secrets file.
stage() {
  local dir="$1" src="$2"
  mkdir -p "$dir/docs/v2" "$dir/scripts"
  cp "$src/docker-compose.yml" "$dir/"
  cp "$NEW_SRC/docs/v2/compose.images.yml" "$dir/docs/v2/"
  cp "$src/scripts/pg-backup.sh" "$src/scripts/pg-restore.sh" "$dir/scripts/"
  cp -r "$src/deploy" "$src/workers" "$dir/"
  cp "$WORK/.env" "$dir/.env"
}
# dc <release-dir> <project> <tag> <compose args...>
dc() {
  local dir="$1" project="$2" tag="$3"; shift 3
  (cd "$dir" && COMPOSE_PROJECT_NAME="$project" OWNVERO_RANK_ARCH="$tag" \
    docker compose -f docker-compose.yml -f docs/v2/compose.images.yml "$@")
}
migrations() { dc "$1" "$2" "$3" exec -T postgres psql -U ownvero_rank -d signal -tAc 'SELECT string_agg(id, $$ $$ ORDER BY id) FROM schema_migrations'; }
table_count() { dc "$1" "$2" "$3" exec -T postgres psql -U ownvero_rank -d signal -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'"; }
cleanup() {
  for p in up rs rb fail; do
    for d in "$WORK/old" "$WORK/new"; do
      [[ -d "$d" ]] && dc "$d" "$PREFIX-$p" x down -v --remove-orphans >/dev/null 2>&1 || true
    done
  done
}
trap cleanup EXIT

if [[ ! -f "$WORK/.env" ]]; then
  (
    set -C; umask 077
    {
      printf 'POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 24)"
      printf 'OWNVERO_RANK_MASTER_KEY=%s\n' "$(openssl rand -hex 32)"
      printf 'OWNVERO_RANK_BOOTSTRAP_TOKEN=%s\n' "$(openssl rand -hex 28)"
    } > "$WORK/.env"
  )
fi
stage "$WORK/old" "$OLD_SRC"
stage "$WORK/new" "$NEW_SRC"
cleanup
{
  echo "old=$OLD_TAG $(docker image inspect -f '{{.Id}} {{.Architecture}}' "ownvero-rank-runtime:$OLD_TAG")"
  echo "new=$NEW_TAG $(docker image inspect -f '{{.Id}} {{.Architecture}}' "ownvero-rank-runtime:$NEW_TAG")"
  echo "host=$(uname -m) docker=$(docker version -f '{{.Server.Version}}') default_platform=${DOCKER_DEFAULT_PLATFORM:-native}"
  image_arch="$(docker image inspect -f '{{.Architecture}}' "ownvero-rank-runtime:$NEW_TAG")"
  case "$(uname -m)/$image_arch" in
    x86_64/amd64|aarch64/arm64|arm64/arm64) echo "execution=NATIVE ($image_arch)" ;;
    *) echo "execution=EMULATED ($image_arch images on a $(uname -m) host; not evidence of native behaviour or performance)" ;;
  esac
} | tee -a "$LOG"

say "1. Install the older release and record evidence"
run dc "$WORK/old" "$PREFIX-up" "$OLD_TAG" up --no-build --wait --wait-timeout 240
echo "migrations: $(migrations "$WORK/old" "$PREFIX-up" "$OLD_TAG")" | tee -a "$LOG"
python3 "$SMOKE" setup $(legacy_flag) --base "$BASE" --env "$WORK/.env" --state "$WORK/state.json" --report "$WORK/1-old-setup.json" | tee -a "$LOG"

say "2. Freeze work and take the pre-upgrade backup"
run dc "$WORK/old" "$PREFIX-up" "$OLD_TAG" stop web worker api
mkdir -p "$WORK/backups"
(cd "$WORK/old" && COMPOSE_PROJECT_NAME="$PREFIX-up" OWNVERO_RANK_ARCH="$OLD_TAG" bash scripts/pg-backup.sh "$WORK/backups/pre-upgrade") | tee -a "$LOG"
PRE_DUMP="$(ls "$WORK"/backups/pre-upgrade/ownvero-rank-pg-*.sql.gz)"
run dc "$WORK/old" "$PREFIX-up" "$OLD_TAG" stop

say "3. Upgrade in place: migrate twice, then start the new release"
run dc "$WORK/new" "$PREFIX-up" "$NEW_TAG" up -d --wait postgres
dc "$WORK/new" "$PREFIX-up" "$NEW_TAG" run --rm --no-deps -T api node apps/api/dist/migrate.mjs 2>&1 | tee -a "$LOG" "$WORK/3-migrate-first.txt"
dc "$WORK/new" "$PREFIX-up" "$NEW_TAG" run --rm --no-deps -T api node apps/api/dist/migrate.mjs 2>&1 | tee -a "$LOG" "$WORK/3-migrate-second.txt"
run dc "$WORK/new" "$PREFIX-up" "$NEW_TAG" up --no-build --wait --wait-timeout 240
echo "migrations: $(migrations "$WORK/new" "$PREFIX-up" "$NEW_TAG")" | tee -a "$LOG"
python3 "$SMOKE" verify --base "$BASE" --state "$WORK/state.json" --report "$WORK/3-upgraded-verify.json" | tee -a "$LOG"

say "4. Back up the upgraded release and restore it into an empty database"
run dc "$WORK/new" "$PREFIX-up" "$NEW_TAG" stop web worker api
(cd "$WORK/new" && COMPOSE_PROJECT_NAME="$PREFIX-up" OWNVERO_RANK_ARCH="$NEW_TAG" bash scripts/pg-backup.sh "$WORK/backups/upgraded") | tee -a "$LOG"
NEW_DUMP="$(ls "$WORK"/backups/upgraded/ownvero-rank-pg-*.sql.gz)"
run dc "$WORK/new" "$PREFIX-up" "$NEW_TAG" stop
run dc "$WORK/new" "$PREFIX-rs" "$NEW_TAG" up -d --wait postgres
(cd "$WORK/new" && COMPOSE_PROJECT_NAME="$PREFIX-rs" OWNVERO_RANK_ARCH="$NEW_TAG" bash scripts/pg-restore.sh "$NEW_DUMP") 2>&1 | tail -3 | tee -a "$LOG"
run dc "$WORK/new" "$PREFIX-rs" "$NEW_TAG" up --no-build --wait --wait-timeout 240
echo "migrations: $(migrations "$WORK/new" "$PREFIX-rs" "$NEW_TAG")" | tee -a "$LOG"
python3 "$SMOKE" verify --base "$BASE" --state "$WORK/state.json" --report "$WORK/4-restored-verify.json" | tee -a "$LOG"
run dc "$WORK/new" "$PREFIX-rs" "$NEW_TAG" down -v

say "5. Failed restores leave the target empty, then the good dump recovers it"
run dc "$WORK/new" "$PREFIX-fail" "$NEW_TAG" up -d --wait postgres
cp "$NEW_DUMP" "$WORK/backups/tampered.sql.gz"
cp "$NEW_DUMP.sha256" "$WORK/backups/tampered.sql.gz.sha256"
printf '\x00' | dd of="$WORK/backups/tampered.sql.gz" bs=1 seek=2048 conv=notrunc status=none
set +e
(cd "$WORK/new" && COMPOSE_PROJECT_NAME="$PREFIX-fail" OWNVERO_RANK_ARCH="$NEW_TAG" bash scripts/pg-restore.sh "$WORK/backups/tampered.sql.gz") >> "$LOG" 2>&1
tampered_exit=$?
set -e
echo "tampered dump: exit=$tampered_exit tables=$(table_count "$WORK/new" "$PREFIX-fail" "$NEW_TAG")" | tee -a "$LOG"
# A dump with a valid checksum whose SQL fails after most rows have loaded.
gzip -dc "$NEW_DUMP" > "$WORK/backups/late-failure.sql"
printf '\nINSERT INTO schema_migrations (id) VALUES (NULL);\n' >> "$WORK/backups/late-failure.sql"
gzip -9 "$WORK/backups/late-failure.sql"
sha256sum "$WORK/backups/late-failure.sql.gz" > "$WORK/backups/late-failure.sql.gz.sha256"
set +e
(cd "$WORK/new" && COMPOSE_PROJECT_NAME="$PREFIX-fail" OWNVERO_RANK_ARCH="$NEW_TAG" bash scripts/pg-restore.sh "$WORK/backups/late-failure.sql.gz") >> "$LOG" 2>&1
late_exit=$?
set -e
echo "late-failing dump: exit=$late_exit tables=$(table_count "$WORK/new" "$PREFIX-fail" "$NEW_TAG")" | tee -a "$LOG"
(cd "$WORK/new" && COMPOSE_PROJECT_NAME="$PREFIX-fail" OWNVERO_RANK_ARCH="$NEW_TAG" bash scripts/pg-restore.sh "$NEW_DUMP") 2>&1 | tail -2 | tee -a "$LOG"
run dc "$WORK/new" "$PREFIX-fail" "$NEW_TAG" up --no-build --wait --wait-timeout 240
python3 "$SMOKE" verify --base "$BASE" --state "$WORK/state.json" --report "$WORK/5-recovered-verify.json" | tee -a "$LOG"
run dc "$WORK/new" "$PREFIX-fail" "$NEW_TAG" down -v

say "6. Roll back: restore the pre-upgrade dump and run the older release"
run dc "$WORK/old" "$PREFIX-rb" "$OLD_TAG" up -d --wait postgres
(cd "$WORK/old" && COMPOSE_PROJECT_NAME="$PREFIX-rb" OWNVERO_RANK_ARCH="$OLD_TAG" bash scripts/pg-restore.sh "$PRE_DUMP") 2>&1 | tail -2 | tee -a "$LOG"
run dc "$WORK/old" "$PREFIX-rb" "$OLD_TAG" up --no-build --wait --wait-timeout 240
echo "migrations: $(migrations "$WORK/old" "$PREFIX-rb" "$OLD_TAG")" | tee -a "$LOG"
python3 "$SMOKE" verify $(legacy_flag) --base "$BASE" --state "$WORK/state.json" --report "$WORK/6-rollback-verify.json" | tee -a "$LOG"

say "Summary"
python3 - "$WORK" "$tampered_exit" "$late_exit" <<'EOF' | tee -a "$LOG"
import glob, json, os, sys
work, tampered, late = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
ok = True
for path in sorted(glob.glob(os.path.join(work, "[0-9]-*.json"))):
    checks = json.load(open(path))["checks"]
    passed = sum(c["ok"] for c in checks)
    ok &= passed == len(checks)
    print(f"{os.path.basename(path)}: {passed}/{len(checks)}")
first = open(os.path.join(work, "3-migrate-first.txt")).read()
second = open(os.path.join(work, "3-migrate-second.txt")).read()
print("first migration run:", first.strip().splitlines()[-1] if first.strip() else "(no output)")
print("second migration run:", second.strip().splitlines()[-1] if second.strip() else "(no output)")
ok &= "applied" in first and "up to date" in second
print("tampered restore refused:", tampered != 0)
print("late-failing restore refused:", late != 0)
ok &= tampered != 0 and late != 0
print("REHEARSAL", "PASSED" if ok else "FAILED")
sys.exit(0 if ok else 1)
EOF
