#!/usr/bin/env bash
set -euo pipefail
umask 077
set -o noclobber

# Self-hosted Ownvero Rank PostgreSQL backup script with SHA-256 verification.
# Usage: ./scripts/pg-backup.sh [output-dir]
OUT_DIR="${1:-./backups}"
mkdir -p "$OUT_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${OUT_DIR}/ownvero-rank-pg-${STAMP}.sql.gz"

if [[ -n "${DATABASE_URL:-}" ]]; then
  pg_dump --no-owner --no-acl "$DATABASE_URL" | gzip -9 > "$OUT_FILE"
else
  docker compose exec -T postgres pg_dump -U ownvero_rank -d signal --no-owner --no-acl | gzip -9 > "$OUT_FILE"
fi

sha256sum "$OUT_FILE" > "${OUT_FILE}.sha256"
echo "Backup written: ${OUT_FILE}"
echo "Checksum file:  ${OUT_FILE}.sha256"
