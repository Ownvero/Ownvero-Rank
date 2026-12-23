#!/usr/bin/env bash
set -euo pipefail

# Self-hosted Ownvero Rank PostgreSQL restore script with SHA-256 verification.
# Usage: ./scripts/pg-restore.sh <backup-file.sql.gz>
BACKUP_FILE="${1:-}"
if [[ -z "$BACKUP_FILE" || ! -f "$BACKUP_FILE" ]]; then
  echo "Usage: $0 <path/to/ownvero-rank-pg-TIMESTAMP.sql.gz>" >&2
  exit 1
fi

if [[ -f "${BACKUP_FILE}.sha256" ]]; then
  # Compare the chosen file, even when a sidecar still names its old location.
  expected=$(awk 'NR==1 {print $1}' "${BACKUP_FILE}.sha256")
  if [[ ! "$expected" =~ ^[0-9a-f]{64}$ ]] || [[ "$(sha256sum < "$BACKUP_FILE")" != "$expected  -" ]]; then
    echo "Backup checksum mismatch" >&2
    exit 1
  fi
  echo "Backup checksum verified"
else
  echo "No SHA-256 sidecar. Verify this legacy backup independently." >&2
fi

# A damaged stream must fail before SQL is sent. Stop the whole restore on
# the first failed statement, including statements after a COPY.
gzip -t -- "$BACKUP_FILE"
if [[ -n "${DATABASE_URL:-}" ]]; then
  gzip -dc -- "$BACKUP_FILE" | psql -X --single-transaction -v ON_ERROR_STOP=1 -f - "$DATABASE_URL"
else
  gzip -dc -- "$BACKUP_FILE" | docker compose exec -T postgres psql -X --single-transaction -v ON_ERROR_STOP=1 -f - -U ownvero_rank -d signal
fi

echo "Restore completed from ${BACKUP_FILE}"
