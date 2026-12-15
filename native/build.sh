#!/usr/bin/env bash
# Build the Lua VM (vendored Lua 5.4 + native/swarm_lua.c) to wasm with
# Emscripten inside podman, and write the committed artifacts:
#   src/vm/generated/lua.mjs   (ES module factory, MODULARIZE + EXPORT_ES6)
#   src/vm/generated/lua.wasm
# Nothing is installed on the host. Usage: native/build.sh
set -euo pipefail

EMSDK_IMAGE="docker.io/emscripten/emsdk:7.0.5"
LUA_DIR="third_party/lua-5.4.9/src"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT_DIR="src/vm/generated"
mkdir -p "$ROOT/$OUT_DIR" "$ROOT/native/build/emcache"

# Lua core + the four libraries we open. Not compiled: lua.c, luac.c,
# liolib.c, loslib.c, loadlib.c, ldblib.c, lcorolib.c, lutf8lib.c, linit.c.
LUA_SRCS=(
  lapi lcode lctype ldebug ldo ldump lfunc lgc llex lmem lobject lopcodes
  lparser lstate lstring ltable ltm lundump lvm lzio
  lauxlib lbaselib lstrlib ltablib lmathlib
)
SRCS=("native/swarm_lua.c")
for s in "${LUA_SRCS[@]}"; do SRCS+=("$LUA_DIR/$s.c"); done

EXPORTS="_swarm_new,_swarm_free,_swarm_load,_swarm_step,_swarm_set_line_pause,\
_swarm_set_step,_swarm_set_breakpoints,_swarm_debug_info,_swarm_heap_end,_swarm_inspect,_swarm_inspect_ptr,_swarm_inspect_len,_swarm_mem,_swarm_result,\
_swarm_res_reserve,_malloc,_free"

CFLAGS=(
  -O3
  -std=gnu99
  -Wall -Wextra -Wno-unused-parameter
  -I"$LUA_DIR"
  -include native/swarm_luaconf.h
  # Lua errors are setjmp/longjmp; make them native wasm exceptions so a
  # longjmp never unwinds through JS and protected calls need no JS invoke_*
  # trampolines.
  -fwasm-exceptions
  -sSUPPORT_LONGJMP=wasm
  # Float determinism: no FMA contraction, no fast-math.
  -ffp-contract=off
)

LDFLAGS=(
  -sSUPPORT_LONGJMP=wasm
  -fwasm-exceptions
  # libm (sin, exp, pow, ...) compiled from musl into the wasm instead of
  # calling JS Math.* (which is not bit-identical across browsers). This is
  # the default; stated explicitly because determinism depends on it.
  -sJS_MATH=0
  -sMODULARIZE=1
  -sEXPORT_ES6=1
  -sEXPORT_NAME=createLuaModule
  -sENVIRONMENT=web,worker,node
  -sFILESYSTEM=0
  -sDYNAMIC_EXECUTION=0
  -sALLOW_MEMORY_GROWTH=1
  -sINITIAL_MEMORY=32MB
  -sMAXIMUM_MEMORY=2GB
  -sSTACK_SIZE=1MB
  -sMALLOC=dlmalloc
  -sEXPORTED_FUNCTIONS="$EXPORTS"
  -sEXPORTED_RUNTIME_METHODS=HEAPU8
  --js-library native/swarm_lib.js
)

podman run --rm \
  --userns=keep-id \
  -v "$ROOT":/src \
  -w /src \
  -e EM_CACHE=/src/native/build/emcache \
  "$EMSDK_IMAGE" \
  emcc "${CFLAGS[@]}" "${SRCS[@]}" "${LDFLAGS[@]}" -o "$OUT_DIR/lua.mjs"

ls -l "$ROOT/$OUT_DIR"
