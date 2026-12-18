#!/usr/bin/env bash
# Regenerates the link-preview images, public/og.png and
# public/apple-touch-icon.png (scripts/og-image.mjs), in the smoke tests'
# Playwright container (see scripts/browser-smoke.sh). Needs podman.
#
#   scripts/og-image.sh            # build dist/, write public/og.png + apple-touch-icon.png
#   OG_SCENES=all OG_OUT=/tmp/og scripts/og-image.sh   # every candidate scene to /tmp/og/candidates/
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="${OG_OUT:-$ROOT/public}"
PW_VERSION="1.66.0" # keep in step with test/browser/Containerfile
IMAGE="localhost/swarmgoals-smoke:pw${PW_VERSION}"
NAME="swarmgoals-og-$$"

if ! podman image exists "$IMAGE"; then
  podman build -t "$IMAGE" -f "$ROOT/test/browser/Containerfile" "$ROOT/test/browser"
fi
(cd "$ROOT" && npx vite build --logLevel warn)
mkdir -p "$OUT"

cleanup() { podman rm -f --ignore "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT INT TERM

podman run --rm --name "$NAME" --init --network none --shm-size=1g \
  -v "$ROOT/dist:/app:ro,Z" \
  -v "$ROOT/test/browser:/harness/tests:ro,Z" \
  -v "$ROOT/src/levels/solutions:/harness/solutions:ro,Z" \
  -v "$ROOT/scripts/og-image.mjs:/harness/og-image.mjs:ro,Z" \
  -v "$OUT:/out:Z" \
  -e OG_SCENES="${OG_SCENES:-}" \
  -w /harness \
  "$IMAGE" \
  node /harness/og-image.mjs
