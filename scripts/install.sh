#!/usr/bin/env bash
# One-command Ownvero Rank installation from a release kit.
#
# Run it from the directory that holds the kit:
#   SHA256SUMS  ownvero-rank-v2.1-source.tar.gz  ownvero-rank-v2.1-linux-<arch>.tar.gz  install.sh
#
#   bash install.sh [--dir ownvero-rank-v2.1] [--project ownvero-rank]
#
# It verifies the checksums, loads the images for this machine's CPU, unpacks
# the source, writes a new secrets file (it never overwrites one), starts
# PostgreSQL, API, worker and web with Compose and waits until all four are
# healthy. It sends no data anywhere; Docker may pull postgres:16-alpine if it
# is not already present. Requires Docker Engine with Compose v2, OpenSSL and
# GNU coreutils on Linux (amd64 or arm64).
set -euo pipefail

RELEASE="ownvero-rank-v2.1"
DIR="$RELEASE"
PROJECT="ownvero-rank"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dir) DIR="${2:?--dir needs a value}"; shift 2 ;;
    --project) PROJECT="${2:?--project needs a value}"; shift 2 ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

fail() { echo "install: $*" >&2; exit 1; }
for tool in docker openssl sha256sum tar curl; do
  command -v "$tool" >/dev/null || fail "$tool is required"
done
docker compose version >/dev/null 2>&1 || fail "Docker Compose v2 is required"

case "$(uname -m)" in
  x86_64|amd64) ARCH=amd64 ;;
  aarch64|arm64) ARCH=arm64 ;;
  *) fail "unsupported CPU $(uname -m); Ownvero Rank ships amd64 and arm64 images" ;;
esac
SOURCE="$RELEASE-source.tar.gz"
IMAGES="$RELEASE-linux-$ARCH.tar.gz"

echo "1/5 Verifying checksums"
[[ -f SHA256SUMS ]] || fail "SHA256SUMS is missing; run this from the release kit directory"
for f in "$SOURCE" "$IMAGES"; do
  [[ -f "$f" ]] || fail "$f is missing from the release kit"
  grep -qE "^[0-9a-f]{64}  $f\$" SHA256SUMS || fail "SHA256SUMS has no entry for $f"
done
grep -E "  ($SOURCE|$IMAGES)\$" SHA256SUMS | sha256sum -c - || fail "checksum mismatch: do not install this kit"
echo "    A checksum detects damage. It cannot prove who produced the kit: obtain SHA256SUMS from a trusted source."

echo "2/5 Loading $ARCH images"
gzip -dc "$IMAGES" | docker load
for image in "ownvero-rank-runtime:$ARCH" "ownvero-rank-web:$ARCH"; do
  got="$(docker image inspect -f '{{.Architecture}}' "$image")" || fail "$image was not loaded"
  [[ "$got" == "$ARCH" ]] || fail "$image is $got, expected $ARCH"
done

echo "3/5 Unpacking source into $DIR"
[[ -e "$DIR" ]] && fail "$DIR already exists. Choose --dir, or follow the upgrade guide for an existing installation"
mkdir -p "$DIR"
tar -xzf "$SOURCE" -C "$DIR" --strip-components=1
cd "$DIR"

echo "4/5 Writing secrets to $DIR/.env (owner-only)"
(
  set -C
  umask 077
  {
    printf 'POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 24)"
    printf 'OWNVERO_RANK_MASTER_KEY=%s\n' "$(openssl rand -hex 32)"
    printf 'OWNVERO_RANK_BOOTSTRAP_TOKEN=%s\n' "$(openssl rand -hex 28)"
  } > .env
) || fail ".env already exists in $DIR; refusing to overwrite secrets"

echo "5/5 Starting Ownvero Rank (Compose project: $PROJECT)"
export COMPOSE_PROJECT_NAME="$PROJECT" OWNVERO_RANK_ARCH="$ARCH"
docker compose -f docker-compose.yml -f docs/v2/compose.images.yml up --no-build --wait --wait-timeout 300
curl -fsS http://127.0.0.1:5173/healthz >/dev/null || fail "web health check failed"
curl -fsS http://127.0.0.1:5173/api/health >/dev/null || fail "API health check failed"

cat <<EOF

Ownvero Rank is running at http://127.0.0.1:5173 (loopback only).

Next steps:
  1. Copy $(pwd)/.env to protected recovery storage. Without OWNVERO_RANK_MASTER_KEY
     the encrypted credentials in this database cannot be recovered.
  2. Open the address above, choose "Set up Ownvero Rank" and enter the
     OWNVERO_RANK_BOOTSTRAP_TOKEN value from .env to create the owner account.
  3. Manage the stack from $(pwd) with:
       export COMPOSE_PROJECT_NAME=$PROJECT OWNVERO_RANK_ARCH=$ARCH
       docker compose -f docker-compose.yml -f docs/v2/compose.images.yml ps
  Put a TLS reverse proxy in front before exposing Ownvero Rank beyond this machine.
EOF
