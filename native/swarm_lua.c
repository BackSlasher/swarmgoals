/*
 * SwarmGoals Lua glue: one sandboxed lua_State per drone, all hosted in one
 * wasm module. Built together with the vendored Lua 5.4 sources by
 * native/build.sh; driven from TypeScript by src/vm/index.ts.
 *
 * Overview
 * --------
 * - Each drone has its own lua_State with a capped, counting lua_Alloc, a
 *   sandboxed global table, and one coroutine (`co`) that runs the script's
 *   top level, init() and step(). Player code never runs on the main thread.
 * - Hooks are set on `co` only. A count hook enforces the per-tick instruction
 *   budget; a line hook implements the debugger's line pause. Both yield from
 *   the hook (allowed for count/line events, lua_yield(L, 0) as the hook's last
 *   action; Lua 5.4 manual, lua_Hook and lua_yieldk).
 * - Host API functions are C functions that call a single JS import,
 *   swarm_host_call(). JS never calls back into Lua and never sees a longjmp:
 *   it returns a status code and this file raises the Lua error itself.
 * - Values cross the boundary as a small tagged binary encoding (see
 *   "Value encoding" below), written into fixed-size buffers that are
 *   allocated once at start-up.
 *
 * Instruction accounting (uses Lua internals: lstate.h / ldo.h)
 * ------------------------------------------------------------
 * The count hook is armed with count = the whole remaining budget, so it fires
 * exactly once, when the budget is used up: the budget is exact to one VM
 * instruction (granularity 1), and the per-instruction cost is the same as for
 * any count interval because a count hook makes luaV_execute call
 * luaG_traceexec before every instruction anyway. Instructions executed inside
 * C functions (string.rep, table.sort's own loop, pattern matching, ...) are
 * not counted; a call to one counts as one instruction.
 *
 * Reading "how many instructions did this tick use" needs L->hookcount (the
 * remaining count), which the public API does not expose, and resuming a
 * hook-yielded coroutine needs two small corrections of internal state (see
 * resume_after_hook_yield()). This file reads/writes those fields; the Lua
 * sources themselves are not patched.
 *
 * Future callback API (listen(key, fn), neighbors_filter(fn), ...)
 * ----------------------------------------------------------------
 * If a C host function calls a Lua callback with lua_call/lua_pcall, any yield
 * inside the callback (our budget or line-pause hook) fails with "attempt to
 * yield across a C-call boundary". The hooks below already check
 * lua_isyieldable() and degrade gracefully (no pause; budget overrun allowance,
 * then abort), but to keep pauses and budget-yields working inside callbacks:
 *   1. preferred: write callback-taking helpers in a Lua prelude (plain Lua
 *      loops calling fn), loaded before the player's chunk with its own chunk
 *      name, so the whole call chain is Lua and yieldable; or
 *   2. in C, call the callback with lua_callk/lua_pcallk and a continuation
 *      function that finishes the work after a resume (Lua manual §4.5).
 * Option 1 is simpler and is what docs/design.md proposes.
 */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <emscripten/emscripten.h>

#include "lua.h"
#include "lauxlib.h"
#include "lualib.h"

/* internals: hookcount/basehookcount, CallInfo flags, luaD_throw */
#include "lstate.h"
#include "ldo.h"

/* ------------------------------------------------------------------------ */
/* Limits                                                                    */
/* ------------------------------------------------------------------------ */

#define MAX_BUDGET 1000000000         /* keeps 2x budget below INT32_MAX */
#define OVERRUN_INTERVAL 1000         /* count-hook interval past the budget */
#define CHUNKNAME_MAX 64

/* Lua -> host values (broadcast etc.) */
#define OUT_MAX_DEPTH 16
#define OUT_MAX_NODES 4096
#define OUT_MAX_BYTES (64 * 1024)
#define LOG_MAX_BYTES (16 * 1024)
#define LABEL_MAX_BYTES 256

/* host -> Lua values (neighbours' data): trusted engine, but keep C recursion bounded */
#define IN_MAX_DEPTH 32

/* fixed buffers, allocated once so the C side never mallocs during a run */
#define ARG_BUF_SIZE (OUT_MAX_BYTES + LOG_MAX_BYTES + 1024)
#define RES_BUF_SIZE (1024 * 1024)
#define INSPECT_BUF_SIZE (256 * 1024)
#define MSG_BUF_SIZE (8 * 1024)
#define TB_BUF_SIZE (8 * 1024)

/* ------------------------------------------------------------------------ */
/* Result codes shared with src/vm/index.ts                                  */
/* ------------------------------------------------------------------------ */

enum {
  R_OK = 0,
  R_SUSPENDED = 1,
  R_BUDGET = 2,
  R_PAUSED = 3,
  R_ERROR = 4,
  R_MEMORY = 5,
  R_DEAD = 6
};

/* host_call return codes */
enum { HOST_OK = 0, HOST_ERROR = 1, HOST_INTERNAL = 2 };

/* host ops */
enum {
  OP_ID = 0, OP_POS, OP_MOVE, OP_STOP, OP_NEIGHBORS,
  OP_BROADCAST, OP_LIGHT, OP_STATUS, OP_LOG
};

/* value tags */
enum {
  T_NIL = 0, T_FALSE = 1, T_TRUE = 2, T_INT = 3, T_FLOAT = 4,
  T_STRING = 5, T_ARRAY = 6, T_OBJECT = 7
};

/* Implemented in native/swarm_lib.js. Writes its result (or error message)
 * through swarm_res_reserve(). Must never call back into Lua. */
extern int swarm_host_call(int handle, int op, const uint8_t *args, int len, int line);

/* ------------------------------------------------------------------------ */
/* Drone                                                                     */
/* ------------------------------------------------------------------------ */

enum { KILL_NONE = 0, KILL_BUDGET, KILL_MEMORY, KILL_ENGINE };
enum { Y_NONE = 0, Y_BUDGET, Y_LINE };

/* Debugger step modes (swarm_set_step). The line hook is installed while a
 * step mode is active or any breakpoint is set; otherwise only the count hook
 * runs. A breakpoint line pauses regardless of the step mode. */
enum { STEP_NONE = 0, STEP_INTO = 1, STEP_OVER = 2, STEP_OUT = 3 };
enum { PAUSE_STEP = 1, PAUSE_BREAKPOINT = 2 };
/* Breakpoints are a fixed bitmap inside the Drone struct: setting them must
 * never malloc, because changing the host heap layout would move Lua objects
 * and could change pairs() order over table keys (address-hashed), making a
 * debug session diverge from a plain run. Lines >= BP_MAX_LINE cannot hold a
 * breakpoint. */
#define BP_MAX_LINE 8192

typedef struct Drone {
  lua_State *L;   /* main thread: only glue code runs here */
  lua_State *co;  /* the coroutine that runs player code */
  int handle;     /* JS-side id, passed back to swarm_host_call */

  size_t used, cap;

  int budget;     /* instructions per tick */
  int yield_mode; /* 0 = abort, 1 = yield */
  int step_mode;  /* STEP_*: debugger single-stepping */
  int step_depth; /* STEP_OVER: pause at depth <= this; STEP_OUT: depth < this */
  uint8_t bp[BP_MAX_LINE / 8]; /* breakpoint bitmap, bit per line */
  int bp_count;   /* number of breakpoints set; 0 = none */
  int dead;       /* memory cap was hit; never runs again */
  int loaded;
  int in_load;    /* running top level / init(): abort semantics, no pauses */

  int kill;       /* KILL_*: set => hook re-raises on every instruction */
  int yield_reason, yield_line;
  int suspended;  /* Y_*: why `co` is currently suspended */
  int pending_pause_line;
  int pending_pause_depth, pending_pause_reason;
  int yield_depth, yield_pause_reason;

  /* instruction accounting for the current tick */
  long long acc;  /* instructions accounted at the last (re)arm of the count */
  int set;        /* hookcount value at that (re)arm */
  int exhausted;
  long long final_used;
  int budget_line;

  char chunkname[CHUNKNAME_MAX + 2];
  char engine_msg[256];
  int engine_line;
} Drone;

static Drone *drone_of(lua_State *L) {
  void *ud;
  lua_getallocf(L, &ud);
  return (Drone *)ud;
}

/* ------------------------------------------------------------------------ */
/* Shared buffers and the result record read by JS                           */
/* ------------------------------------------------------------------------ */

typedef struct {
  int32_t status;
  int32_t instructions;
  int32_t line;      /* -1 = none */
  int32_t msg_ptr, msg_len;
  int32_t tb_ptr, tb_len;
  int32_t engine;    /* 1 = error came from a non-HostError JS exception */
  int32_t depth;     /* R_PAUSED: call depth of the paused frame (1 = step()) */
  int32_t reason;    /* R_PAUSED: PAUSE_STEP or PAUSE_BREAKPOINT */
} Result;

static Result g_result;
static uint8_t *g_arg;     /* Lua -> host encoded arguments */
static uint8_t *g_res;     /* host -> Lua result, filled by JS */
static size_t g_res_len;
static uint8_t *g_inspect; /* inspectGlobals output */
static size_t g_inspect_len;
static char *g_msg, *g_tb;

static int buffers_ready(void) {
  if (g_arg) return 1;
  g_arg = malloc(ARG_BUF_SIZE);
  g_res = malloc(RES_BUF_SIZE);
  g_inspect = malloc(INSPECT_BUF_SIZE);
  g_msg = malloc(MSG_BUF_SIZE);
  g_tb = malloc(TB_BUF_SIZE);
  return g_arg && g_res && g_inspect && g_msg && g_tb;
}

EMSCRIPTEN_KEEPALIVE Result *swarm_result(void) { return &g_result; }

/* Called by JS inside swarm_host_call to get space for its reply. */
EMSCRIPTEN_KEEPALIVE uint8_t *swarm_res_reserve(int n) {
  if (n < 0 || (size_t)n > RES_BUF_SIZE) return NULL;
  g_res_len = (size_t)n;
  return g_res;
}

EMSCRIPTEN_KEEPALIVE uint8_t *swarm_inspect_ptr(void) { return g_inspect; }
EMSCRIPTEN_KEEPALIVE int swarm_inspect_len(void) { return (int)g_inspect_len; }

static void result_reset(void) {
  memset(&g_result, 0, sizeof g_result);
  g_result.line = -1;
}

static void set_msg(const char *s, size_t n) {
  if (n > MSG_BUF_SIZE) n = MSG_BUF_SIZE;
  memcpy(g_msg, s, n);
  g_result.msg_ptr = (int32_t)(uintptr_t)g_msg;
  g_result.msg_len = (int32_t)n;
}

static void set_tb(const char *s, size_t n) {
  if (n > TB_BUF_SIZE) n = TB_BUF_SIZE;
  memcpy(g_tb, s, n);
  g_result.tb_ptr = (int32_t)(uintptr_t)g_tb;
  g_result.tb_len = (int32_t)n;
}

/* ------------------------------------------------------------------------ */
/* Allocator                                                                 */
/* ------------------------------------------------------------------------ */

/*
 * Counting allocator with a hard cap. Refuses only growth past the cap (never
 * a shrink or free, which Lua assumes cannot fail). On refusal Lua runs an
 * emergency full GC and retries once (lmem.c tryagain()); if that fails too it
 * raises LUA_ERRMEM, which swarm_on_throw() turns into the drone's death.
 */
static void *swarm_alloc(void *ud, void *ptr, size_t osize, size_t nsize) {
  Drone *d = (Drone *)ud;
  size_t old = ptr ? osize : 0;
  if (nsize == 0) {
    free(ptr);
    d->used -= old;
    return NULL;
  }
  if (nsize > old && d->used - old + nsize > d->cap) return NULL;
  void *p = realloc(ptr, nsize);
  if (p == NULL) return NULL;
  d->used = d->used - old + nsize;
  return p;
}

/* ------------------------------------------------------------------------ */
/* Hooks                                                                     */
/* ------------------------------------------------------------------------ */

static void swarm_hook(lua_State *L, lua_Debug *ar);

/* Make the hook fire before every instruction of `co`, so a pending kill is
 * re-raised even if the script catches it with pcall. Safe to call from
 * anywhere (lua_sethook is documented as signal-safe in spirit: it only sets
 * fields and traps). */
static long long used_now(Drone *d);

static void arm_kill(Drone *d, int kind) {
  if (d->kill == KILL_NONE && d->co) d->final_used = used_now(d);
  if (d->kill == KILL_NONE || kind == KILL_MEMORY) d->kill = kind;
  if (d->co) lua_sethook(d->co, swarm_hook, LUA_MASKCOUNT, 1);
}

/* Called from LUAI_THROW (see swarm_luaconf.h) for every throw. */
void swarm_on_throw(lua_State *L, int status) {
  if (status == LUA_ERRMEM) {
    Drone *d = drone_of(L);
    arm_kill(d, KILL_MEMORY);
  }
}

static l_noret raise_kill(lua_State *L, Drone *d) {
  switch (d->kill) {
    case KILL_MEMORY:
      luaD_throw(L, LUA_ERRMEM); /* uses the preallocated message */
      break;
    case KILL_ENGINE:
      lua_pushstring(L, d->engine_msg);
      break;
    default:
      luaL_where(L, 0); /* inside a hook, level 0 is the Lua function */
      lua_pushliteral(L, "instruction budget exceeded");
      lua_concat(L, 2);
      break;
  }
  lua_error(L);
  __builtin_unreachable();
}

static long long used_now(Drone *d) {
  return d->acc + d->set - d->co->hookcount;
}

static int current_line(lua_State *L, lua_Debug *ar) {
  if (lua_getinfo(L, "l", ar) && ar->currentline > 0) return ar->currentline;
  return -1;
}

static void on_count(lua_State *L, Drone *d, lua_Debug *ar) {
  /* luaG_traceexec already reset hookcount to basehookcount: the previous
   * arming (d->set instructions) has been fully consumed. */
  d->acc += d->set;
  d->set = L->basehookcount;
  if (!d->exhausted) {
    d->exhausted = 1;
    d->budget_line = current_line(L, ar);
  }
  if (!d->yield_mode || d->in_load) {
    arm_kill(d, KILL_BUDGET);
    d->final_used = d->acc - 1;
    raise_kill(L, d);
  }
  if (lua_isyieldable(L)) {
    d->final_used = d->acc - 1;
    d->yield_reason = Y_BUDGET;
    d->yield_line = current_line(L, ar);
    lua_yield(L, 0); /* must be the hook's last action */
    return;
  }
  /* Out of budget inside a non-yieldable C call (e.g. a table.sort
   * comparator or __tostring called from C). Allow an overrun of up to one
   * more budget, checking every OVERRUN_INTERVAL instructions for a point
   * where we can yield; past that, abort the tick. */
  if (d->acc - d->budget >= d->budget) {
    arm_kill(d, KILL_BUDGET);
    d->final_used = d->acc - 1;
    raise_kill(L, d);
  }
  if (L->basehookcount != OVERRUN_INTERVAL) {
    lua_sethook(L, swarm_hook, L->hookmask, OVERRUN_INTERVAL);
    d->set = OVERRUN_INTERVAL;
  }
}

/* Number of active call frames on a thread (1 = the function the coroutine
 * was resumed with, i.e. step()). Counts C frames too (pcall, ...), which is
 * fine because depths are only compared with each other. Uses internals. */
static int call_depth(lua_State *L) {
  int n = 0;
  CallInfo *ci;
  for (ci = L->ci; ci != NULL && ci != &L->base_ci; ci = ci->previous) n++;
  return n;
}

static int bp_has(Drone *d, int line) {
  return d->bp_count > 0 && line > 0 && line < BP_MAX_LINE && (d->bp[line >> 3] & (1u << (line & 7)));
}

/* Should a line event at `line` pause? Returns PAUSE_* or 0; sets *depth. */
static int pause_reason(lua_State *L, Drone *d, int line, int *depth) {
  int reason = 0;
  *depth = -1;
  if (bp_has(d, line)) reason = PAUSE_BREAKPOINT;
  if (d->step_mode == STEP_INTO) {
    if (!reason) reason = PAUSE_STEP;
  } else if (d->step_mode == STEP_OVER || d->step_mode == STEP_OUT) {
    *depth = call_depth(L);
    if (!reason && (d->step_mode == STEP_OVER ? *depth <= d->step_depth : *depth < d->step_depth))
      reason = PAUSE_STEP;
  }
  if (reason && *depth < 0) *depth = call_depth(L);
  return reason;
}

static void on_line(lua_State *L, Drone *d, lua_Debug *ar) {
  int reason, depth;
  if (d->in_load) return;
  /* Only the player's chunk (the most recently loaded one, d->chunkname) has
   * pause locations. Lines of other chunks, such as the level's "plan"
   * prelude, are stepped through transparently and never match a breakpoint
   * (their line numbers belong to another file). lua_getinfo("S") only reads. */
  if (!lua_getinfo(L, "S", ar) || strcmp(ar->source, d->chunkname) != 0) return;
  reason = pause_reason(L, d, ar->currentline, &depth);
  if (!reason) return;
  if (d->yield_reason == Y_BUDGET) {
    /* The count hook already yielded at this instruction; Lua will not call
     * the line hook for it again on resume, so remember the pause. */
    d->pending_pause_line = ar->currentline;
    d->pending_pause_depth = depth;
    d->pending_pause_reason = reason;
    return;
  }
  if (!lua_isyieldable(L)) return; /* no pauses inside C-called callbacks */
  d->yield_reason = Y_LINE;
  d->yield_line = ar->currentline;
  d->yield_depth = depth;
  d->yield_pause_reason = reason;
  lua_yield(L, 0);
}

static void swarm_hook(lua_State *L, lua_Debug *ar) {
  Drone *d = drone_of(L);
  if (d->kill != KILL_NONE) raise_kill(L, d);
  if (ar->event == LUA_HOOKCOUNT)
    on_count(L, d, ar);
  else if (ar->event == LUA_HOOKLINE)
    on_line(L, d, ar);
}

static int debugging(Drone *d) {
  return d->step_mode != STEP_NONE || d->bp_count > 0;
}

static int hook_mask(Drone *d) {
  return LUA_MASKCOUNT | ((debugging(d) && !d->in_load) ? LUA_MASKLINE : 0);
}

/* Start a new tick's budget for a fresh call. */
static void arm_fresh_budget(Drone *d) {
  /* The count hook runs in luaG_traceexec *before* the instruction that
   * brings the count to zero; arming with budget + 1 lets exactly `budget`
   * instructions execute. */
  d->acc = 0;
  d->set = d->budget + 1;
  d->exhausted = 0;
  d->final_used = 0;
  d->budget_line = -1;
  lua_sethook(d->co, swarm_hook, hook_mask(d), d->budget + 1);
}

/*
 * Prepare `co`, suspended inside a count/line hook, for lua_resume.
 *
 * On resume Lua re-runs luaG_traceexec for the instruction X that triggered
 * the yield (it was not executed). That decrements hookcount a second time for
 * X, and, because ci has CIST_HOOKYIELD, skips the hooks for X -- but only if
 * the count reaches zero or a line hook is set; otherwise the flag stays and
 * later swallows the next real count-hook call (a whole extra budget).
 * So: after a line pause (X already counted) add 1 to hookcount for X's
 * second decrement, and clear the flag ourselves when no line hook is set.
 * (With a line hook set, Lua clears it.)
 */
static void resume_after_hook_yield(Drone *d) {
  lua_State *co = d->co;
  int mask = hook_mask(d);
  if (d->suspended == Y_BUDGET) {
    /* new tick: fresh budget. X was not counted in the old tick (final_used
     * = acc - 1), so its repeated decrement is its first count here: no
     * correction needed. */
    arm_fresh_budget(d);
  } else {
    /* line pause: same tick, keep the remaining count */
    int remaining = co->hookcount;
    int base = co->basehookcount;
    lua_sethook(co, swarm_hook, mask, base);
    co->hookcount = remaining + 1;
  }
  if (!(mask & LUA_MASKLINE)) co->ci->callstatus &= ~CIST_HOOKYIELD;
}

/* ------------------------------------------------------------------------ */
/* Value encoding                                                            */
/* ------------------------------------------------------------------------ */
/*
 * value  := u8 tag, then
 *   T_NIL | T_FALSE | T_TRUE : nothing
 *   T_INT | T_FLOAT          : f64 (little endian; integers beyond 2^53 lose
 *                              precision, JS numbers cannot hold them anyway)
 *   T_STRING                 : u32 byte length, bytes (Lua strings are bytes;
 *                              JS decodes as UTF-8)
 *   T_ARRAY                  : u32 n, n values          (Lua sequence 1..n)
 *   T_OBJECT                 : u32 n, n x (string key, value)
 * A message (args or results) is u8 count followed by that many values.
 */

typedef struct {
  uint8_t *p;
  size_t len, cap;
  int nodes;
  int lenient; /* inspect: replace unsupported values instead of raising */
  int overflow;
} Enc;

static int enc_put(Enc *e, const void *src, size_t n) {
  if (e->len + n > e->cap) { e->overflow = 1; return 0; }
  memcpy(e->p + e->len, src, n);
  e->len += n;
  return 1;
}
static void enc_u8(Enc *e, uint8_t v) { enc_put(e, &v, 1); }
static void enc_u32(Enc *e, uint32_t v) { enc_put(e, &v, 4); } /* wasm is LE */
static void enc_f64(Enc *e, double v) { enc_put(e, &v, 8); }
static void enc_str(Enc *e, const char *s, size_t n) {
  enc_u8(e, T_STRING);
  enc_u32(e, (uint32_t)n);
  enc_put(e, s, n);
}

static void enc_fail(lua_State *L, Enc *e, const char *what) {
  (void)e;
  luaL_error(L, "%s", what);
}

/* Format a non-string table key as a JS object key, without touching the
 * Lua heap. Returns 0 if the key type is not supported. */
static int key_text(lua_State *L, int idx, char *buf, size_t bufsz,
                    const char **out, size_t *outlen) {
  switch (lua_type(L, idx)) {
    case LUA_TSTRING:
      *out = lua_tolstring(L, idx, outlen);
      return 1;
    case LUA_TNUMBER:
      if (lua_isinteger(L, idx))
        snprintf(buf, bufsz, LUA_INTEGER_FMT, (LUAI_UACINT)lua_tointeger(L, idx));
      else
        snprintf(buf, bufsz, LUA_NUMBER_FMT, (LUAI_UACNUMBER)lua_tonumber(L, idx));
      *out = buf;
      *outlen = strlen(buf);
      return 1;
    case LUA_TBOOLEAN:
      *out = lua_toboolean(L, idx) ? "true" : "false";
      *outlen = strlen(*out);
      return 1;
    default:
      return 0;
  }
}

/* Is the table at idx a non-empty sequence 1..n with no other keys? */
static lua_Integer seq_len(lua_State *L, int idx) {
  lua_Integer n = (lua_Integer)lua_rawlen(L, idx), count = 0, i;
  if (n == 0) return 0;
  lua_pushnil(L);
  while (lua_next(L, idx) != 0) {
    lua_pop(L, 1);
    if (++count > n) { lua_pop(L, 1); return 0; }
  }
  if (count != n) return 0;
  for (i = 1; i <= n; i++) {
    int t = lua_rawgeti(L, idx, i);
    lua_pop(L, 1);
    if (t == LUA_TNIL) return 0;
  }
  return n;
}

/*
 * plan() data reaches scripts as read-only proxies: an empty table whose
 * metatable's __index is the real table (see src/engine/plan.ts). Encoders
 * follow such proxies, so broadcast() and the inspector see the data rather
 * than an empty table. Raw and non-allocating: lua_getmetatable ignores
 * __metatable, and "__index" is a pre-interned metamethod name, so pushing it
 * only finds the existing string. Pushes the table to encode (the proxied one,
 * or a copy of idx); the caller pops it.
 */
static void push_unproxied(lua_State *L, int idx) {
  idx = lua_absindex(L, idx);
  lua_pushnil(L);
  if (lua_next(L, idx) != 0) {
    lua_pop(L, 2);
    lua_pushvalue(L, idx);
    return;
  }
  if (lua_getmetatable(L, idx)) {
    lua_pushliteral(L, "__index");
    lua_rawget(L, -2);
    if (lua_type(L, -1) == LUA_TTABLE) {
      lua_remove(L, -2);
      return;
    }
    lua_pop(L, 2);
  }
  lua_pushvalue(L, idx);
}

static void enc_value(lua_State *L, Enc *e, int idx, int depth);

static void enc_table(lua_State *L, Enc *e, int idx, int depth) {
  lua_Integer n, i;
  if (depth >= OUT_MAX_DEPTH) {
    if (e->lenient) { enc_str(e, "{...}", 5); return; }
    enc_fail(L, e, "value is nested too deeply (or contains a cycle)");
  }
  if (!lua_checkstack(L, 8)) enc_fail(L, e, "value is nested too deeply");
  push_unproxied(L, idx);
  idx = lua_gettop(L);
  n = seq_len(L, idx);
  if (n > 0) {
    enc_u8(e, T_ARRAY);
    enc_u32(e, (uint32_t)n);
    for (i = 1; i <= n && !e->overflow; i++) {
      lua_rawgeti(L, idx, i);
      enc_value(L, e, lua_gettop(L), depth + 1);
      lua_pop(L, 1);
    }
  } else {
    size_t count_pos;
    uint32_t count = 0;
    enc_u8(e, T_OBJECT);
    count_pos = e->len;
    enc_u32(e, 0);
    lua_pushnil(L);
    while (lua_next(L, idx) != 0) {
      char kb[64];
      const char *k;
      size_t kl;
      if (!key_text(L, -2, kb, sizeof kb, &k, &kl)) {
        if (!e->lenient) {
          lua_pop(L, 2);
          enc_fail(L, e, "table keys must be strings, numbers or booleans");
        }
        lua_pop(L, 1);
        continue;
      }
      enc_str(e, k, kl);
      enc_value(L, e, lua_gettop(L), depth + 1);
      lua_pop(L, 1);
      count++;
      if (e->overflow) { lua_pop(L, 1); break; }
    }
    if (!e->overflow) memcpy(e->p + count_pos, &count, 4);
  }
  lua_pop(L, 1); /* the table pushed by push_unproxied */
}

static void enc_value(lua_State *L, Enc *e, int idx, int depth) {
  if (++e->nodes > OUT_MAX_NODES && !e->lenient)
    enc_fail(L, e, "value has too many elements");
  switch (lua_type(L, idx)) {
    case LUA_TNIL: enc_u8(e, T_NIL); break;
    case LUA_TBOOLEAN: enc_u8(e, lua_toboolean(L, idx) ? T_TRUE : T_FALSE); break;
    case LUA_TNUMBER:
      if (lua_isinteger(L, idx)) {
        enc_u8(e, T_INT);
        enc_f64(e, (double)lua_tointeger(L, idx));
      } else {
        enc_u8(e, T_FLOAT);
        enc_f64(e, (double)lua_tonumber(L, idx));
      }
      break;
    case LUA_TSTRING: {
      size_t n;
      const char *s = lua_tolstring(L, idx, &n);
      enc_str(e, s, n);
      break;
    }
    case LUA_TTABLE:
      enc_table(L, e, idx, depth);
      break;
    default:
      if (e->lenient) {
        const char *tn = luaL_typename(L, idx);
        enc_u8(e, T_STRING);
        enc_u32(e, (uint32_t)strlen(tn) + 2);
        enc_put(e, "<", 1);
        enc_put(e, tn, strlen(tn));
        enc_put(e, ">", 1);
      } else {
        luaL_error(L, "cannot send a %s value", luaL_typename(L, idx));
      }
  }
  if (e->overflow && !e->lenient) enc_fail(L, e, "value is too large");
}

static Enc enc_args(int count) {
  Enc e;
  memset(&e, 0, sizeof e);
  e.p = g_arg;
  e.cap = ARG_BUF_SIZE;
  enc_u8(&e, (uint8_t)count);
  return e;
}

/* ---- decoding host replies onto the Lua stack ---- */

typedef struct {
  const uint8_t *p, *end;
} Dec;

static int dec_fail(lua_State *L) {
  return luaL_error(L, "internal engine error: malformed host reply");
}

static uint8_t dec_u8(lua_State *L, Dec *r) {
  if (r->p + 1 > r->end) dec_fail(L);
  return *r->p++;
}
static uint32_t dec_u32(lua_State *L, Dec *r) {
  uint32_t v;
  if (r->p + 4 > r->end) dec_fail(L);
  memcpy(&v, r->p, 4);
  r->p += 4;
  return v;
}
static double dec_f64(lua_State *L, Dec *r) {
  double v;
  if (r->p + 8 > r->end) dec_fail(L);
  memcpy(&v, r->p, 8);
  r->p += 8;
  return v;
}

static void dec_push(lua_State *L, Dec *r, int depth) {
  uint8_t tag = dec_u8(L, r);
  uint32_t n, i;
  if (depth > IN_MAX_DEPTH) luaL_error(L, "internal engine error: host value nested too deeply");
  luaL_checkstack(L, 3, "host value nested too deeply");
  switch (tag) {
    case T_NIL: lua_pushnil(L); break;
    case T_FALSE: lua_pushboolean(L, 0); break;
    case T_TRUE: lua_pushboolean(L, 1); break;
    case T_INT: lua_pushinteger(L, (lua_Integer)dec_f64(L, r)); break;
    case T_FLOAT: lua_pushnumber(L, (lua_Number)dec_f64(L, r)); break;
    case T_STRING:
      n = dec_u32(L, r);
      if ((size_t)(r->end - r->p) < n) dec_fail(L);
      lua_pushlstring(L, (const char *)r->p, n);
      r->p += n;
      break;
    case T_ARRAY:
      n = dec_u32(L, r);
      lua_createtable(L, (int)(n < 1u << 20 ? n : 0), 0);
      for (i = 1; i <= n; i++) {
        dec_push(L, r, depth + 1);
        lua_rawseti(L, -2, (lua_Integer)i);
      }
      break;
    case T_OBJECT:
      n = dec_u32(L, r);
      lua_createtable(L, 0, (int)(n < 1u << 20 ? n : 0));
      for (i = 0; i < n; i++) {
        dec_push(L, r, depth + 1); /* key (a string) */
        dec_push(L, r, depth + 1); /* value */
        if (lua_isnil(L, -2)) { lua_pop(L, 2); continue; }
        lua_rawset(L, -3);
      }
      break;
    default:
      dec_fail(L);
  }
}

/* ------------------------------------------------------------------------ */
/* Host API                                                                  */
/* ------------------------------------------------------------------------ */

static const char *const op_names[] = {
  "id", "pos", "move", "stop", "neighbors", "broadcast", "light", "status", "log"
};

/* Call the host and push its results. Raises a Lua error at the caller's
 * line for HostError; marks the drone for an uncatchable engine error for any
 * other JS exception. JS frames are never unwound by longjmp: by the time we
 * raise, swarm_host_call has returned. */
/* The player's source line that made this host call: the innermost Lua frame
 * of the player's chunk (skipping C frames such as pcall), or -1. Used by the
 * inspector's "last tick ended at line N". lua_getstack/lua_getinfo("Sl")
 * only read the stack and the function prototypes (no allocation, no Lua
 * instructions), so this cannot perturb the simulation. Cost: a few
 * frame walks plus a line-info lookup, well under a microsecond. */
#define CALL_SITE_MAX_LEVELS 8
static int call_site_line(lua_State *L, Drone *d) {
  lua_Debug ar;
  int level;
  for (level = 1; level <= CALL_SITE_MAX_LEVELS && lua_getstack(L, level, &ar); level++) {
    if (!lua_getinfo(L, "Sl", &ar) || ar.currentline <= 0) continue;
    if (strcmp(ar.source, d->chunkname) == 0) return ar.currentline;
  }
  return -1;
}

static int call_host(lua_State *L, int op, Enc *args) {
  Drone *d = drone_of(L);
  int rc, count, i;
  Dec r;
  if (args->overflow) return luaL_error(L, "%s: argument too large", op_names[op]);
  g_res_len = 0;
  rc = swarm_host_call(d->handle, op, args->p, (int)args->len, call_site_line(L, d));
  if (rc == HOST_ERROR) {
    luaL_where(L, 1);
    lua_pushlstring(L, (const char *)g_res, g_res_len);
    lua_concat(L, 2);
    return lua_error(L);
  }
  if (rc != HOST_OK) {
    int n = (int)(g_res_len < sizeof d->engine_msg - 64 ? g_res_len : sizeof d->engine_msg - 64);
    lua_Debug ar;
    int line = -1, level;
    if (lua_getstack(L, 1, &ar) && lua_getinfo(L, "l", &ar)) line = ar.currentline;
    /* the line reported in the error info: first Lua frame on the stack */
    d->engine_line = -1;
    for (level = 1; lua_getstack(L, level, &ar); level++)
      if (lua_getinfo(L, "l", &ar) && ar.currentline > 0) {
        d->engine_line = ar.currentline;
        break;
      }
    if (line > 0)
      snprintf(d->engine_msg, sizeof d->engine_msg, "%s:%d: internal engine error in %s(): %.*s",
               d->chunkname + 1, line, op_names[op], n, (const char *)g_res);
    else
      snprintf(d->engine_msg, sizeof d->engine_msg, "internal engine error in %s(): %.*s",
               op_names[op], n, (const char *)g_res);
    arm_kill(d, KILL_ENGINE);
    lua_pushstring(L, d->engine_msg);
    return lua_error(L);
  }
  r.p = g_res;
  r.end = g_res + g_res_len;
  if (g_res_len == 0) return 0;
  count = dec_u8(L, &r);
  for (i = 0; i < count; i++) dec_push(L, &r, 0);
  return count;
}

static int l_id(lua_State *L) {
  Enc a = enc_args(0);
  return call_host(L, OP_ID, &a);
}

static int l_pos(lua_State *L) {
  Enc a = enc_args(0);
  return call_host(L, OP_POS, &a);
}

static void enc_int_arg(lua_State *L, Enc *a, int i) {
  lua_Integer v = luaL_checkinteger(L, i);
  enc_u8(a, T_INT);
  enc_f64(a, (double)v);
}

static void enc_num_arg(lua_State *L, Enc *a, int i) {
  lua_Number v = luaL_checknumber(L, i);
  enc_u8(a, T_FLOAT);
  enc_f64(a, (double)v);
}

static int l_move(lua_State *L) {
  Enc a = enc_args(2);
  enc_int_arg(L, &a, 1);
  enc_int_arg(L, &a, 2);
  return call_host(L, OP_MOVE, &a);
}

static int l_stop(lua_State *L) {
  Enc a = enc_args(0);
  return call_host(L, OP_STOP, &a);
}

static int l_neighbors(lua_State *L) {
  Enc a = enc_args(0);
  return call_host(L, OP_NEIGHBORS, &a);
}

static int l_broadcast(lua_State *L) {
  size_t kl;
  const char *k = luaL_checklstring(L, 1, &kl);
  Enc a = enc_args(2);
  lua_settop(L, 2);
  if (kl > LABEL_MAX_BYTES) return luaL_error(L, "broadcast key is too long");
  enc_str(&a, k, kl);
  enc_value(L, &a, 2, 0);
  if (a.len > OUT_MAX_BYTES) return luaL_error(L, "broadcast value is too large");
  return call_host(L, OP_BROADCAST, &a);
}

static int l_light(lua_State *L) {
  Enc a = enc_args(3);
  enc_num_arg(L, &a, 1);
  enc_num_arg(L, &a, 2);
  enc_num_arg(L, &a, 3);
  return call_host(L, OP_LIGHT, &a);
}

static int l_status(lua_State *L) {
  size_t n = 0;
  const char *s = lua_isnoneornil(L, 1) ? "" : luaL_checklstring(L, 1, &n);
  Enc a = enc_args(1);
  enc_str(&a, s, n > LABEL_MAX_BYTES ? LABEL_MAX_BYTES : n);
  return call_host(L, OP_STATUS, &a);
}

/* log(...) / print(...): tostring each argument, join with tabs. */
static int l_log(lua_State *L) {
  int n = lua_gettop(L), i;
  size_t len;
  const char *s;
  luaL_Buffer b;
  Enc a;
  luaL_buffinit(L, &b);
  for (i = 1; i <= n; i++) {
    if (i > 1) luaL_addchar(&b, '\t');
    luaL_tolstring(L, i, NULL);
    luaL_addvalue(&b);
  }
  luaL_pushresult(&b);
  s = lua_tolstring(L, -1, &len);
  a = enc_args(1);
  enc_str(&a, s, len > LOG_MAX_BYTES ? LOG_MAX_BYTES : len);
  return call_host(L, OP_LOG, &a);
}

static int l_randomseed_disabled(lua_State *L) {
  return luaL_error(L, "math.randomseed is disabled: each drone's generator is seeded by the game");
}

/* setmetatable without __gc: finalizers run with hooks disabled (lgc.c
 * GCTM), so a looping __gc could never be interrupted. Lua only registers an
 * object for finalization if its metatable has __gc when it is set (manual
 * §2.5.3), so checking here is sufficient. */
static int l_setmetatable(lua_State *L) {
  if (lua_type(L, 2) == LUA_TTABLE) {
    lua_pushliteral(L, "__gc");
    if (lua_rawget(L, 2) != LUA_TNIL)
      return luaL_error(L, "__gc metamethods are not allowed");
    lua_pop(L, 1);
  }
  lua_pushvalue(L, lua_upvalueindex(1));
  lua_insert(L, 1);
  lua_call(L, lua_gettop(L) - 1, 1);
  return 1;
}

/* ------------------------------------------------------------------------ */
/* State setup                                                               */
/* ------------------------------------------------------------------------ */

static const char *const BASELINE_KEY = "swarm.baseline";

static int setup_state(lua_State *L) {
  Drone *d = drone_of(L);
  lua_Integer seed = (lua_Integer)(uint32_t)lua_tointeger(L, 1);
  static const luaL_Reg api[] = {
    {"id", l_id}, {"pos", l_pos}, {"move", l_move}, {"stop", l_stop},
    {"neighbors", l_neighbors}, {"broadcast", l_broadcast}, {"light", l_light},
    {"status", l_status}, {"log", l_log}, {"print", l_log}, {NULL, NULL}
  };
  static const char *const removed_base[] = {
    "load", "loadfile", "dofile", "require", "collectgarbage", "loadstring",
    "warn", NULL
  };
  int i;

  luaL_requiref(L, LUA_GNAME, luaopen_base, 1);
  luaL_requiref(L, LUA_STRLIBNAME, luaopen_string, 1);
  luaL_requiref(L, LUA_TABLIBNAME, luaopen_table, 1);
  luaL_requiref(L, LUA_MATHLIBNAME, luaopen_math, 1);
  lua_settop(L, 1);

  lua_pushglobaltable(L); /* 2 */
  for (i = 0; removed_base[i]; i++) {
    lua_pushnil(L);
    lua_setfield(L, 2, removed_base[i]);
  }

  /* string.dump produces bytecode (and we only load text chunks anyway) */
  lua_getfield(L, 2, "string");
  lua_pushnil(L);
  lua_setfield(L, -2, "dump");
  lua_pop(L, 1);

  /* math.random: Lua's own xoshiro256** generator, seeded deterministically
   * with the drone seed through the original math.randomseed(seed) (which
   * sets state {seed, 0xff, 0, 0} and discards 16 outputs). randomseed is
   * then replaced so scripts cannot reseed. */
  lua_getfield(L, 2, "math");
  lua_getfield(L, -1, "randomseed");
  lua_pushinteger(L, seed);
  lua_call(L, 1, 0);
  lua_pushcfunction(L, l_randomseed_disabled);
  lua_setfield(L, -2, "randomseed");
  lua_pop(L, 1);

  lua_getfield(L, 2, "setmetatable");
  lua_pushcclosure(L, l_setmetatable, 1);
  lua_setfield(L, 2, "setmetatable");

  luaL_setfuncs(L, api, 0);

  /* snapshot of builtin globals, so inspectGlobals can skip them */
  lua_newtable(L);
  lua_pushnil(L);
  while (lua_next(L, 2) != 0) {
    lua_pushvalue(L, -2);
    lua_insert(L, -2);
    lua_rawset(L, -4);
  }
  lua_setfield(L, LUA_REGISTRYINDEX, BASELINE_KEY);

  /* the coroutine that runs player code; anchored in the registry */
  d->co = lua_newthread(L);
  lua_setfield(L, LUA_REGISTRYINDEX, "swarm.co");
  return 0;
}

EMSCRIPTEN_KEEPALIVE Drone *swarm_new(int handle, double memcap, double seed,
                                      int budget, int yield_mode) {
  Drone *d;
  lua_State *L;
  if (!buffers_ready()) return NULL;
  d = calloc(1, sizeof *d);
  if (!d) return NULL;
  d->handle = handle;
  d->cap = memcap < 0 ? 0 : (memcap > 2147483647.0 ? 2147483647u : (size_t)memcap);
  d->budget = budget < 1 ? 1 : (budget > MAX_BUDGET ? MAX_BUDGET : budget);
  d->yield_mode = yield_mode ? 1 : 0;
  strcpy(d->chunkname, "=script");
  L = lua_newstate(swarm_alloc, d);
  if (!L) { d->dead = 1; return d; } /* cap too small for the state itself */
  d->L = L;
  lua_pushcfunction(L, setup_state);
  lua_pushinteger(L, (lua_Integer)(uint32_t)(int64_t)seed);
  if (lua_pcall(L, 1, 0, 0) != LUA_OK || d->kill == KILL_MEMORY || !d->co) {
    lua_settop(L, 0);
    d->dead = 1;
    d->kill = KILL_MEMORY;
  }
  return d;
}

EMSCRIPTEN_KEEPALIVE void swarm_free(Drone *d) {
  if (!d) return;
  if (d->L) lua_close(d->L);
  free(d);
}

EMSCRIPTEN_KEEPALIVE double swarm_mem(Drone *d) { return (double)d->used; }

/* Debugger: set the step mode (STEP_*). STEP_OVER / STEP_OUT take their
 * reference depth from the frame `co` is currently paused in (or 1, i.e.
 * step() itself, if it is not suspended). The mode persists until changed;
 * the caller sets it before every resume. Takes effect at the next resume. */
EMSCRIPTEN_KEEPALIVE void swarm_set_step(Drone *d, int mode) {
  if (mode < STEP_NONE || mode > STEP_OUT) mode = STEP_NONE;
  d->step_mode = mode;
  d->step_depth = (d->co && lua_status(d->co) == LUA_YIELD) ? call_depth(d->co) : 1;
  if (!debugging(d)) d->pending_pause_line = 0;
}

/* Kept for the M1 API: line pause on = STEP_INTO, off = STEP_NONE. */
EMSCRIPTEN_KEEPALIVE void swarm_set_line_pause(Drone *d, int on) {
  swarm_set_step(d, on ? STEP_INTO : STEP_NONE);
}

/* Debugger: replace the breakpoint set (n lines; n = 0 clears). `lines` may
 * point into the host reply buffer (swarm_res_reserve), so that setting
 * breakpoints needs no allocation at all (see BP_MAX_LINE). Returns the
 * number of breakpoints set. */
EMSCRIPTEN_KEEPALIVE int swarm_set_breakpoints(Drone *d, const int32_t *lines, int n) {
  int i;
  memset(d->bp, 0, sizeof d->bp);
  d->bp_count = 0;
  for (i = 0; i < n; i++) {
    int l = lines[i];
    if (l <= 0 || l >= BP_MAX_LINE || (d->bp[l >> 3] & (1u << (l & 7)))) continue;
    d->bp[l >> 3] |= (uint8_t)(1u << (l & 7));
    d->bp_count++;
  }
  if (!debugging(d)) d->pending_pause_line = 0;
  return d->bp_count;
}

/* ------------------------------------------------------------------------ */
/* Running                                                                   */
/* ------------------------------------------------------------------------ */

typedef struct {
  Drone *d;
  int line;
} ErrInfoCtx;

/* Runs protected on the main thread: builds message + traceback from the
 * dead coroutine's (still intact) stack, without calling metamethods. */
static int build_error_info(lua_State *L) {
  ErrInfoCtx *ctx = (ErrInfoCtx *)lua_touserdata(L, 1);
  Drone *d = ctx->d;
  lua_State *co = d->co;
  lua_Debug ar;
  int level;
  const char *msg;
  size_t len;
  /* message */
  if (lua_gettop(co) > 0 && (lua_type(co, -1) == LUA_TSTRING || lua_type(co, -1) == LUA_TNUMBER)) {
    lua_pushvalue(co, -1);
    lua_xmove(co, L, 1);
    lua_tolstring(L, -1, NULL); /* numbers -> string, no metamethods */
  } else {
    lua_pushfstring(L, "(error object is a %s value)",
                    lua_gettop(co) > 0 ? luaL_typename(co, -1) : "no");
  }
  msg = lua_tolstring(L, -1, &len);
  set_msg(msg, len);
  /* first stack level inside the player's chunk */
  for (level = 0; lua_getstack(co, level, &ar); level++) {
    if (lua_getinfo(co, "Sl", &ar) && ar.currentline > 0 &&
        strcmp(ar.source, d->chunkname) == 0) {
      ctx->line = ar.currentline;
      break;
    }
  }
  luaL_traceback(L, co, msg, 0);
  msg = lua_tolstring(L, -1, &len);
  set_tb(msg, len);
  return 0;
}

static void die_of_memory(Drone *d) {
  static const char m[] = "not enough memory (drone memory cap exceeded)";
  d->dead = 1;
  g_result.status = R_MEMORY;
  set_msg(m, sizeof m - 1);
}

/* Fill error info from `co` after a failed resume. */
static void error_info(Drone *d) {
  ErrInfoCtx ctx;
  ctx.d = d;
  ctx.line = -1;
  lua_pushcfunction(d->L, build_error_info);
  lua_pushlightuserdata(d->L, &ctx);
  if (lua_pcall(d->L, 1, 0, 0) != LUA_OK) {
    static const char m[] = "error (no details: out of memory)";
    lua_pop(d->L, 1);
    set_msg(m, sizeof m - 1);
  }
  g_result.line = ctx.line;
}

/* Reset `co` to a fresh, reusable state (after errors, aborts, reloads). */
static void reset_co(Drone *d) {
  int saved_kill = d->kill;
  /* closing pending to-be-closed variables runs Lua code: give it a budget */
  d->kill = KILL_NONE;
  d->in_load = 1;
  /* An error raised from inside a hook (our budget/kill errors) longjmps out
   * of luaD_hook while it has set allowhook = 0. luaD_pcall restores the flag,
   * but lua_resume does not, and neither does lua_closethread: without this
   * the coroutine would run every later tick with hooks silently disabled
   * (no budget, no line pause). */
  d->co->allowhook = 1;
  arm_fresh_budget(d);
  lua_closethread(d->co, d->L);
  d->co->allowhook = 1;
  lua_settop(d->co, 0);
  d->in_load = 0;
  d->suspended = Y_NONE;
  d->yield_reason = Y_NONE;
  d->pending_pause_line = 0;
  if (saved_kill == KILL_MEMORY || d->kill == KILL_MEMORY) d->kill = KILL_MEMORY;
  else d->kill = KILL_NONE;
}

/* Push globals[name] onto co (raw, no metamethods). Protected. */
static int get_global_fn(lua_State *L) {
  Drone *d = drone_of(L);
  const char *name = (const char *)lua_touserdata(L, 1);
  lua_pushglobaltable(L);
  lua_pushstring(L, name);
  lua_rawget(L, -2);
  if (lua_type(L, -1) != LUA_TFUNCTION) {
    lua_pushboolean(L, 0);
    return 1;
  }
  lua_xmove(L, d->co, 1);
  lua_pushboolean(L, 1);
  return 1;
}

/* 1 = pushed onto co, 0 = not a function, -1 = memory error */
static int push_global_fn(Drone *d, const char *name) {
  int ok;
  lua_pushcfunction(d->L, get_global_fn);
  lua_pushlightuserdata(d->L, (void *)name);
  if (lua_pcall(d->L, 1, 1, 0) != LUA_OK) {
    lua_settop(d->L, 0);
    return -1;
  }
  ok = lua_toboolean(d->L, -1);
  lua_settop(d->L, 0);
  return ok;
}

/* Resume co (already prepared) and translate the outcome into g_result. */
static void run(Drone *d, int nargs) {
  int nres = 0, status;
  d->yield_reason = Y_NONE;
  status = lua_resume(d->co, d->L, nargs, &nres);

  if (d->kill == KILL_MEMORY) {
    die_of_memory(d);
    g_result.instructions = (int32_t)d->final_used;
    {
      /* best effort line: the stack is still there */
      lua_Debug ar;
      int level;
      for (level = 0; lua_getstack(d->co, level, &ar); level++)
        if (lua_getinfo(d->co, "Sl", &ar) && ar.currentline > 0 &&
            strcmp(ar.source, d->chunkname) == 0) {
          g_result.line = ar.currentline;
          break;
        }
    }
    return;
  }

  if (status == LUA_YIELD) {
    lua_pop(d->co, nres);
    if (d->yield_reason == Y_BUDGET) {
      d->suspended = Y_BUDGET;
      g_result.status = R_SUSPENDED;
      g_result.instructions = (int32_t)d->final_used;
      g_result.line = d->yield_line;
    } else if (d->yield_reason == Y_LINE) {
      d->suspended = Y_LINE;
      g_result.status = R_PAUSED;
      g_result.instructions = (int32_t)used_now(d);
      g_result.line = d->yield_line;
      g_result.depth = d->yield_depth;
      g_result.reason = d->yield_pause_reason;
    } else {
      static const char m[] = "unexpected yield from step()";
      g_result.status = R_ERROR;
      g_result.instructions = (int32_t)used_now(d);
      set_msg(m, sizeof m - 1);
      reset_co(d);
    }
    return;
  }

  if (d->kill == KILL_BUDGET) {
    static const char m[] = "instruction budget exceeded";
    g_result.status = R_BUDGET;
    g_result.instructions = (int32_t)d->final_used;
    g_result.line = d->budget_line;
    set_msg(m, sizeof m - 1);
    reset_co(d);
    return;
  }

  if (d->kill == KILL_ENGINE) {
    g_result.status = R_ERROR;
    g_result.engine = 1;
    g_result.instructions = (int32_t)d->final_used;
    if (status != LUA_OK) error_info(d);
    set_msg(d->engine_msg, strlen(d->engine_msg));
    g_result.line = d->engine_line;
    reset_co(d);
    if (d->kill == KILL_MEMORY) die_of_memory(d);
    return;
  }

  if (status == LUA_OK) {
    lua_settop(d->co, 0);
    d->suspended = Y_NONE;
    g_result.status = R_OK;
    g_result.instructions = (int32_t)used_now(d);
    return;
  }

  g_result.status = R_ERROR;
  g_result.instructions = (int32_t)used_now(d);
  error_info(d);
  reset_co(d);
  if (d->kill == KILL_MEMORY) {
    int line = g_result.line;
    die_of_memory(d);
    g_result.line = line;
  }
}

EMSCRIPTEN_KEEPALIVE int swarm_step(Drone *d) {
  result_reset();
  if (d->dead) { g_result.status = R_DEAD; return R_DEAD; }
  if (!d->loaded) {
    static const char m[] = "no script loaded";
    g_result.status = R_ERROR;
    set_msg(m, sizeof m - 1);
    return R_ERROR;
  }
  if (d->pending_pause_line > 0 && debugging(d)) {
    g_result.status = R_PAUSED;
    g_result.line = d->pending_pause_line;
    g_result.depth = d->pending_pause_depth;
    g_result.reason = d->pending_pause_reason;
    d->pending_pause_line = 0;
    return R_PAUSED;
  }
  d->pending_pause_line = 0;

  if (lua_status(d->co) == LUA_YIELD) {
    resume_after_hook_yield(d);
    run(d, 0);
  } else {
    int r = push_global_fn(d, "step");
    if (r < 0 || d->kill == KILL_MEMORY) {
      die_of_memory(d);
      return g_result.status;
    }
    if (r == 0) {
      static const char m[] = "step() is not defined";
      g_result.status = R_ERROR;
      set_msg(m, sizeof m - 1);
      return R_ERROR;
    }
    arm_fresh_budget(d);
    run(d, 0);
  }
  return g_result.status;
}

/* Compile and run the top level, then init() if defined. Returns R_OK,
 * R_ERROR (syntax/runtime error/budget) or R_MEMORY/R_DEAD. */
EMSCRIPTEN_KEEPALIVE int swarm_load(Drone *d, const char *src, int len,
                                    const char *name) {
  int st, r;
  result_reset();
  if (d->dead) { g_result.status = R_DEAD; return R_DEAD; }
  if (lua_status(d->co) != LUA_OK || lua_gettop(d->co) > 0) reset_co(d);

  if (name[0] == '=' || name[0] == '@')
    snprintf(d->chunkname, sizeof d->chunkname, "%s", name);
  else
    snprintf(d->chunkname, sizeof d->chunkname, "=%s", name);

  d->loaded = 0;
  /* text chunks only: binary chunks can crash the VM */
  st = luaL_loadbufferx(d->co, src, (size_t)len, d->chunkname, "t");
  if (st != LUA_OK || d->kill == KILL_MEMORY) {
    if (st == LUA_ERRMEM || d->kill == KILL_MEMORY) {
      die_of_memory(d);
      return g_result.status;
    }
    {
      size_t n;
      const char *m = lua_tolstring(d->co, -1, &n);
      g_result.status = R_ERROR;
      if (m) set_msg(m, n);
      lua_settop(d->co, 0);
    }
    return R_ERROR;
  }

  d->in_load = 1;
  arm_fresh_budget(d);
  run(d, 0);
  d->in_load = 0;
  if (g_result.status != R_OK) {
    if (g_result.status == R_BUDGET) g_result.status = R_ERROR;
    return g_result.status;
  }
  d->loaded = 1;

  r = push_global_fn(d, "init");
  if (r < 0 || d->kill == KILL_MEMORY) {
    die_of_memory(d);
    return g_result.status;
  }
  if (r == 1) {
    d->in_load = 1;
    arm_fresh_budget(d);
    run(d, 0);
    d->in_load = 0;
    if (g_result.status == R_BUDGET) g_result.status = R_ERROR;
  }
  return g_result.status;
}

/* ------------------------------------------------------------------------ */
/* Inspector                                                                 */
/* ------------------------------------------------------------------------ */

/*
 * Encode the script's own globals (not builtins/API, unless reassigned):
 * primitives and tables, tables one level deep. Uses only raw, non-allocating
 * API calls, so inspecting never perturbs the drone's heap or GC (keeps debug
 * sessions deterministic) and needs no protected call.
 */
#define INSPECT_MAX_FIELDS 100

static void inspect_shallow_table(lua_State *L, Enc *e, int idx) {
  uint32_t count = 0;
  size_t count_pos;
  if (!lua_checkstack(L, 8)) { enc_str(e, "{...}", 5); return; }
  push_unproxied(L, idx);
  idx = lua_gettop(L);
  enc_u8(e, T_OBJECT);
  count_pos = e->len;
  enc_u32(e, 0);
  lua_pushnil(L);
  while (lua_next(L, idx) != 0) {
    char kb[64];
    const char *k;
    size_t kl;
    int vt = lua_type(L, -1);
    if (count >= INSPECT_MAX_FIELDS || !key_text(L, -2, kb, sizeof kb, &k, &kl)) {
      lua_pop(L, 1);
      if (count >= INSPECT_MAX_FIELDS) { lua_pop(L, 1); break; }
      continue;
    }
    enc_str(e, k, kl);
    if (vt == LUA_TTABLE) enc_str(e, "{...}", 5);
    else enc_value(L, e, lua_gettop(L), OUT_MAX_DEPTH);
    lua_pop(L, 1);
    count++;
  }
  if (!e->overflow) memcpy(e->p + count_pos, &count, 4);
  lua_pop(L, 1); /* the table pushed by push_unproxied */
}

EMSCRIPTEN_KEEPALIVE int swarm_inspect(Drone *d) {
  lua_State *L = d->L;
  Enc e;
  uint32_t count = 0;
  int top, g, base;
  g_inspect_len = 0;
  if (d->dead || !L) return 0;
  memset(&e, 0, sizeof e);
  e.p = g_inspect;
  e.cap = INSPECT_BUF_SIZE;
  e.lenient = 1;
  top = lua_gettop(L);
  lua_pushglobaltable(L);
  g = lua_gettop(L);
  lua_getfield(L, LUA_REGISTRYINDEX, BASELINE_KEY); /* string key: interned */
  base = lua_gettop(L);
  enc_u8(&e, T_OBJECT);
  enc_u32(&e, 0);
  lua_pushnil(L);
  while (lua_next(L, g) != 0) {
    int vt = lua_type(L, -1);
    int skip = 0;
    if (lua_type(L, -2) != LUA_TSTRING) skip = 1;
    else if (vt != LUA_TNIL && vt != LUA_TBOOLEAN && vt != LUA_TNUMBER &&
             vt != LUA_TSTRING && vt != LUA_TTABLE) skip = 1;
    else {
      lua_pushvalue(L, -2);
      lua_rawget(L, base);
      if (lua_rawequal(L, -1, -2)) skip = 1;
      lua_pop(L, 1);
    }
    if (!skip) {
      size_t kl;
      const char *k = lua_tolstring(L, -2, &kl); /* a string: no conversion */
      size_t mark = e.len;
      enc_str(&e, k, kl);
      if (vt == LUA_TTABLE) inspect_shallow_table(L, &e, lua_gettop(L));
      else enc_value(L, &e, lua_gettop(L), 0);
      if (e.overflow) { e.len = mark; lua_pop(L, 2); break; }
      count++;
    }
    lua_pop(L, 1);
  }
  memcpy(e.p + 1, &count, 4);
  g_inspect_len = e.len;
  lua_settop(L, top);
  return 1;
}

/* ------------------------------------------------------------------------ */
/* Debugger: call stack and locals of a suspended drone                      */
/* ------------------------------------------------------------------------ */

/*
 * Encode, into the inspect buffer, the call stack and the variables of the
 * coroutine while it is suspended (debugger pause or budget yield):
 *   { frames = [ {frame, name, what, line}, ... ],          -- 0 = innermost
 *     vars   = [ {frame, name, value, kind = "local"|"upvalue"}, ... ] }
 * Tables are shallow, as in swarm_inspect. Unnamed slots ("(temporary)",
 * "(for state)", ...) and _ENV are skipped.
 *
 * Like swarm_inspect this never allocates on the drone's Lua heap, so it
 * cannot change the drone's memory use or GC timing: lua_getstack /
 * lua_getinfo("Sln") / lua_getlocal / lua_getupvalue only read, and values
 * are pushed on `co` (the hook guaranteed LUA_MINSTACK free slots there and
 * the stack cannot shrink without this drone allocating) and moved straight
 * to the idle main thread, whose stack has room for the few slots used.
 * Returns 0 if the drone is not suspended.
 */
#define DEBUG_MAX_FRAMES 32
#define DEBUG_MAX_VARS 200

static void enc_field_str(Enc *e, const char *k, const char *v) {
  enc_str(e, k, strlen(k));
  enc_str(e, v, strlen(v));
}

static void enc_field_int(Enc *e, const char *k, int v) {
  enc_str(e, k, strlen(k));
  enc_u8(e, T_INT);
  enc_f64(e, (double)v);
}

/* value is on top of L; pops it */
static void enc_var(lua_State *L, Enc *e, int frame, const char *name, const char *kind) {
  enc_u8(e, T_OBJECT);
  enc_u32(e, 4);
  enc_field_int(e, "frame", frame);
  enc_field_str(e, "name", name);
  enc_field_str(e, "kind", kind);
  enc_str(e, "value", 5);
  if (lua_type(L, -1) == LUA_TTABLE) inspect_shallow_table(L, e, lua_gettop(L));
  else enc_value(L, e, lua_gettop(L), 0);
  lua_pop(L, 1);
}

EMSCRIPTEN_KEEPALIVE int swarm_debug_info(Drone *d) {
  lua_State *L = d->L, *co = d->co;
  lua_Debug ar;
  Enc e;
  int level, nframes = 0, top = 0;
  uint32_t nvars = 0;
  size_t vars_count_pos;
  g_inspect_len = 0;
  if (d->dead || !L || !co || lua_status(co) != LUA_YIELD) return 0;
  memset(&e, 0, sizeof e);
  e.p = g_inspect;
  e.cap = INSPECT_BUF_SIZE;
  e.lenient = 1;
  top = lua_gettop(L);

  enc_u8(&e, T_OBJECT);
  enc_u32(&e, 2);

  enc_str(&e, "frames", 6);
  for (level = 0; level < DEBUG_MAX_FRAMES && lua_getstack(co, level, &ar); level++) nframes++;
  enc_u8(&e, T_ARRAY);
  enc_u32(&e, (uint32_t)nframes);
  for (level = 0; level < nframes; level++) {
    lua_getstack(co, level, &ar);
    lua_getinfo(co, "Sln", &ar);
    enc_u8(&e, T_OBJECT);
    enc_u32(&e, 4);
    enc_field_int(&e, "frame", level);
    /* the outermost frame was started by lua_resume, so Lua has no name for
     * it; outside load() (which never pauses) that function is step() */
    enc_field_str(&e, "name", ar.name ? ar.name
                  : strcmp(ar.what, "main") == 0 ? "(top level)"
                  : (level == nframes - 1 && strcmp(ar.what, "Lua") == 0 && !d->in_load) ? "step"
                  : "?");
    enc_field_str(&e, "what", ar.what);
    enc_field_int(&e, "line", ar.currentline);
  }

  enc_str(&e, "vars", 4);
  enc_u8(&e, T_ARRAY);
  vars_count_pos = e.len;
  enc_u32(&e, 0);
  for (level = 0; level < nframes && !e.overflow; level++) {
    int n;
    const char *name;
    lua_getstack(co, level, &ar);
    for (n = 1; nvars < DEBUG_MAX_VARS && (name = lua_getlocal(co, &ar, n)) != NULL; n++) {
      if (name[0] == '(') { lua_pop(co, 1); continue; }
      lua_xmove(co, L, 1);
      enc_var(L, &e, level, name, "local");
      nvars++;
    }
    /* upvalues of a Lua function: needs the function itself on the stack */
    lua_getinfo(co, "Sf", &ar);
    if (strcmp(ar.what, "C") != 0) {
      for (n = 1; nvars < DEBUG_MAX_VARS && (name = lua_getupvalue(co, -1, n)) != NULL; n++) {
        if (name[0] == '\0' || strcmp(name, "_ENV") == 0) { lua_pop(co, 1); continue; }
        lua_xmove(co, L, 1);
        enc_var(L, &e, level, name, "upvalue");
        nvars++;
      }
    }
    lua_pop(co, 1); /* the function */
  }
  if (!e.overflow) memcpy(e.p + vars_count_pos, &nvars, 4);
  lua_settop(L, top);
  if (e.overflow) return 0;
  g_inspect_len = e.len;
  return 1;
}

/* ------------------------------------------------------------------------ */
/* Checkpoints                                                               */
/* ------------------------------------------------------------------------ */

/* End of the used part of linear memory (static data, stack and heap: the
 * current program break). Linear memory [0, end) holds every drone's state,
 * so copying it, and later copying it back while no wasm code is running, is
 * a complete checkpoint of all VMs in this module (src/vm/index.ts
 * Runtime.snapshot/restore). */
extern void *sbrk(intptr_t increment); /* not <unistd.h>: its R_OK clashes with ours */

EMSCRIPTEN_KEEPALIVE double swarm_heap_end(void) { return (double)(uintptr_t)sbrk(0); }
