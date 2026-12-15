#!/usr/bin/env bash
# Download the pinned Lua release from lua.org, verify its sha256 and vendor the
# extracted source into third_party/lua-$LUA_VERSION/ (committed).
#
# The sha256 below was copied from https://www.lua.org/ftp/ (the "checksum
# (sha256)" column) on 2026-12-15.
set -euo pipefail

LUA_VERSION=5.4.9
LUA_SHA256=2335b6c582a52654f94612bf10d2f4672805d05329aa6568b1d8cd9e5c6fb8e6

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/third_party/lua-$LUA_VERSION"
TARBALL="$ROOT/third_party/lua-$LUA_VERSION.tar.gz"   # gitignored

mkdir -p "$ROOT/third_party"
if [[ ! -f "$TARBALL" ]]; then
  curl -fsSL -o "$TARBALL" "https://www.lua.org/ftp/lua-$LUA_VERSION.tar.gz"
fi
echo "$LUA_SHA256  $TARBALL" | sha256sum -c -

rm -rf "$DEST"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
tar -xzf "$TARBALL" -C "$TMP"
mv "$TMP/lua-$LUA_VERSION" "$DEST"
echo "Vendored Lua $LUA_VERSION into $DEST"
