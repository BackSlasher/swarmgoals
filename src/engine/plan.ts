// plan(): level-provided, read-only data that every drone carries (a "show file").
//
// Implementation: no VM or C changes. When a level has `plan`, the World loads a
// small generated Lua chunk named PLAN_CHUNK into each drone *before* the
// player's chunk (DroneVM.load twice; the glue supports this and its header
// suggests exactly this for Lua-side helpers). The player's chunk is loaded
// unchanged and last, so:
// - its line numbers are untouched (nothing is prepended to it);
// - error lines still point into the player's chunk, because the glue reports
//   the first stack frame whose source is the most recently loaded chunk name.
//
// The prelude builds the data as a Lua table literal, wraps every table in a
// read-only proxy (__index / __newindex / __len / __pairs, protected
// metatable), and defines the global function plan() returning it. Writes raise
// "plan() data is read-only" at the player's line. (rawset() can still write
// into a proxy; that only changes the writing drone's own copy, so it is not a
// cheat.) Each drone has its own copy in its own lua_State, so nothing is shared.
// Debugger note: plan() runs a line of the PLAN_CHUNK chunk, but the debugger
// only pauses in the player's chunk, so stepping runs straight through it.

import type { DroneValue } from "./vm";

export const PLAN_CHUNK = "plan";

/** Limits on plan data, so a level can't blow a drone's memory cap at load. */
export const PLAN_MAX_DEPTH = 12;
export const PLAN_MAX_LITERAL = 64 * 1024;

export class PlanError extends Error {}

export const LUA_KEYWORDS = new Set(
  "and break do else elseif end false for function goto if in local nil not or repeat return then true until while".split(" "),
);

export function luaString(s: string): string {
  let out = '"';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\n") out += "\\n";
    else if (c < 0x20 || c === 0x7f) out += "\\" + String(c).padStart(3, "0");
    else out += ch; // UTF-8 bytes pass through unchanged
  }
  return out + '"';
}

export function luaNumber(n: number): string {
  if (!Number.isFinite(n)) throw new PlanError("plan data: numbers must be finite");
  if (Object.is(n, -0)) return "0";
  if (Number.isSafeInteger(n)) return String(n);
  // JS's shortest round-trip form; Lua reads it as the same double.
  const s = String(n);
  return /[.eE]/.test(s) ? s : s + ".0";
}

/** Serialise plan data as a Lua table constructor. Arrays become 1-based sequences. */
export function toLuaLiteral(v: DroneValue, depth = 0): string {
  if (depth > PLAN_MAX_DEPTH) throw new PlanError(`plan data nested deeper than ${PLAN_MAX_DEPTH}`);
  if (v === null) return "nil";
  if (v === true) return "true";
  if (v === false) return "false";
  if (typeof v === "number") return luaNumber(v);
  if (typeof v === "string") return luaString(v);
  if (Array.isArray(v)) return "{" + v.map((x) => toLuaLiteral(x, depth + 1)).join(",") + "}";
  if (typeof v === "object") {
    const parts: string[] = [];
    for (const k of Object.keys(v)) {
      const key = /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && !LUA_KEYWORDS.has(k) ? k : `[${luaString(k)}]`;
      parts.push(`${key}=${toLuaLiteral(v[k]!, depth + 1)}`);
    }
    return "{" + parts.join(",") + "}";
  }
  throw new PlanError(`plan data: unsupported value of type ${typeof v}`);
}

/** The Lua source of the plan prelude chunk. */
export function planPrelude(plan: DroneValue): string {
  const literal = toLuaLiteral(plan);
  if (literal.length > PLAN_MAX_LITERAL) throw new PlanError(`plan data too large (${literal.length} bytes of Lua, max ${PLAN_MAX_LITERAL})`);
  return [
    "local next, type, error, setmetatable = next, type, error, setmetatable",
    "local function ro(t)",
    "  for k, v in next, t do if type(v) == 'table' then t[k] = ro(v) end end",
    "  return setmetatable({}, {",
    "    __index = t,",
    "    __newindex = function() error('plan() data is read-only', 2) end,",
    "    __len = function() return #t end,",
    "    __pairs = function() return function(_, k) return next(t, k) end, nil, nil end,",
    "    __metatable = false,",
    "  })",
    "end",
    `local P = ${literal}`,
    "if type(P) == 'table' then P = ro(P) end",
    "function plan() return P end",
    "",
  ].join("\n");
}

/** Throws PlanError if the plan can't be turned into a prelude. */
export function validatePlan(plan: DroneValue): void {
  planPrelude(plan);
}
