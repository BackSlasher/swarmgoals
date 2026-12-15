/*
 * Build-time configuration for the SwarmGoals Lua build. native/build.sh
 * force-includes this header (`-include`) into every Lua source file and into
 * swarm_lua.c, so the vendored Lua sources stay unmodified.
 */
#ifndef SWARM_LUACONF_H
#define SWARM_LUACONF_H

/*
 * Pin the string-hash seed.
 *
 * In Lua 5.4.9, lstate.c does `#if !defined(luai_makeseed)` and otherwise
 * defines a static luai_makeseed(L) that mixes time(NULL), the address of the
 * state and the address of lua_newstate. lua_newstate() stores the result in
 * g->seed, which seeds every string hash and therefore the slot order that
 * pairs()/next() visit for string keys. Defining the macro here makes that
 * order reproducible across runs, browsers and machines.
 * ("SWRM" in ASCII; any constant works.)
 */
#define luai_makeseed(L) ((unsigned int)0x5357524DU)

/*
 * Error handling: plain ISO C setjmp/longjmp (the default Lua branch for a C
 * build without LUA_USE_POSIX), compiled by Emscripten with
 * -fwasm-exceptions -sSUPPORT_LONGJMP=wasm, so a longjmp is a wasm exception
 * that never leaves wasm.
 *
 * We define the macro ourselves (instead of taking ldo.c's default) only to
 * observe each throw: swarm_on_throw() sees LUA_ERRMEM before the jump, which
 * is how the glue learns that a drone hit its memory cap even if the script
 * catches the error with pcall.
 */
#include <setjmp.h>
struct lua_State;
void swarm_on_throw(struct lua_State *L, int status);
#define LUAI_THROW(L, c) (swarm_on_throw((L), (c)->status), longjmp((c)->b, 1))
#define LUAI_TRY(L, c, a) \
  if (setjmp((c)->b) == 0) { a }
#define luai_jmpbuf jmp_buf

#endif
