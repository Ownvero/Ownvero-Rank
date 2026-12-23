#!/usr/bin/env bash
# Build an Ownvero Rank release kit from a commit: source archive, amd64 and arm64
# image archives, the installer and SHA256SUMS.
#
#   bash scripts/build-release-kit.sh <output-dir> [commit]   (default: HEAD)
#
# The images are built from a clean export of the commit, not from the working
# tree, and are labelled with that revision. Building arm64 on an x86-64 host
# needs QEMU binfmt (docker run --privileged --rm tonistiigi/binfmt --install arm64);
# on an arm64 host, amd64 needs the same in reverse. Pass a CA bundle for a
# TLS-inspecting proxy with BUILD_CA=/path/to/bundle.pem, and extra docker build
# flags with EXTRA_BUILD_ARGS.
#
# Publish the kit as a *draft* GitHub pre-release until distribution is
# cleared (see RELEASE_DECISION.md and docs/v2/LICENSE-REGISTER.md).
set -euo pipefail

OUT="${1:?Usage: $0 <output-dir> [commit]}"
COMMIT="$(git rev-parse --verify "${2:-HEAD}^{commit}")"
RELEASE="ownvero-rank-v2.1"
VERSION="${VERSION:-2.1.0-rc1}"

[[ -e "$OUT" && -n "$(ls -A "$OUT" 2>/dev/null)" ]] && { echo "$OUT is not empty" >&2; exit 1; }
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
SRC="$(mktemp -d)"
trap 'rm -rf "$SRC"' EXIT

echo "Exporting $COMMIT"
git archive --format=tar.gz --prefix="$RELEASE/" -o "$OUT/$RELEASE-source.tar.gz" "$COMMIT"
tar -xzf "$OUT/$RELEASE-source.tar.gz" -C "$SRC"

secret=()
[[ -n "${BUILD_CA:-}" ]] && secret=(--secret "id=build_ca,src=$BUILD_CA")
# Extra docker build flags, e.g. EXTRA_BUILD_ARGS=--pull=false to use local base images.
read -r -a extra <<< "${EXTRA_BUILD_ARGS:-}"
for arch in amd64 arm64; do
  for target in runtime web; do
    echo "Building ownvero-rank-$target:$arch"
    docker build --platform "linux/$arch" "${secret[@]}" "${extra[@]}" \
      --label "org.opencontainers.image.revision=$COMMIT" \
      --label "org.opencontainers.image.version=$VERSION" \
      --target "$target" -t "ownvero-rank-$target:$arch" "$SRC/$RELEASE"
    got="$(docker image inspect -f '{{.Architecture}}' "ownvero-rank-$target:$arch")"
    [[ "$got" == "$arch" ]] || { echo "ownvero-rank-$target:$arch built as $got" >&2; exit 1; }
  done
  docker save --platform "linux/$arch" "ownvero-rank-runtime:$arch" "ownvero-rank-web:$arch" | gzip -6 > "$OUT/$RELEASE-linux-$arch.tar.gz"
done

cp "$SRC/$RELEASE/scripts/install.sh" "$OUT/install.sh"
(cd "$OUT" && sha256sum install.sh "$RELEASE-source.tar.gz" "$RELEASE-linux-amd64.tar.gz" "$RELEASE-linux-arm64.tar.gz" > SHA256SUMS)
echo "Kit for $COMMIT in $OUT:"
cat "$OUT/SHA256SUMS"
