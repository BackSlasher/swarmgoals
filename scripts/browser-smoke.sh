#!/usr/bin/env bash
# Containerised browser smoke tests (npm run smoke). Needs podman; not part of npm test.
#
#   scripts/browser-smoke.sh [--no-build] [playwright test args...]
#
# Builds dist/ on the host (vite build), then runs Playwright + headless Chromium
# in a throwaway podman container: dist/ is mounted read-only and served inside
# the container on its own loopback (no host ports, --network none). The level
# solutions (src/levels/solutions) are mounted read-only at /harness/solutions. Results go
# to $SMOKE_OUT (default /tmp/swarmgoals-smoke): results.json, screenshots/,
# test-results/ (traces of failed tests). Exits non-zero if any check fails.
# Extra args go to `playwright test`, e.g. `-g "debug report"`.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="${SMOKE_OUT:-/tmp/swarmgoals-smoke}"
PW_VERSION="1.66.0" # keep in step with test/browser/Containerfile
IMAGE="localhost/swarmgoals-smoke:pw${PW_VERSION}"
NAME="swarmgoals-smoke-$$"

build=1
if [[ "${1:-}" == "--no-build" ]]; then build=0; shift; fi

if ! podman image exists "$IMAGE"; then
  echo "==> building $IMAGE"
  podman build -t "$IMAGE" -f "$ROOT/test/browser/Containerfile" "$ROOT/test/browser"
fi

if ((build)); then
  echo "==> vite build"
  (cd "$ROOT" && npx vite build --logLevel warn)
fi
[[ -f "$ROOT/dist/index.html" ]] || { echo "dist/index.html missing; run without --no-build" >&2; exit 2; }

rm -rf "$OUT"
mkdir -p "$OUT/screenshots"

cleanup() { podman rm -f --ignore "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT INT TERM

echo "==> running smoke tests in $NAME (output: $OUT)"
status=0
podman run --rm --name "$NAME" --init --network none --shm-size=1g \
  -v "$ROOT/dist:/app:ro,Z" \
  -v "$ROOT/test/browser:/harness/tests:ro,Z" \
  -v "$ROOT/src/levels/solutions:/harness/solutions:ro,Z" \
  -v "$OUT:/out:Z" \
  -e SMOKE_OUT=/out -e CI=1 \
  -w /harness \
  "$IMAGE" \
  npx playwright test -c tests/playwright.config.mjs "$@" || status=$?

echo "==> results: $OUT/results.json, screenshots: $OUT/screenshots/"
exit "$status"
