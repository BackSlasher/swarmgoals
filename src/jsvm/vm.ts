// The drone JS interpreter: runs bytecode from ./compile with an explicit call
// stack held as data, so execution can stop after any instruction (budget,
// breakpoint, line step) and resume later, and so the whole drone state can be
// snapshotted as plain data (rewind). Implements DroneVM / DroneRuntime from
// ../engine/vm so the engine runs it unchanged.
//
// Values: see ./values. Script objects have a frozen null prototype, arrays
// never have holes, functions are Fn instances whose internals sit behind
// symbol keys. Every property read that misses an own data property goes
// through getSlow(), which never hands a host function or prototype to the
// script; every conversion of an object to a primitive is our own code.
// Nothing reads a clock or Math.random; the only randomness is random(),
// seeded per drone by the engine.

import { Xoshiro128ss } from "../engine/prng";
import {
  HostError,
  type DroneVM,
  type DroneVMOptions,
  type HostBridge,
  type LoadResult,
  type LocalVar,
  type DroneErrorInfo,
  type DroneRuntime,
  type DroneValue,
  type EvalResult,
  type RuntimeSnapshot,
  type StackFrame,
  type StepMode,
  type StepResult,
} from "../engine/vm";
import {
  ARRAY_METHOD_NAMES,
  ARRAY_NATIVE,
  arrBytes,
  BOOLEAN_METHODS,
  defaultSort,
  hasOwn,
  jsonStringify,
  NATIVES,
  NUMBER_METHOD_NAMES,
  NUMBER_METHODS,
  sameContents,
  STRING_METHOD_NAMES,
  STRING_METHODS,
  strBytes,
  type DroneApi,
  type NativeCtx,
} from "./builtins";
import { CompileError, compileProgram, evalExpressionError, suggest, type FuncProto, type Program } from "./compile";
import { pow } from "./mathx";
import * as O from "./opcodes";
import { PRELUDE_SOURCE } from "./prelude";
import {
  arrayIndex,
  codePoints,
  describeType,
  Fn,
  FN_SOURCE,
  isScriptObject,
  MemoryLimitErr,
  METHOD_ON,
  MethodFn,
  methodFn,
  NATIVE_ID,
  NativeFn,
  newObject,
  OBJECT_PROTO_NAMES,
  prim,
  RuntimeErr,
  setStringLimit,
  toKey,
  toStr,
  typeOf,
  type ErrKind,
  type MethodOn,
} from "./values";

export const PROTO = Symbol("proto");
export const UPVALS = Symbol("upvals");

export class Closure extends Fn {
  readonly [PROTO]: FuncProto;
  readonly [UPVALS]: Box[];
  constructor(proto: FuncProto, upvals: Box[]) {
    super();
    this[PROTO] = proto;
    this[UPVALS] = upvals;
  }
  get name(): string {
    return this[PROTO].name;
  }
  get [FN_SOURCE](): string | undefined {
    return this[PROTO].source;
  }
}

export class Box {
  constructor(public v: unknown) {}
}

const READ_ONLY = "this value is read-only: it comes from plan(), pos(), sense() or a neighbour's broadcast; copy it into a new object to change it";

/** Own keys of an array that are not element indexes (`x` and `y` on a pos() result). */
function namedKeys(a: unknown[]): string[] {
  const keys = Object.keys(a);
  return keys.length > a.length ? keys.filter((k) => arrayIndex(k) < 0) : [];
}

/** "it has: a, b" for messages about a missing property. */
function hasList(keys: readonly string[]): string {
  if (keys.length === 0) return "it is empty";
  if (keys.length <= 10) return `it has: ${keys.join(", ")}`;
  return `it has ${keys.length} properties: ${keys.slice(0, 8).join(", ")}, ...`;
}

/** Hints for a callback that didn't return a value, by array method. */
const CALLBACK_RETURNS: Record<string, string> = {
  map: "return the new element",
  filter: "return true to keep the element",
  find: "return true for the element you want",
  findIndex: "return true for the element you want",
  some: "return true or false",
  every: "return true or false",
  reduce: "return the new running value",
  sort: "return a number: negative if a comes first, positive if b does",
};

/** Marks a let/const binding that has not been initialised yet (temporal dead zone). */
const TDZ: unique symbol = Symbol("tdz");

interface Frame {
  proto: FuncProto;
  closure: Closure;
  pc: number;
  base: number;
  /** 1 if the caller uses the result: ending without `return value` is then an error. */
  want: number;
}

class MemoryErr extends Error {}

/** Nested calls (frames) a drone may have: deeper recursion is a friendly error, never a host stack overflow. */
export const MAX_FRAMES = 1000;
/** Arguments a spread call may pass. */
export const MAX_SPREAD_ARGS = 10_000;
const BP_LINES = 8192;
/** Instructions one debugger eval may use: its own allowance, never the drone's. */
export const EVAL_BUDGET = 200_000;
/** The eval box's expression is compiled as `const EVAL_FN = (locals...) => (expr)` after the script. */
const EVAL_FN = "__eval_expr__";
const NATIVE_FNS = NATIVES.map((d, i) => new NativeFn(i, d.name.replace(/^.*\./, ""))); // `Math.floor.name` is "floor"
const NATIVE_IMPLS = NATIVES.map((d) => d.impl);
const NATIVE_HOST = NATIVES.map((d) => !!d.host);

// Callback-taking array methods are bytecode (./prelude), so a breakpoint in a
// callback pauses like anywhere else and their work counts against the budget.
const PRELUDE_PROGRAM = compileProgram(PRELUDE_SOURCE, { prelude: true });
const PRELUDE: Map<string, Closure> = (() => {
  const m = new Map<string, Closure>();
  for (const p of PRELUDE_PROGRAM.protos) {
    const key = p.name;
    p.name = `Array.${key === "reduce1" ? "reduce" : key}`;
    m.set(key, new Closure(p, []));
  }
  return m;
})();
const ARRAY_METHOD_SET = new Set(ARRAY_METHOD_NAMES);

// StepResult codes from run()
const R_DONE = 0,
  R_BUDGET = 1,
  R_PAUSED = 2;

const MODE_NONE = 0,
  MODE_INTO = 1,
  MODE_OVER = 2,
  MODE_OUT = 3;
const MODES: Record<StepMode, number> = { none: MODE_NONE, into: MODE_INTO, over: MODE_OVER, out: MODE_OUT };
const MODE_NAMES: StepMode[] = ["none", "into", "over", "out"];

/** Deeply frozen copy of host data (plan()): script-prototype objects, shared by every drone of a runtime. */
function frozenCopy(v: unknown, depth = 0): unknown {
  if (v === null || typeof v !== "object") return v;
  if (depth > 64) throw new Error("plan data is nested more than 64 levels deep");
  if (Array.isArray(v)) return Object.freeze(v.map((x) => frozenCopy(x, depth + 1)));
  const out = newObject();
  for (const k of Object.keys(v)) {
    if (k === "__proto__") continue;
    out[k] = frozenCopy((v as Record<string, unknown>)[k], depth + 1);
  }
  return Object.freeze(out);
}

/** Inspector view of a value. `undefined` stays undefined (the UI shows it; it survives postMessage).
 *  Arrays past 64 elements end in a "[+N more]" marker. At most `budget` nodes, so shared sub-arrays can't blow it up. A position from pos() (an array
 *  with its own `x` and `y`) shows as `{x, y}`. */
function toView(v: unknown, depth = 0, budget = { n: 2000 }): DroneValue {
  if (v === undefined || v === TDZ) return undefined;
  if (v === null) return null;
  if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") return v;
  if (v instanceof Fn) return `function ${v.name}()`;
  if (v instanceof Box) return toView(v.v, depth, budget);
  if (depth >= 6 || --budget.n < 0) return Array.isArray(v) ? "[...]" : "{...}";
  if (Array.isArray(v)) {
    const named = namedKeys(v);
    if (named.length) {
      const out: { [k: string]: DroneValue } = {};
      for (const k of named) out[k] = toView((v as unknown as Record<string, unknown>)[k], depth + 1, budget);
      return out;
    }
    const out = v.slice(0, 64).map((x) => toView(x, depth + 1, budget));
    if (v.length > 64) out.push(`[+${v.length - 64} more]`); // the inspector counts it in
    return out;
  }
  if (typeof v === "object") {
    const out: { [k: string]: DroneValue } = {};
    for (const k of Object.keys(v).slice(0, 64)) out[k] = toView((v as Record<string, unknown>)[k], depth + 1, budget);
    return out;
  }
  return String(v);
}

/** Does `v` hold a function anywhere? (Iterative, each object once.) */
function containsFunction(v: unknown): boolean {
  const seen = new Set<object>();
  const todo: unknown[] = [v];
  while (todo.length) {
    const x = todo.pop();
    if (x === null || typeof x !== "object" || seen.has(x)) continue;
    if (x instanceof Fn) return true;
    seen.add(x);
    for (const y of Array.isArray(x) ? x : Object.values(x)) todo.push(y);
  }
  return false;
}

/** A print of a value's contents (for "unchanged since setup"), or null past 20000 nodes. */
function contentsPrint(v: unknown): string | null {
  let budget = 20_000;
  const seen = new Map<object, number>();
  const walk = (x: unknown): string | null => {
    if (--budget < 0) return null;
    if (x === TDZ) return "z";
    if (x === null || typeof x !== "object") return typeof x === "string" ? JSON.stringify(x) : typeof x === "number" ? (Object.is(x, -0) ? "-0" : String(x)) : String(x);
    if (x instanceof Fn) return `f:${x.name}`;
    const at = seen.get(x);
    if (at !== undefined) return `^${at}`;
    seen.set(x, seen.size);
    const parts: string[] = [];
    if (Array.isArray(x)) {
      for (const y of x) {
        const p = walk(y);
        if (p === null) return null;
        parts.push(p);
      }
      return `[${parts.join(",")}]`;
    }
    for (const k of Object.keys(x)) {
      const p = walk((x as Record<string, unknown>)[k]);
      if (p === null) return null;
      parts.push(`${JSON.stringify(k)}:${p}`);
    }
    return `{${parts.join(",")}}`;
  };
  return walk(v);
}

/** Do two snapshots of one VM hold the same values (frozen host data by identity)? */
function sameState(a: DroneSnapshot, b: DroneSnapshot): boolean {
  if (a.heap.length !== b.heap.length) return false;
  const text = (v: unknown) => JSON.stringify(v, (_k, x) => (x === undefined ? "#u" : typeof x === "number" && (!Number.isFinite(x) || Object.is(x, -0)) ? `#${Object.is(x, -0) ? "-0" : x}` : x));
  for (let i = 0; i < a.heap.length; i++) {
    const x = a.heap[i]!;
    const y = b.heap[i]!;
    if (x.t === "x" || y.t === "x") {
      if (x.t !== y.t || (x as { x: unknown }).x !== (y as { x: unknown }).x) return false;
    } else if (text(x) !== text(y)) return false;
  }
  return text([a.stack, a.frames, a.globals, a.stepFn]) === text([b.stack, b.frames, b.globals, b.stepFn]);
}

/** Own enumerable keys of a spread/rest source, as JS's CopyDataProperties sees them. */
function spreadKeys(v: unknown): string[] {
  if (typeof v === "string") return Array.from({ length: v.length }, (_, i) => String(i));
  if (v === null || typeof v !== "object" || v instanceof Fn) return [];
  return Object.keys(v);
}

export interface JsVMOptions extends DroneVMOptions {
  /** Shared caches of the runtime. */
  shared?: SharedCaches;
}

interface SharedCaches {
  programs: Map<string, Program | CompileError>;
  plans: WeakMap<object, unknown>;
  hostData: HostDataMode;
  /** sense() entries by "kind dx dy" (bounded: kinds x (2 * range + 1)^2), "kind dx dy name" for shelves (times the shelves). */
  senses: Map<string, unknown>;
}

/** How neighbours' `data` reaches a script. "share" (the default): the engine's deep-frozen inbox
 *  itself, read-only, no copy and no memory charge. "copy": a fresh mutable copy per neighbors()
 *  call, charged to the drone's memory (kept for comparison: see docs/jsvm.md, "Engine data"). */
export type HostDataMode = "share" | "copy";

/** Mutable script-owned deep copy of JSON-like host data. */
function mutableCopy(v: unknown, depth = 0): unknown {
  if (v === null || typeof v !== "object") return v;
  if (depth > 64) throw new RuntimeErr("a neighbour's data is nested more than 64 levels deep", "RangeError");
  if (Array.isArray(v)) return v.map((x) => mutableCopy(x, depth + 1));
  const out = newObject();
  for (const k of Object.keys(v)) if (k !== "__proto__") out[k] = mutableCopy((v as Record<string, unknown>)[k], depth + 1);
  return out;
}

/** Bytes a mutableCopy of `v` takes, by the memory accounting's measure. */
function copyBytes(v: unknown): number {
  if (typeof v === "string") return 24 + v.length;
  if (v === null || typeof v !== "object") return 0;
  let n = 32;
  for (const x of Array.isArray(v) ? v : Object.values(v)) n += 8 + copyBytes(x);
  return n;
}

// ---------------------------------------------------------------- snapshots

/** A value in a snapshot: primitives as themselves, everything else a reference into the heap. */
export type SnapValue = number | string | boolean | null | undefined | { r: number };

/** One heap object of a snapshot. */
export type SnapHeap =
  | { t: "a"; v: SnapValue[] } // array
  | { t: "o"; k: string[]; v: SnapValue[] } // script object
  | { t: "x"; x: unknown } // frozen host data (plan(), broadcasts): immutable, kept by reference
  | { t: "c"; p: number | string; u: SnapValue[] } // closure: proto index (-1 top level) or prelude name; upvalue boxes
  | { t: "b"; v: SnapValue } // box (a variable captured by a closure)
  | { t: "n"; id: number } // builtin function
  | { t: "m"; on: MethodOn; name: string } // builtin method value
  | { t: "z" }; // not yet initialised (let/const before its declaration)

/** The complete state of one drone VM as plain data (structured-cloneable). */
export interface DroneSnapshot {
  version: 1;
  heap: SnapHeap[];
  /** Value stack s[0 .. sp). */
  stack: SnapValue[];
  frames: { closure: SnapValue; pc: number; base: number; want?: number }[];
  globals: SnapValue[];
  stepFn: SnapValue;
  result: SnapValue;
  vm: {
    midStep: "no" | "paused" | "suspended";
    /** Setup progress (absent in older snapshots: "done"). */
    setup?: "none" | "top" | "init" | "done";
    left: number;
    stopDepth: number;
    allocated: number;
    allocLimit: number;
    lastLive: number;
    dead: boolean;
    skipLine: boolean;
    pauseLine: number;
    pauseDepth: number;
    pauseReason: "step" | "breakpoint";
    stepMode: StepMode;
    stepDepth: number;
    breakpoints: number[];
    rng: [number, number, number, number];
  };
  /** Approximate size in bytes. */
  byteLength: number;
}

export class JsDroneVM implements DroneVM, NativeCtx {
  // ---- state (all of it plain data: snapshot() copies it)
  s: unknown[] = new Array(256).fill(undefined);
  sp = 0;
  frames: Frame[] = [];
  globals: unknown[] = [];
  private program: Program | null = null;
  private chunk = "drone";
  private stepFn: Closure | null = null;
  private planData: unknown = undefined;
  private dead = false;
  private disposed = false;
  /** step() is in progress across calls: paused by the debugger, or suspended on budget (yield mode). */
  private midStep: "no" | "paused" | "suspended" = "no";
  private inStep = false;
  /** setup() is running (its budget never yields). */
  private inSetup = false;
  /** Setup progress: "none" before compile(), then the top level, init(), done. */
  private setupPhase: "none" | "top" | "init" | "done" = "none";
  private left = 0;
  private extra = 0;
  private result: unknown = undefined;
  /** Frame count at which run() returns (the call that started it has returned). */
  private stopDepth = 0;
  // memory
  private readonly cap: number;
  private allocated = 0;
  private allocLimit: number;
  private lastLive = 0;
  // debugger
  private readonly bp = new Uint8Array(BP_LINES);
  private bpCount = 0;
  private stepMode = MODE_NONE;
  private stepDepth = 1;
  private dbgOn = false;
  private skipLine = false;
  private pauseLine = 0;
  private pauseDepth = 0;
  private pauseReason: "step" | "breakpoint" = "step";
  // host
  private readonly host: HostBridge;
  private readonly drone: number;
  private rng: Xoshiro128ss;
  private readonly shared: SharedCaches;
  private nativeFrame: Frame | null = null;
  private nativeAt = 0;
  /** Set by callMethod: a bytecode function to enter. */
  private mEnter: Closure | null = null;
  readonly api: DroneApi;
  /** The JS error class of the last runtime error (for tests and the fuzzer). */
  lastErrorKind: ErrKind | "Memory" | null = null;
  // debugger eval (not drone state: snapshot() leaves it out)
  private source = "";
  private evaluating = false;
  private evalPrograms = new Map<string, Program | CompileError>();
  /** Top-level consts at the end of setup, by global index: primitives and frozen data as
   *  themselves, anything else as a print of its contents (null: too big to tell). */
  private setupConsts: Map<number, { v: unknown; print?: string | null }> | null = null;

  constructor(private readonly opts: JsVMOptions) {
    this.host = opts.host;
    this.drone = opts.drone;
    this.rng = Xoshiro128ss.fromSeed(opts.seed >>> 0);
    this.cap = Math.max(0, Math.floor(opts.limits.memoryCap));
    this.allocLimit = this.cap;
    this.shared = opts.shared ?? { programs: new Map(), plans: new WeakMap(), hostData: "share", senses: new Map() };
    const h = this.host,
      d = this.drone;
    this.api = {
      id: () => h.id(d),
      pos: () => {
        const [x, y] = h.pos(d);
        // read-only, so the elements and `x`/`y` can't disagree
        return Object.freeze(Object.assign([x, y], { x, y }));
      },
      move: (dx, dy) => (this.acting("move"), h.move(d, dx, dy)),
      stop: () => (this.acting("stop"), h.stop(d)),
      lift: () => (this.acting("lift"), h.lift(d)),
      drop: () => (this.acting("drop"), h.drop(d)),
      carrying: () => h.carrying(d),
      neighbors: () => {
        const ns = h.neighbors(d);
        this.alloc(arrBytes(ns.length) + ns.length * (32 + (ns[0]?.carrying === undefined ? 5 : 6) * 24));
        // fresh script objects per call; `data` is the engine's deep-frozen inbox, shared read-only
        return ns.map((n) => {
          const o = newObject();
          o.id = n.id;
          o.dx = n.dx;
          o.dy = n.dy;
          o.dist = n.dist;
          if (n.carrying !== undefined) o.carrying = n.carrying;
          if (this.shared.hostData === "copy") {
            this.alloc(copyBytes(n.data));
            o.data = mutableCopy(n.data);
          } else o.data = Object.isFrozen(n.data) ? n.data : this.frozenHostData(n.data);
          return o;
        });
      },
      sense: () => {
        const es = h.sense(d);
        this.alloc(arrBytes(es.length)); // the array is the drone's own; the entries are shared and frozen
        return es.map((e) => this.senseEntry(e.kind, e.dx, e.dy, e.name));
      },
      route: (x, y, avoid) => h.route(d, x, y, avoid),
      broadcast: (key, value) => {
        this.acting("broadcast");
        if (containsFunction(value)) this.fail("functions cannot be broadcast");
        // bound the text before the engine serialises it (shared sub-arrays can multiply its size)
        jsonStringify({ charge() {}, fail: (m: string, k?: ErrKind) => this.fail(m, k) } as unknown as NativeCtx, value, "", Math.max(this.cap, 4096));
        h.broadcast(d, key, (value === undefined ? null : value) as DroneValue);
      },
      light: (r, g, b) => (this.acting("light"), h.light(d, r, g, b)),
      status: (label) => (this.acting("status"), h.status(d, label)),
      log: (text) => (this.acting("log"), h.log(d, text)),
      plan: () => this.planData,
      random: () => this.rng.nextFloat(),
      callSite: (fn) => {
        if (this.evaluating) return; // an eval leaves no trace in the engine
        const f = this.nativeFrame;
        h.callSite?.(d, f ? f.proto.lines[this.nativeAt]! || null : null, fn);
      },
    };
  }

  /** An eval is read-only: the drone API calls that act (or write the log) are refused. */
  private acting(fn: string): void {
    if (this.evaluating) throw new RuntimeErr(`eval is read-only: ${fn}() ${fn === "log" ? "writes to the log" : "changes the world"}`, "Unsupported");
  }

  /** A frozen {kind, dx, dy} script object, one per distinct entry, shared by every
   *  drone of the runtime (so `===` on two sense() entries for the same thing is true). */
  private senseEntry(kind: string, dx: number, dy: number, name?: string): unknown {
    const key = name === undefined ? `${kind} ${dx} ${dy}` : `${kind} ${dx} ${dy} ${name}`;
    let o = this.shared.senses.get(key);
    if (o === undefined) {
      const e = newObject();
      e.kind = kind;
      e.dx = dx;
      e.dy = dy;
      if (name !== undefined) e.name = name;
      o = Object.freeze(e);
      this.shared.senses.set(key, o);
    }
    return o;
  }

  private frozenHostData(v: unknown): unknown {
    if (v === null || typeof v !== "object") return v;
    let p = this.shared.plans.get(v);
    if (p === undefined) {
      p = frozenCopy(v);
      this.shared.plans.set(v, p);
    }
    return p;
  }

  // ---------------------------------------------------------------- NativeCtx

  charge(n: number): void {
    this.extra += n;
  }

  /** Charge `bytes` about to be created (not yet reachable) against the cap. */
  alloc(bytes: number): void {
    this.allocated += bytes;
    if (this.allocated > this.allocLimit) this.collect(bytes);
  }

  get memoryCap(): number {
    return this.cap;
  }

  fail(message: string, kind: ErrKind = "TypeError"): never {
    throw new RuntimeErr(message, kind);
  }

  callArgs(): string[] | null {
    const f = this.nativeFrame;
    if (!f || f.proto.code[this.nativeAt] !== O.CALLN) return null;
    const d = f.proto.desc[this.nativeAt];
    return d === undefined ? null : d.split("\0");
  }

  /** Measure live memory (plus `pending` bytes about to be created); throw if over the cap. Deterministic: depends only on the drone's state. */
  private collect(pending: number): void {
    const live = this.measure();
    if (live + pending > this.cap) throw new MemoryErr(`not enough memory: about ${live + pending} bytes in use, the limit is ${this.cap}`);
    this.lastLive = live;
    this.allocated = pending;
    this.allocLimit = Math.max(1024, this.cap - live);
  }

  /** Approximate bytes held by values reachable from globals, the stack and frames. Iterative: any depth. */
  private measure(): number {
    const seen = new Set<object>();
    let total = 8 * this.sp + 64 * this.frames.length;
    const todo: unknown[] = [];
    for (const g of this.globals) todo.push(g);
    for (let i = 0; i < this.sp; i++) todo.push(this.s[i]);
    for (const f of this.frames) todo.push(f.closure);
    while (todo.length) {
      const v = todo.pop();
      if (typeof v === "string") {
        total += 16 + v.length;
        continue;
      }
      if (v === null || typeof v !== "object") continue;
      if (seen.has(v) || Object.isFrozen(v)) continue; // frozen: shared host data (plan, broadcasts)
      seen.add(v);
      if (v instanceof Box) {
        total += 16;
        todo.push(v.v);
      } else if (v instanceof Closure) {
        if (v[PROTO].prelude) continue;
        total += 32 + 8 * v[UPVALS].length;
        for (const b of v[UPVALS]) todo.push(b);
      } else if (v instanceof Fn) {
        continue;
      } else if (Array.isArray(v)) {
        total += 32 + 8 * v.length;
        for (const x of v) todo.push(x);
      } else {
        const keys = Object.keys(v);
        total += 32 + 16 * keys.length;
        for (const k of keys) {
          total += 16 + k.length;
          todo.push((v as Record<string, unknown>)[k]);
        }
      }
    }
    return total;
  }

  // ---------------------------------------------------------------- DroneVM

  /** The engine hands plan() data here, before load(). */
  loadPlan(plan: DroneValue): void {
    this.planData = this.frozenHostData(plan);
  }

  /** Compile, then run the setup phase to the end (no debugger). */
  load(source: string, chunkName: string): LoadResult {
    const c = this.compile(source, chunkName);
    if (!c.ok) return c;
    const r = this.setup();
    if (r.status === "ok") return { ok: true };
    if (r.status === "error" || r.status === "memory") return { ok: false, error: r.error };
    return { ok: false, error: { message: "drone VM is dead", line: null } };
  }

  /** Compile the script; no drone code runs. setup() then runs the top level and init(). */
  compile(source: string, chunkName: string): LoadResult {
    if (this.disposed || this.dead) return { ok: false, error: { message: "drone VM is not usable", line: null } };
    this.chunk = chunkName;
    // Keyed by the level's api too: the same source can load in one level and not in another.
    const api = this.opts.api;
    const key = api === undefined ? source : `${[...api].sort().join(",")}\0${source}`;
    let prog = this.shared.programs.get(key);
    if (prog === undefined) {
      try {
        prog = compileProgram(source, { api });
      } catch (e) {
        if (!(e instanceof CompileError)) throw e;
        prog = e;
      }
      this.shared.programs.set(key, prog);
    }
    if (prog instanceof CompileError) {
      return { ok: false, error: { message: `${chunkName}:${prog.line}: ${prog.message} (column ${prog.column})`, line: prog.line } };
    }
    this.program = prog;
    this.source = source;
    this.evalPrograms.clear();
    this.setupConsts = null;
    this.globals = new Array<unknown>(prog.globals.length).fill(TDZ);
    this.stepFn = null;
    this.setupPhase = "top";
    return { ok: true };
  }

  /** Run (or resume) the setup phase: the top level, then init() if defined, each
   *  with a full instruction budget. Pauses at breakpoints and step commands like
   *  step(). Running out of budget, or a script without step(), is an "error". */
  setup(): StepResult {
    if (this.disposed || this.dead) return { status: "dead" };
    const prog = this.program;
    if (!prog || this.setupPhase === "done") return { status: "ok", instructions: 0 };
    const budget = Math.max(1, Math.floor(this.opts.limits.instructionBudget));
    if (this.midStep === "paused") this.skipLine = true;
    else this.beginSetupPhase(budget);
    this.inStep = true;
    this.inSetup = true;
    this.updateDbg();
    let r = this.exec();
    while (r.status === "ok") {
      if (this.setupPhase === "top") {
        const gi = prog.globals.indexOf("step");
        const step = gi >= 0 ? this.globals[gi] : undefined;
        if (!(step instanceof Closure)) {
          r = { status: "error", instructions: r.instructions, error: { message: `${this.chunk}: define \`function step() { ... }\`: every drone runs it once per tick`, line: null } };
          break;
        }
        const ii = prog.globals.indexOf("init");
        const bad = [step, ii >= 0 ? this.globals[ii] : undefined].find((fn): fn is Closure => fn instanceof Closure && fn[PROTO].minArgs > 0);
        if (bad) {
          const p = bad[PROTO];
          const message = `${this.chunk}:${p.line}: \`${p.name}()\` is called with no arguments, so it can't have parameters (${p.params}): remove them, or give them defaults`;
          r = { status: "error", instructions: r.instructions, error: { message, line: p.line } };
          break;
        }
        this.stepFn = step;
        if (this.globals[ii] instanceof Closure) {
          this.setupPhase = "init";
          this.beginSetupPhase(budget);
          r = this.exec();
          continue;
        }
      }
      this.setupPhase = "done";
      this.recordSetupConsts();
      break;
    }
    this.inStep = false;
    this.inSetup = false;
    this.updateDbg();
    if (r.status === "budget" || r.status === "suspended") {
      return { status: "error", instructions: r.instructions, error: { message: `${this.chunk}:${r.line ?? "?"}: the top level used up the whole instruction budget`, line: r.line } };
    }
    return r;
  }

  private beginSetupPhase(budget: number): void {
    const prog = this.program!;
    const fn = this.setupPhase === "init" ? (this.globals[prog.globals.indexOf("init")] as Closure) : new Closure(prog.main, []);
    this.begin(fn);
    this.left = budget;
  }

  private begin(fn: Closure): void {
    this.s[0] = fn;
    this.sp = 1;
    this.frames = [];
    this.stopDepth = 0;
    this.skipLine = false; // a fresh call: a resume flag left from a pause that ran on without the debugger is stale
    this.sp = this.enter(fn, 0, 0, O.CALL_DISCARD);
  }

  private reset(): void {
    this.frames = [];
    this.sp = 0;
    this.midStep = "no";
    this.skipLine = false;
  }

  step(): StepResult {
    if (this.disposed || this.dead) return { status: "dead" };
    if (!this.stepFn) return { status: "error", instructions: 0, error: { message: `${this.chunk}: no step() function`, line: null } };
    const budget = Math.max(1, Math.floor(this.opts.limits.instructionBudget));
    if (this.midStep === "no") {
      this.begin(this.stepFn);
      this.left = budget;
    } else if (this.midStep === "suspended") {
      this.left = budget;
    } else {
      this.skipLine = true; // resume after a debugger pause: don't pause on the same line again
    }
    this.inStep = true;
    this.updateDbg();
    const r = this.exec();
    this.inStep = false;
    this.updateDbg();
    return r;
  }

  /** run() with the StepResult mapping and error handling. */
  private exec(): StepResult {
    const budget = Math.max(1, Math.floor(this.opts.limits.instructionBudget));
    let code: number;
    setStringLimit(Math.max(this.cap, 1024));
    try {
      code = this.run();
    } catch (e) {
      const used = budget - Math.max(0, this.left);
      const line = this.currentLine();
      if (e instanceof MemoryErr || e instanceof MemoryLimitErr) {
        this.dead = true;
        this.lastErrorKind = "Memory";
        this.reset();
        const msg = e instanceof MemoryErr ? e.message : `not enough memory: ${e.message} would pass the limit of ${this.cap} bytes`;
        return { status: "memory", instructions: used, error: { message: `${this.chunk}:${line ?? "?"}: ${msg}`, line } };
      }
      let message: string;
      let kind: ErrKind = "TypeError";
      if (e instanceof RuntimeErr) {
        message = e.message;
        kind = e.kind;
      } else if (e instanceof HostError) {
        message = e.message;
        kind = "Host";
      } else if (e instanceof TypeError && this.readOnlyWrite()) message = READ_ONLY;
      else if (e instanceof RangeError && /call stack/i.test(e.message)) {
        message = "too much recursion";
        kind = "RangeError";
      } else message = `internal engine error: ${e instanceof Error ? e.message : String(e)}`;
      this.lastErrorKind = kind;
      this.reset();
      return { status: "error", instructions: used, error: { message: `${this.chunk}:${line ?? "?"}: ${message}`, line } };
    }
    const used = budget - this.left;
    if (code === R_DONE) {
      this.midStep = "no";
      return { status: "ok", instructions: used };
    }
    if (code === R_PAUSED) {
      this.midStep = "paused";
      return { status: "paused", instructions: used, line: this.pauseLine, depth: this.pauseDepth, reason: this.pauseReason };
    }
    // budget
    const line = this.currentLine();
    if (this.opts.limits.budgetMode === "yield" && this.inStep && !this.inSetup) {
      this.midStep = "suspended";
      return { status: "suspended", instructions: used, line };
    }
    this.reset();
    return { status: "budget", instructions: used, line };
  }

  private readOnlyWrite(): boolean {
    const f = this.frames[this.frames.length - 1];
    if (!f) return false;
    const op = f.proto.code[f.pc];
    return op === O.SETP || op === O.SETE || op === O.CALLM || op === O.CALLMV;
  }

  /** Source line of the innermost user (non-prelude) frame. */
  private currentLine(): number | null {
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const f = this.frames[i]!;
      if (f.proto.prelude) continue;
      const pc = i === this.frames.length - 1 ? f.pc : f.pc - 1;
      return f.proto.lines[pc] || null;
    }
    return null;
  }

  private updateDbg(): void {
    this.dbgOn = this.inStep && (this.bpCount > 0 || this.stepMode !== MODE_NONE);
  }

  setLinePause(on: boolean): void {
    this.setStepMode(on ? "into" : "none");
  }

  setStepMode(mode: StepMode): void {
    this.stepMode = MODES[mode] ?? MODE_NONE;
    this.stepDepth = this.midStep !== "no" ? this.frames.length : 1;
    this.updateDbg();
  }

  setBreakpoints(lines: readonly number[]): void {
    this.bp.fill(0);
    this.bpCount = 0;
    for (const l of lines) {
      if (Number.isInteger(l) && l > 0 && l < BP_LINES && !this.bp[l]) {
        this.bp[l] = 1;
        this.bpCount++;
      }
    }
    this.updateDbg();
  }

  getCallStack(): StackFrame[] {
    if (this.midStep === "no") return [];
    const out: StackFrame[] = [];
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const f = this.frames[i]!;
      if (f.proto.prelude) out.push({ frame: out.length, name: f.proto.name, what: "C", line: -1 });
      else out.push({ frame: out.length, name: f.proto.name, what: "JS", line: f.proto.lines[i === this.frames.length - 1 ? f.pc : f.pc - 1] || -1 });
    }
    return out;
  }

  getLocals(): LocalVar[] {
    if (this.midStep === "no") return [];
    const out: LocalVar[] = [];
    let frameNo = 0;
    for (let i = this.frames.length - 1; i >= 0; i--, frameNo++) {
      const f = this.frames[i]!;
      if (f.proto.prelude) continue;
      const pc = i === this.frames.length - 1 ? f.pc : f.pc - 1;
      for (const l of f.proto.locals) {
        if (pc < l.start || pc >= l.end) continue;
        let v = this.s[f.base + l.slot];
        if (l.boxed) {
          if (!(v instanceof Box)) continue;
          v = v.v;
        }
        if (v === TDZ) continue;
        out.push({ frame: frameNo, name: l.name, value: toView(v), kind: "local" });
      }
      const ups = f.closure[UPVALS];
      f.proto.upvalNames.forEach((name, k) => {
        const v = ups[k]?.v;
        if (v !== TDZ) out.push({ frame: frameNo, name, value: toView(v), kind: "upvalue" });
      });
    }
    return out;
  }

  inspectGlobals(): { [name: string]: DroneValue } {
    const out: { [name: string]: DroneValue } = {};
    const p = this.program;
    if (!p) return out;
    p.globals.forEach((name, i) => {
      const v = this.globals[i];
      if (v === TDZ || v instanceof Fn) return;
      out[name] = toView(v);
    });
    return out;
  }

  // ---------------------------------------------------------------- debugger: constants and eval

  /** "Unchanged since setup" for the inspector's Constants group: a top-level `const` whose
   *  value is what it was when setup ended (a primitive or plan() data as itself, an array or
   *  object by its contents). A const object the script fills in later is not a constant. */
  private recordSetupConsts(): void {
    const p = this.program;
    if (!p) return;
    const m = new Map<number, { v: unknown; print?: string | null }>();
    p.globals.forEach((_, i) => {
      const v = this.globals[i];
      if (p.globalKinds[i] !== "const" || v === TDZ || v instanceof Fn) return;
      m.set(i, v !== null && typeof v === "object" && !Object.isFrozen(v) ? { v, print: contentsPrint(v) } : { v });
    });
    this.setupConsts = m;
  }

  constantGlobals(): string[] {
    const p = this.program;
    const m = this.setupConsts;
    if (!p || !m) return [];
    const out: string[] = [];
    for (const [i, rec] of m) {
      const v = this.globals[i];
      if (rec.print === undefined ? Object.is(v, rec.v) : rec.print !== null && contentsPrint(v) === rec.print) out.push(p.globals[i]!);
    }
    return out;
  }

  /** Evaluate `expr` as this drone, paused: in the scope of the innermost frame of the
   *  player's code. Read-only by construction: the drone's whole state is snapshotted first
   *  and restored after, whatever the expression did; drone API calls that act are refused
   *  (acting()); host reads (pos(), neighbors()...) don't change the world; the engine is
   *  not told about call sites. Its own budget (EVAL_BUDGET); every failure is its result. */
  evaluate(expr: string): EvalResult {
    if (this.disposed || this.dead || !this.program) return { ok: false, error: "this drone doesn't run" };
    if (this.inStep || this.evaluating || this.midStep !== "paused") return { ok: false, error: "eval works while this drone is paused" };
    const src = expr.trim().replace(/;$/, "");
    if (!src) return { ok: false, error: "type an expression" };
    const bad = evalExpressionError(src);
    if (bad) return { ok: false, error: bad };
    // the paused frame's scope: its upvalues, then its locals in scope (inner blocks last, so they win)
    const scope = new Map<string, unknown>();
    const unset = new Set<string>(); // the frame's locals not in scope at the paused line (not declared yet, or another block's)
    let fi = this.frames.length - 1;
    while (fi >= 0 && this.frames[fi]!.proto.prelude) fi--;
    const f = this.frames[fi];
    if (f) {
      f.proto.upvalNames.forEach((name, k) => {
        const v = f.closure[UPVALS][k]?.v;
        if (v !== TDZ) scope.set(name, v);
      });
      const pc = fi === this.frames.length - 1 ? f.pc : f.pc - 1;
      for (const l of f.proto.locals) {
        if (pc < l.start || pc >= l.end) {
          unset.add(l.name);
          continue;
        }
        let v = this.s[f.base + l.slot];
        if (l.boxed) v = v instanceof Box ? v.v : TDZ;
        scope.delete(l.name);
        if (v === TDZ) unset.add(l.name);
        else scope.set(l.name, v);
      }
    }
    const names = [...scope.keys()];
    const prog = this.evalProgram(src, names);
    const fail = (error: string): EvalResult => {
      const name = /^`([\w$]+)` is not defined/.exec(error)?.[1];
      return { ok: false, error: name !== undefined && unset.has(name) && !scope.has(name) ? `\`${name}\` has no value here: its declaration hasn't run yet, or it is in another block` : error };
    };
    if (prog instanceof CompileError) return fail(prog.message);
    const proto = prog.protos.filter((p) => p.name === EVAL_FN).at(-1);
    const main = this.program;
    if (!proto || prog.globals.length !== main.globals.length + 1 || main.globals.some((g, i) => prog.globals[i] !== g)) return { ok: false, error: "can't evaluate that here" };

    const before = this.snapshot();
    const keep = { extra: this.extra, kind: this.lastErrorKind, result: this.result, sp: this.sp };
    let out: EvalResult;
    this.evaluating = true;
    this.program = prog; // a superset of the script's: same globals and function indexes, plus the eval's
    try {
      const fn = new Closure(proto, []);
      const fp = this.sp;
      const s = this.s;
      while (s.length < fp + names.length + 1) s.push(undefined);
      s[fp] = fn;
      names.forEach((n, i) => (s[fp + 1 + i] = scope.get(n)));
      this.stopDepth = this.frames.length;
      this.sp = this.enter(fn, fp, names.length, O.CALL_USE);
      this.left = EVAL_BUDGET;
      this.extra = 0;
      setStringLimit(Math.max(this.cap, 1024));
      const code = this.run();
      if (code === R_DONE) {
        const value = toView(this.result);
        this.result = keep.result;
        this.sp = keep.sp;
        out = { ok: true, value, ...(sameState(before, this.snapshot()) ? {} : { undone: true as const }) };
      } else out = { ok: false, error: `eval used up its ${EVAL_BUDGET.toLocaleString("en-US")} instructions` };
    } catch (e) {
      if (e instanceof MemoryErr) out = { ok: false, error: `eval ran out of memory: ${e.message}` };
      else if (e instanceof MemoryLimitErr) out = { ok: false, error: `eval ran out of memory: ${e.message}` };
      else if (e instanceof RuntimeErr || e instanceof HostError) out = fail(e.message);
      else if (e instanceof TypeError && this.readOnlyWrite()) out = { ok: false, error: READ_ONLY };
      else if (e instanceof RangeError && /call stack/i.test(e.message)) out = { ok: false, error: "too much recursion" };
      else out = { ok: false, error: `internal engine error: ${e instanceof Error ? e.message : String(e)}` };
    } finally {
      this.evaluating = false;
      this.program = main;
      this.restore(before);
      this.extra = keep.extra;
      this.lastErrorKind = keep.kind;
    }
    return out;
  }

  /** The script plus `const EVAL_FN = (names) => (expr)` as its last statement: compiled last,
   *  so the script's globals and functions keep their indexes. Cached per VM. */
  private evalProgram(src: string, names: string[]): Program | CompileError {
    const key = `${names.join(",")}\0${src}`;
    let p = this.evalPrograms.get(key);
    if (p === undefined) {
      try {
        p = compileProgram(`${this.source}\nconst ${EVAL_FN} = (${names.join(", ")}) => (\n${src}\n);\n`, { api: this.opts.api });
      } catch (e) {
        if (!(e instanceof CompileError)) throw e;
        p = e;
      }
      if (this.evalPrograms.size >= 32) this.evalPrograms.clear();
      this.evalPrograms.set(key, p);
    }
    return p;
  }

  /** The raw value of a global (tests, the fuzzer): script values, not inspector views. */
  globalValue(name: string): unknown {
    const i = this.program ? this.program.globals.indexOf(name) : -1;
    const v = i >= 0 ? this.globals[i] : undefined;
    return v === TDZ ? undefined : v;
  }

  memoryUsed(): number {
    if (this.disposed) return 0;
    return this.measure();
  }

  dispose(): void {
    this.disposed = true;
    this.frames = [];
    this.globals = [];
    this.s = [];
  }

  /** The current line while paused or suspended (for tests). */
  get line(): number | null {
    return this.currentLine();
  }

  // ---------------------------------------------------------------- snapshot and restore

  /** The full drone state (heap, stack, frames, globals, counters, RNG, debugger settings) as plain data. Only between VM calls. */
  snapshot(): DroneSnapshot {
    const index = new Map<unknown, number>();
    const heap: SnapHeap[] = [];
    const todo: [unknown, number][] = [];
    let bytes = 256;
    const ref = (v: unknown): SnapValue => {
      if (v === TDZ || (v !== null && typeof v === "object")) {
        let i = index.get(v);
        if (i === undefined) {
          i = heap.length;
          heap.push({ t: "z" });
          index.set(v, i);
          todo.push([v, i]);
        }
        bytes += 16;
        return { r: i };
      }
      if (typeof v === "string") bytes += 16 + v.length;
      else bytes += 8;
      return v as SnapValue;
    };
    const stack: SnapValue[] = [];
    for (let i = 0; i < this.sp; i++) stack.push(ref(this.s[i]));
    const frames = this.frames.map((f) => ({ closure: ref(f.closure), pc: f.pc, base: f.base, want: f.want }));
    const globals = this.globals.map(ref);
    const stepFn = ref(this.stepFn ?? undefined);
    const result = ref(this.result);
    while (todo.length) {
      const [v, i] = todo.pop()!;
      bytes += 32;
      let e: SnapHeap;
      if (v === TDZ) e = { t: "z" };
      else if (Object.isFrozen(v)) e = { t: "x", x: v };
      else if (v instanceof Box) e = { t: "b", v: ref(v.v) };
      else if (v instanceof Closure) {
        const p = v[PROTO];
        e = { t: "c", p: p.prelude ? preludeKey(v) : p.index, u: v[UPVALS].map(ref) };
      } else if (v instanceof NativeFn) e = { t: "n", id: v[NATIVE_ID] };
      else if (v instanceof MethodFn) e = { t: "m", on: v[METHOD_ON], name: v.name };
      else if (Array.isArray(v)) e = { t: "a", v: v.map(ref) };
      else {
        const k = Object.keys(v as object);
        e = { t: "o", k, v: k.map((key) => ref((v as Record<string, unknown>)[key])) };
      }
      heap[i] = e;
    }
    const r = this.rng as unknown as { s0: number; s1: number; s2: number; s3: number };
    const bps: number[] = [];
    for (let l = 1; l < BP_LINES; l++) if (this.bp[l]) bps.push(l);
    return {
      version: 1,
      heap,
      stack,
      frames,
      globals,
      stepFn,
      result,
      vm: {
        midStep: this.midStep,
        setup: this.setupPhase,
        left: this.left,
        stopDepth: this.stopDepth,
        allocated: this.allocated,
        allocLimit: this.allocLimit,
        lastLive: this.lastLive,
        dead: this.dead,
        skipLine: this.skipLine,
        pauseLine: this.pauseLine,
        pauseDepth: this.pauseDepth,
        pauseReason: this.pauseReason,
        stepMode: MODE_NAMES[this.stepMode]!,
        stepDepth: this.stepDepth,
        breakpoints: bps,
        rng: [r.s0, r.s1, r.s2, r.s3],
      },
      byteLength: bytes,
    };
  }

  /** Put the drone back into the state of `snap` (taken from this VM, with the same program loaded). */
  restore(snap: DroneSnapshot): void {
    if (snap.version !== 1) throw new Error("JsDroneVM.restore: unknown snapshot version");
    const prog = this.program;
    const objs: unknown[] = snap.heap.map((e) => {
      switch (e.t) {
        case "a":
          return [];
        case "o":
          return newObject();
        case "x":
          return e.x;
        case "c": {
          const p = typeof e.p === "string" ? PRELUDE.get(e.p)![PROTO] : e.p < 0 ? prog!.main : prog!.protos[e.p]!;
          return new Closure(p, []);
        }
        case "b":
          return new Box(undefined);
        case "n":
          return NATIVE_FNS[e.id];
        case "m":
          return methodFn(e.on, e.name);
        case "z":
          return TDZ;
      }
    });
    const val = (v: SnapValue): unknown => (v !== null && typeof v === "object" ? objs[v.r] : v);
    snap.heap.forEach((e, i) => {
      const o = objs[i];
      if (e.t === "a") for (const x of e.v) (o as unknown[]).push(val(x));
      else if (e.t === "o") e.k.forEach((k, j) => ((o as Record<string, unknown>)[k] = val(e.v[j]!)));
      else if (e.t === "c") for (const u of e.u) (o as Closure)[UPVALS].push(val(u) as Box);
      else if (e.t === "b") (o as Box).v = val(e.v);
    });
    const frames: Frame[] = snap.frames.map((f) => {
      const c = val(f.closure) as Closure;
      return { proto: c[PROTO], closure: c, pc: f.pc, base: f.base, want: f.want ?? 0 };
    });
    let need = Math.max(256, snap.stack.length);
    for (const f of frames) need = Math.max(need, f.base + f.proto.nslots + f.proto.maxStack);
    const s = new Array<unknown>(need).fill(undefined);
    snap.stack.forEach((v, i) => (s[i] = val(v)));
    this.s = s;
    this.sp = snap.stack.length;
    this.frames = frames;
    this.globals = snap.globals.map(val);
    this.stepFn = (val(snap.stepFn) as Closure | undefined) ?? null;
    this.result = val(snap.result);
    const m = snap.vm;
    this.midStep = m.midStep;
    this.setupPhase = m.setup ?? "done";
    this.inStep = false;
    this.inSetup = false;
    this.left = m.left;
    this.extra = 0;
    this.stopDepth = m.stopDepth;
    this.allocated = m.allocated;
    this.allocLimit = m.allocLimit;
    this.lastLive = m.lastLive;
    this.dead = m.dead;
    this.skipLine = m.skipLine;
    this.pauseLine = m.pauseLine;
    this.pauseDepth = m.pauseDepth;
    this.pauseReason = m.pauseReason;
    this.stepMode = MODES[m.stepMode];
    this.stepDepth = m.stepDepth;
    this.setBreakpoints(m.breakpoints);
    this.rng = new Xoshiro128ss(m.rng[0], m.rng[1], m.rng[2], m.rng[3]);
    this.nativeFrame = null;
    this.updateDbg();
  }

  // ---------------------------------------------------------------- calls

  /** Push a frame for `fn` whose callee slot is s[fp] and args s[fp+1 .. fp+argc]; `mode` is what the
   *  caller does with the result (O.CALL_USE / DISCARD / PASS). Returns the new sp. */
  private enter(fn: Closure, fp: number, argc: number, mode: number): number {
    if (this.frames.length >= MAX_FRAMES) throw new RuntimeErr(`too much recursion: more than ${MAX_FRAMES} nested calls`, "RangeError");
    const p = fn[PROTO];
    if (argc < p.minArgs) this.tooFewArgs(p, argc);
    const caller = this.frames[this.frames.length - 1];
    const want = mode === O.CALL_USE ? 1 : mode === O.CALL_PASS && caller ? caller.want : 0;
    const base = fp + 1;
    const s = this.s;
    const need = base + Math.max(p.nslots, argc) + p.maxStack;
    while (s.length < need) s.push(undefined);
    if (p.rest) {
      const r = p.nparams - 1;
      const n = Math.max(0, argc - r);
      this.alloc(arrBytes(n));
      s[base + r] = n > 0 ? s.slice(base + r, base + argc) : [];
      for (let i = argc; i < r; i++) s[base + i] = undefined;
    } else for (let i = argc; i < p.nparams; i++) s[base + i] = undefined;
    this.frames.push({ proto: p, closure: fn, pc: 0, base, want });
    return base + p.nslots;
  }

  /** The array method whose callback `f` (a prelude frame) is calling: "map". */
  private static preludeMethod(f: Frame): string {
    return f.proto.name.replace(/^Array\./, "");
  }

  private tooFewArgs(p: FuncProto, argc: number): never {
    const caller = this.frames[this.frames.length - 1];
    const n = p.minArgs;
    const atLeast = p.rest || p.minArgs < p.nparams ? "at least " : "";
    const args = `${atLeast}${n} argument${n === 1 ? "" : "s"} (${p.params})`;
    if (caller?.proto.prelude) throw new RuntimeErr(`the function given to \`${JsDroneVM.preludeMethod(caller)}()\` expects ${args}, but \`${JsDroneVM.preludeMethod(caller)}()\` passes ${argc}`);
    const name = p.name === "(anonymous)" ? "this function" : `\`${p.name}\``;
    throw new RuntimeErr(`${name} expects ${args} but got ${argc}`);
  }

  /** `callee` ended without `return value`, and its caller uses the result. Reported at the call. */
  private noReturn(callee: Frame): never {
    this.frames.pop();
    const caller = this.frames[this.frames.length - 1]!;
    caller.pc -= 1; // currentLine(): the call's own line
    const p = callee.proto;
    if (caller.proto.prelude) {
      const m = JsDroneVM.preludeMethod(caller);
      throw new RuntimeErr(`the function given to \`${m}()\` didn't return a value: ${CALLBACK_RETURNS[m] ?? "add a `return`"}`);
    }
    const name = p.name === "(anonymous)" ? "this function" : `\`${p.name}()\``;
    throw new RuntimeErr(`${name} didn't return a value, but its result is used here: end it with \`return ...\`, or call it on its own line if you don't need a result`);
  }

  private makeClosure(p: FuncProto, f: Frame): Closure {
    const caps = p.captures;
    const ups: Box[] = new Array(caps.length >> 1);
    for (let i = 0; i < caps.length; i += 2) {
      ups[i >> 1] = caps[i] === 0 ? (this.s[f.base + caps[i + 1]!] as Box) : f.closure[UPVALS][caps[i + 1]!]!;
    }
    return new Closure(p, ups);
  }

  /** Expand the array on top of the stack into arguments (spread calls). Returns the new sp; the count is in this.spreadN. */
  private spreadN = 0;
  private spreadArgs(sp: number): number {
    const s = this.s;
    const a = s[--sp] as unknown[];
    const n = a.length;
    if (n > MAX_SPREAD_ARGS) throw new RuntimeErr(`too many arguments in a spread call: ${n} (at most ${MAX_SPREAD_ARGS})`, "RangeError");
    while (s.length < sp + n + 8) s.push(undefined);
    for (let i = 0; i < n; i++) s[sp + i] = a[i];
    this.spreadN = n;
    this.extra += n;
    return sp + n;
  }

  // ---------------------------------------------------------------- slow paths

  private desc(f: Frame, at: number): string {
    return f.proto.desc[at] ?? "value";
  }

  private refuseBuiltin(proto: object, key: string, what: string, names: readonly string[]): void {
    if (key in proto) {
      const hint = suggest(key, names);
      throw new RuntimeErr(`${what} have no \`${key}\` here${hint ? `; did you mean \`${hint}\`?` : ""} (available: ${names.join(", ")})`, "Unsupported");
    }
  }

  /** [pattern, source] of a destructuring step (desc "pattern\0source"), or null. */
  private patParts(f: Frame, at: number): [string, string] | null {
    const d = f.proto.desc[at];
    const i = d === undefined ? -1 : d.indexOf("\0");
    return i < 0 ? null : [d!.slice(0, i), d!.slice(i + 1)];
  }

  /** The source text of what a destructuring step takes apart. */
  private patSource(f: Frame, at: number): string {
    const p = this.patParts(f, at);
    return p ? p[1] || "the value" : this.desc(f, at);
  }

  /** obj[key] for every case the fast paths don't take. A missing property or index is an error,
   *  unless the read is soft (`??`, `?.`, `typeof`, a destructuring default): then it is undefined. */
  private getSlow(o: unknown, k: unknown, f: Frame, at: number, soft: boolean): unknown {
    if (o === undefined || o === null) throw new RuntimeErr(`cannot read \`${typeof k === "string" || typeof k === "number" ? k : "property"}\` of ${o} (\`${this.patSource(f, at)}\` is ${o})`);
    const key = toKey(k);
    switch (typeof o) {
      case "string": {
        if (key === "length") return o.length;
        const i = arrayIndex(key);
        if (i >= 0 && i < o.length) return o[i];
        if (typeof key === "string" && i < 0) {
          if (STRING_METHODS.has(key)) return methodFn("string", key);
          this.refuseBuiltin(String.prototype, key, "strings", STRING_METHOD_NAMES);
        }
        if (soft) return undefined;
        if (typeof key === "number" || i >= 0) this.badIndex(o, key, f, at);
        return this.noProp(o, key, f, at, STRING_METHOD_NAMES);
      }
      case "number":
        if (typeof key === "string") {
          if (NUMBER_METHODS.has(key)) return methodFn("number", key);
          this.refuseBuiltin(Number.prototype, key, "numbers", NUMBER_METHOD_NAMES);
        }
        return soft ? undefined : this.noProp(o, key, f, at, NUMBER_METHOD_NAMES);
      case "boolean":
        if (key === "toString") return methodFn("boolean", key);
        if (typeof key === "string") this.refuseBuiltin(Boolean.prototype, key, "booleans", ["toString"]);
        return soft ? undefined : this.noProp(o, key, f, at, ["toString"]);
      case "object":
        break;
      default:
        return undefined;
    }
    if (key === "__proto__") throw new RuntimeErr("`__proto__` is not supported", "Unsupported");
    if (Array.isArray(o)) {
      const i = arrayIndex(key);
      if (i >= 0 && i < o.length) return o[i];
      if (!soft && (k === null || k === undefined || typeof k === "boolean")) throw new RuntimeErr(`index ${k} of \`${this.desc(f, at)}\` is not a number`);
      if (key === "length") return o.length;
      if (typeof key === "string" && i < 0) {
        if (Object.prototype.hasOwnProperty.call(o, key)) return (o as unknown as Record<string, unknown>)[key]; // x, y of pos()
        if (ARRAY_METHOD_SET.has(key)) return methodFn("array", key);
        this.refuseBuiltin(Array.prototype, key, "arrays", ARRAY_METHOD_NAMES);
      }
      if (soft) return undefined;
      if (typeof key === "number" || i >= 0) this.badIndex(o, key, f, at);
      return this.noProp(o, key, f, at, [...namedKeys(o), "length", ...ARRAY_METHOD_NAMES]);
    }
    const sk = String(key);
    if (o instanceof Fn) {
      if (sk === "name") return o.name;
      if (sk in Function.prototype || sk === "length" || sk === "prototype") throw new RuntimeErr(`functions have no \`${sk}\` here`, "Unsupported");
      return soft ? undefined : this.noProp(o, key, f, at, ["name"]);
    }
    if (Object.prototype.hasOwnProperty.call(o, sk)) {
      const v = (o as Record<string, unknown>)[sk];
      if (typeof v === "function") throw new RuntimeErr(`\`${sk}\` is not supported on objects`, "Unsupported");
      return v;
    }
    if (sk === "hasOwnProperty") return methodFn("object", sk);
    if (OBJECT_PROTO_NAMES.has(sk)) throw new RuntimeErr(`\`${this.desc(f, at)}.${sk}\` is not supported: objects here have only their own fields (and \`hasOwnProperty\`)`, "Unsupported");
    return soft ? undefined : this.noProp(o, key, f, at, Object.keys(o));
  }

  /** A property that isn't there (not an element index). */
  private noProp(o: unknown, key: string | number, f: Frame, at: number, names: readonly string[]): never {
    const k = String(key);
    const pat = this.patParts(f, at);
    if (pat) {
      const keys = isScriptObject(o) || Array.isArray(o) ? Object.keys(o as object) : [];
      throw new RuntimeErr(`cannot destructure ${pat[1] ? `\`${pat[1]}\` ` : ""}into \`${pat[0]}\`: it has no property \`${k}\` (${hasList(keys)}). If it may be missing, give it a default: \`{ ${k} = 0 }\``);
    }
    const what = this.desc(f, at);
    const hint = suggest(k, names);
    const typo = hint ? `; did you mean \`${hint}\`?` : "";
    const keyText = /^[A-Za-z_$][\w$]*$/.test(k) ? `.${k}` : `[${JSON.stringify(k)}]`;
    const maybe = hint ? "" : `. If it may be missing, write \`${what}${keyText} ?? fallback\``;
    if (isScriptObject(o)) throw new RuntimeErr(`\`${what}\` has no property \`${k}\`${typo} (${hasList(Object.keys(o))})${maybe}`);
    if (Array.isArray(o)) {
      const named = namedKeys(o);
      const has = named.length ? `it has: ${named.join(", ")}, and elements 0 to ${o.length - 1}` : "arrays have numbered elements, `length` and methods";
      throw new RuntimeErr(`\`${what}\` has no property \`${k}\`${typo} (${has})`);
    }
    throw new RuntimeErr(`\`${what}\` is ${describeType(o)}: it has no property \`${k}\`${typo}`);
  }

  /** An element index that isn't there: past the end, negative, or not a whole number. */
  private badIndex(o: string | unknown[], key: string | number, f: Frame, at: number): never {
    const n = Number(key);
    const len = o.length;
    const pat = this.patParts(f, at);
    if (pat) {
      throw new RuntimeErr(`cannot destructure ${pat[1] ? `\`${pat[1]}\` ` : ""}into \`${pat[0]}\`: it has ${len === 0 ? "no elements" : len === 1 ? "only 1 element" : `only ${len} elements`}. If some may be missing, give them defaults, e.g. \`[a, b = 0]\``);
    }
    const what = this.desc(f, at);
    const range = len === 0 ? "it is empty" : `length ${len}`;
    if (!Number.isInteger(n)) throw new RuntimeErr(`index ${key} of \`${what}\` is not a whole number (${range})`);
    if (n < 0) throw new RuntimeErr(`index ${n} of \`${what}\` is before the start: indexes count from 0${len ? `; for the last element use \`${what}.at(-1)\` or \`${what}[${what}.length - 1]\`` : ""}`);
    throw new RuntimeErr(`index ${n} is past the end of \`${what}\` (${range})${len ? `: indexes run from 0 to ${len - 1}` : ""}`);
  }

  /**
   * An operator met an operand of the wrong type (docs/jsvm.md, "Numbers"); desc is
   * "whole\0left\0right". `kind`: arithmetic (also unary `-`/`+`, `++`/`--`), `+`,
   * or a comparison (`<` `<=` `>` `>=`). For a unary operator `b` is a number.
   */
  private badOperands(f: Frame, at: number, a: unknown, b: unknown, kind: "arith" | "add" | "compare"): never {
    if (f.proto.prelude && f.proto.name === "Array.sort") {
      // the prelude's `+f(x, y)` on a comparator's answer
      throw new RuntimeErr(`the function given to \`sort()\` must return a number (negative: first argument first, positive: second first, 0: keep their order), but it returned ${describeType(a)}: e.g. \`(a, b) => a - b\``);
    }
    const parts = (f.proto.desc[at] ?? "").split("\0");
    const whole = parts[0] || "this expression";
    if (kind === "compare" && ((typeof a === "string" && typeof b === "number") || (typeof a === "number" && typeof b === "string"))) {
      const s = (typeof a === "string" ? parts[1] : parts[2]) || "the string";
      throw new RuntimeErr(`\`${whole}\` compares a string with a number: convert the string first, e.g. \`Number(${s})\`, or compare two strings`);
    }
    const ok = (v: unknown): boolean => typeof v === "number" || (kind === "compare" && typeof v === "string");
    const left = !ok(a);
    const v = left ? a : b;
    const name = (left ? parts[1] : parts[2]) || "a value";
    if (v === undefined) {
      if (name === "undefined") throw new RuntimeErr(`\`${whole}\` uses undefined, ${kind === "compare" ? "which can't be compared" : "and arithmetic on undefined gives NaN"}`);
      if (kind === "compare") throw new RuntimeErr(`\`${name}\` is undefined in \`${whole}\`, so it can't be compared. If it may be missing, check \`${name} !== undefined\` first`);
      throw new RuntimeErr(`\`${name}\` is undefined in \`${whole}\` (arithmetic on undefined gives NaN). If it may be missing, give it a default: \`(${name} ?? 0)\``);
    }
    const type = describeType(v);
    const need = kind === "compare" ? "comparisons need two numbers or two strings" : kind === "add" ? "`+` adds two numbers, or joins text when one side is a string" : "arithmetic needs numbers";
    if ((v === null || typeof v === "boolean") && name === String(v)) throw new RuntimeErr(`\`${whole}\` uses ${name}, but ${need}`);
    let hint = "";
    if (typeof v === "string") hint = `: convert it first, e.g. \`Number(${name})\``;
    else if (v === null) hint = `. If it may be null, check for that first, or give it a default: \`(${name} ?? 0)\``;
    else if (typeof v === "boolean") hint = `: for 1 or 0, write \`(${name} ? 1 : 0)\``;
    else if (Array.isArray(v)) hint = `: use an element (\`${name}[0]\`) or its length (\`${name}.length\`)`;
    else if (v instanceof Fn) hint = `: did you mean to call it, \`${name}()\`?`;
    else if (isScriptObject(v)) hint = `: use one of its fields (${hasList(Object.keys(v))})`;
    throw new RuntimeErr(`\`${name}\` is ${type} in \`${whole}\`, but ${need}${hint}`);
  }

  /**
   * `===` / `!==` (or a `switch` case) met two different objects: an error if they have
   * the same contents, which `===` would quietly call different (docs/jsvm.md, "Comparing
   * contents"). The walk is charged like same(). desc is "whole\0left\0right" ("switch" as
   * the whole for a case).
   */
  private identityCheck(a: object, b: object, f: Frame, at: number): void {
    if (!sameContents(this, a, b)) return;
    const [whole, l, r] = (f.proto.desc[at] ?? "").split("\0");
    const what = Array.isArray(a) ? "arrays" : "objects";
    const named = !!l && !!r && !l.endsWith("...") && !r.endsWith("...");
    const call = named ? `same(${l}, ${r})` : "same(a, b)";
    if (whole === "switch") {
      throw new RuntimeErr(`\`switch\` compares with \`===\`, which compares identity: ${named ? `\`${l}\` and the case \`${r}\`` : "the value and this case"} are different ${what} with the same contents. Use \`if (${call})\` to compare contents.`);
    }
    const op = f.proto.code[at] === O.SEQ || f.proto.code[at] === O.JSEQ ? "===" : "!==";
    throw new RuntimeErr(`\`${op}\` compares identity: ${named ? `\`${l}\` and \`${r}\`` : "these"} are different ${what} with the same contents. Use \`${op === "===" ? "" : "!"}${call}\` to compare contents.`);
  }

  /** An arithmetic operand (unary operators, `++`/`--`, the left of SUBI/MULI/MODI): numbers only. */
  private num(a: unknown, f: Frame, at: number): number {
    if (typeof a !== "number") this.badOperands(f, at, a, 0, "arith");
    return a as number;
  }

  private setSlow(o: unknown, k: unknown, v: unknown, f: Frame, at: number): void {
    if (o === undefined || o === null) {
      throw new RuntimeErr(`cannot set \`${typeof k === "string" || typeof k === "number" ? k : "property"}\` of ${o} (\`${this.desc(f, at)}\` is ${o})`);
    }
    if (typeof o !== "object") throw new RuntimeErr(`cannot set a field on ${describeType(o)} (\`${this.desc(f, at)}\`)`);
    if (o instanceof Fn) throw new RuntimeErr("functions have no fields to set", "Unsupported");
    const key = toKey(k);
    if (key === "__proto__") throw new RuntimeErr("`__proto__` is not supported", "Unsupported");
    if (Object.isFrozen(o)) throw new RuntimeErr(READ_ONLY);
    if (Array.isArray(o)) {
      if (key === "length") {
        if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > o.length) throw new RuntimeErr("an array's length can only be made shorter", "Unsupported");
        o.length = v;
        return;
      }
      const i = arrayIndex(key);
      if (i < 0) throw new RuntimeErr(`arrays have numbered elements only: \`${String(key)}\` is not a valid index`, "Unsupported");
      if (i > o.length + 1024) throw new RuntimeErr(`index ${i} is too far past the end of the array (length ${o.length})`, "Unsupported");
      if (i >= o.length) {
        this.alloc(8 * (i + 1 - o.length));
        while (o.length < i) o.push(undefined); // no holes: the gap reads as undefined, as it would in JS
      }
      o[i] = v;
      return;
    }
    this.alloc(16);
    (o as Record<string, unknown>)[String(key)] = v;
  }

  /** `k in o`. */
  private hasProp(k: unknown, o: unknown, f: Frame, at: number): boolean {
    if (o === null || typeof o !== "object") throw new RuntimeErr(`\`in\` needs an object on its right, but \`${(f.proto.desc[at] ?? "").split("\0")[2] || "the value"}\` is ${describeType(o)}`);
    const key = toKey(k);
    if (Array.isArray(o)) return key in o;
    const sk = String(key);
    if (o instanceof Fn) return sk === "name" || sk === "length" || sk === "prototype" || sk in Function.prototype;
    return Object.prototype.hasOwnProperty.call(o, sk) || sk in Object.prototype;
  }

  /** `+` off the fast path: a string on either side joins text (as JS does); otherwise both must be numbers. */
  private add(a: unknown, b: unknown, f: Frame, at: number): unknown {
    if (typeof a === "string" || typeof b === "string") {
      const sa = toStr(a),
        sb = toStr(b);
      this.alloc(strBytes(sa.length + sb.length));
      return sa + sb;
    }
    if (typeof a !== "number" || typeof b !== "number") this.badOperands(f, at, a, b, "add");
    return (a as number) + (b as number);
  }

  private arith(op: number, a: unknown, b: unknown, f: Frame, at: number): number {
    if (typeof a !== "number" || typeof b !== "number") this.badOperands(f, at, a, b, "arith");
    const x = a as number,
      y = b as number;
    switch (op) {
      case O.SUB:
        return x - y;
      case O.MUL:
        return x * y;
      case O.DIV:
        return x / y;
      case O.MOD:
        return x % y;
      default:
        return pow(x, y);
    }
  }

  /** <, <=, >, >= off the fast path: two strings compare by code units; anything but two numbers or two strings is an error. */
  private compare(op: number, a: unknown, b: unknown, f: Frame, at: number): boolean {
    if (!((typeof a === "string" && typeof b === "string") || (typeof a === "number" && typeof b === "number"))) this.badOperands(f, at, a, b, "compare");
    const x = a as number,
      y = b as number;
    switch (op) {
      case O.LT:
        return x < y;
      case O.LE:
        return x <= y;
      case O.GT:
        return x > y;
      default:
        return x >= y;
    }
  }

  /** Method call on s[op], arguments s[op+1 .. sp). Returns the new sp; if this.mEnter is set, the caller enters it (callee slot op). */
  private callMethod(f: Frame, at: number, name: string, argc: number, sp: number): number {
    this.mEnter = null;
    const s = this.s;
    const op = sp - argc - 1;
    const o = s[op];
    this.nativeFrame = f;
    this.nativeAt = at;
    if (Array.isArray(o)) {
      const nat = ARRAY_NATIVE.get(name);
      if (nat) {
        s[op] = nat(this, o, op + 1, argc);
        return op + 1;
      }
      if (name === "sort" && (argc === 0 || s[op + 1] === undefined)) {
        s[op] = defaultSort(this, o);
        return op + 1;
      }
      const key = name === "reduce" && argc === 1 ? "reduce1" : name;
      const fn = name === "reduce1" ? undefined : PRELUDE.get(key);
      if (!fn) {
        const hint = suggest(name, ARRAY_METHOD_NAMES);
        throw new RuntimeErr(`arrays have no method \`${name}\`${hint ? `; did you mean \`${hint}\`?` : ""} (available: ${ARRAY_METHOD_NAMES.join(", ")})`, Array.prototype.hasOwnProperty(name) ? "Unsupported" : "TypeError");
      }
      if (argc === 0 || !(s[op + 1] instanceof Fn)) throw new RuntimeErr(`\`${name}()\` needs a function, e.g. \`${this.desc(f, at)}.${name}((x) => ...)\``);
      if (key === "reduce1" && o.length === 0) throw new RuntimeErr("`reduce()` of an empty array needs a starting value: `reduce(fn, start)`");
      if (key === "sort" && Object.isFrozen(o)) throw new RuntimeErr("this array is read-only: it comes from plan(), pos() or a neighbour's broadcast; copy it first (`[...arr]`) to sort it");
      // [arr, args...] -> [helper, arr, args...]
      while (s.length < sp + 2) s.push(undefined);
      for (let k = sp; k > op; k--) s[k] = s[k - 1];
      s[op] = fn;
      this.mEnter = fn;
      return sp + 1;
    }
    switch (typeof o) {
      case "string": {
        const m = STRING_METHODS.get(name);
        if (!m) {
          const hint = suggest(name, STRING_METHOD_NAMES);
          throw new RuntimeErr(`strings have no method \`${name}\`${hint ? `; did you mean \`${hint}\`?` : ""} (available: ${STRING_METHOD_NAMES.join(", ")})`, name in String.prototype ? "Unsupported" : "TypeError");
        }
        s[op] = m(this, o, op + 1, argc);
        return op + 1;
      }
      case "number": {
        const m = NUMBER_METHODS.get(name);
        if (!m) throw new RuntimeErr(`numbers have no method \`${name}\` (available: ${NUMBER_METHOD_NAMES.join(", ")})`, name in Number.prototype ? "Unsupported" : "TypeError");
        s[op] = m(this, o, op + 1, argc);
        return op + 1;
      }
      case "boolean": {
        const m = BOOLEAN_METHODS.get(name);
        if (!m) throw new RuntimeErr(`booleans have no method \`${name}\``, name in Boolean.prototype ? "Unsupported" : "TypeError");
        s[op] = m(this, o);
        return op + 1;
      }
    }
    if (o !== null && typeof o === "object" && !(o instanceof Fn)) {
      const v = Object.prototype.hasOwnProperty.call(o, name) ? (o as Record<string, unknown>)[name] : undefined;
      if (v instanceof Closure) {
        s[op] = v; // [obj, args...] -> [fn, args...]: no `this`
        this.mEnter = v;
        return sp;
      }
      if (v instanceof NativeFn) {
        s[op] = this.callNative(v[NATIVE_ID], f, at, op + 1, argc);
        return op + 1;
      }
      if (v instanceof MethodFn) throw new RuntimeErr(`\`${this.desc(f, at)}.${name}\` holds \`${v.name}\`, a method of ${v[METHOD_ON]}s: call it on one, e.g. \`list.${v.name}(...)\``);
      if (v === undefined && name === "hasOwnProperty") {
        s[op] = hasOwn(o, argc > 0 ? s[op + 1] : undefined);
        return op + 1;
      }
      if (v === undefined && OBJECT_PROTO_NAMES.has(name)) throw new RuntimeErr(`\`${this.desc(f, at)}.${name}()\` is not supported: objects here have only their own fields (and \`hasOwnProperty\`)`, "Unsupported");
      if (v === undefined && !Object.prototype.hasOwnProperty.call(o, name)) {
        const has = Array.isArray(o) ? "" : ` (${hasList(Object.keys(o))})`;
        throw new RuntimeErr(`\`${this.desc(f, at)}\` has no method \`${name}\`${has}`);
      }
      throw new RuntimeErr(`\`${this.desc(f, at)}.${name}\` is not a function (it is ${describeType(typeof v === "function" ? undefined : v)})`);
    }
    if (o instanceof Fn) throw new RuntimeErr(`functions have no method \`${name}\` here (\`call\`, \`apply\` and \`bind\` are not supported)`, "Unsupported");
    throw new RuntimeErr(`cannot call \`${name}\` of ${o} (\`${this.desc(f, at)}\` is ${o})`);
  }

  private callNative(id: number, f: Frame, at: number, base: number, argc: number): unknown {
    this.nativeFrame = f;
    this.nativeAt = at;
    if (NATIVE_HOST[id]) this.api.callSite(NATIVES[id]!.name);
    return NATIVE_IMPLS[id]!(this, base, argc);
  }

  private notCallable(callee: unknown, f: Frame, at: number): never {
    if (callee instanceof MethodFn) throw new RuntimeErr(`\`${this.desc(f, at)}\` is \`${callee.name}\`, a method of ${callee[METHOD_ON]}s: call it on one, e.g. \`list.${callee.name}(...)\``);
    throw new RuntimeErr(`\`${this.desc(f, at)}\` is not a function (it is ${describeType(callee)})`);
  }

  /** Iterable for for...of / spread / array destructuring: arrays as they are, strings as code points. */
  private iterable(v: unknown, f: Frame, at: number, what: string): unknown[] {
    if (Array.isArray(v)) return v;
    if (typeof v === "string") {
      const a = codePoints(v);
      this.alloc(arrBytes(a.length));
      this.extra += a.length;
      return a;
    }
    throw new RuntimeErr(what === "of" ? `\`${this.desc(f, at)}\` is ${describeType(v)}, not an array: \`for ... of\` works on arrays and strings (use \`Object.keys(obj)\` for an object's keys)` : what === "destructure" ? `cannot destructure \`${this.patSource(f, at)}\`: it is ${describeType(v)}, not an array` : `cannot spread \`${this.desc(f, at)}\`: it is ${describeType(v)}, not an array or a string`);
  }

  // ---------------------------------------------------------------- the interpreter loop

  // Case labels are numeric literals (opcode names in comments) so the switch
  // compiles to a jump table; jsvm.test.ts checks them against opcodes.ts.
  /** Run until the outermost call returns (R_DONE), the budget runs out (R_BUDGET) or the debugger pauses (R_PAUSED). */
  private run(): number {
    const frames = this.frames;
    let s = this.s;
    let f = frames[frames.length - 1]!;
    let code = f.proto.code;
    let consts = f.proto.consts;
    let pc = f.pc;
    let base = f.base;
    let sp = this.sp;
    let left = this.left;
    let at = pc;
    try {
      for (;;) {
        if (left <= 0) {
          f.pc = pc;
          this.sp = sp;
          this.left = 0;
          return R_BUDGET;
        }
        left--;
        at = pc;
        switch (code[pc++]) {
          case 0: // NOP
            break;
          case 1: // CONST
            s[sp++] = consts[code[pc++]!];
            break;
          case 2: // UNDEF
            s[sp++] = undefined;
            break;
          case 3: // NULL
            s[sp++] = null;
            break;
          case 4: // TRUE
            s[sp++] = true;
            break;
          case 5: // FALSE
            s[sp++] = false;
            break;
          case 6: // INT
            s[sp++] = code[pc++];
            break;
          case 7: // POP
            sp--;
            break;
          case 8: // DUP
            s[sp] = s[sp - 1];
            sp++;
            break;
          case 9: // DUP2
            s[sp] = s[sp - 2];
            s[sp + 1] = s[sp - 1];
            sp += 2;
            break;
          case 10: // LOAD
            s[sp++] = s[base + code[pc++]!];
            break;
          case 11: // STORE
            s[base + code[pc++]!] = s[--sp];
            break;
          case 12: // SET
            s[base + code[pc++]!] = s[sp - 1];
            break;
          case 13: { // LOADB
            const v = (s[base + code[pc++]!] as Box).v;
            if (v === TDZ) throw new RuntimeErr(`\`${this.slotName(f, code[pc - 1]!, at)}\` is used before its declaration`, "ReferenceError");
            s[sp++] = v;
            break;
          }
          case 14: // STOREB (also initialises a boxed declaration: no TDZ check)
            (s[base + code[pc++]!] as Box).v = s[--sp];
            break;
          case 15: // SETB
            (s[base + code[pc++]!] as Box).v = s[sp - 1];
            break;
          case 16: // NEWBOX
            s[base + code[pc++]!] = new Box(TDZ);
            break;
          case 17: { // WRAPBOX
            const i = base + code[pc++]!;
            s[i] = new Box(s[i]);
            break;
          }
          case 18: { // COPYBOX
            const i = base + code[pc++]!;
            s[i] = new Box((s[i] as Box).v);
            break;
          }
          case 19: { // LOADU
            const i = code[pc++]!;
            const v = f.closure[UPVALS][i]!.v;
            if (v === TDZ) throw new RuntimeErr(`\`${f.proto.upvalNames[i]}\` is used before its declaration`, "ReferenceError");
            s[sp++] = v;
            break;
          }
          case 20: // STOREU
          case 21: { // SETU
            const i = code[pc++]!;
            const bx = f.closure[UPVALS][i]!;
            if (bx.v === TDZ) throw new RuntimeErr(`\`${f.proto.upvalNames[i]}\` is used before its declaration`, "ReferenceError");
            bx.v = code[at] === 20 /* STOREU */ ? s[--sp] : s[sp - 1];
            break;
          }
          case 22: { // LOADG
            const g = code[pc++]!;
            const v = this.globals[g];
            if (v === TDZ) throw new RuntimeErr(`\`${this.program!.globals[g]}\` is used before its declaration`, "ReferenceError");
            s[sp++] = v;
            break;
          }
          case 23: // STOREG
          case 24: { // SETG
            const g = code[pc++]!;
            if (this.globals[g] === TDZ) throw new RuntimeErr(`\`${this.program!.globals[g]}\` is used before its declaration`, "ReferenceError");
            this.globals[g] = code[at] === 23 /* STOREG */ ? s[--sp] : s[sp - 1];
            break;
          }
          case 25: // DEFG
            this.globals[code[pc++]!] = s[--sp];
            break;
          case 26: // UNDEFREF
            throw new RuntimeErr(consts[code[pc++]!] as string, "ReferenceError");
          case 27: // LOADBI
            s[sp++] = NATIVE_FNS[code[pc++]!];
            break;
          case 28: // GETP
          case 97: { // GETPS
            const o = s[sp - 1];
            const k = consts[code[pc++]!] as string;
            if (typeof o === "object" && o !== null) {
              const v = (o as Record<string, unknown>)[k];
              if (v !== undefined && typeof v !== "function") {
                s[sp - 1] = v;
                break;
              }
            }
            this.sp = sp;
            s[sp - 1] = this.getSlow(o, k, f, at, code[at] === 97 /* GETPS */);
            break;
          }
          case 29: // GETLP
          case 98: { // GETLPS
            const o = s[base + code[pc++]!];
            const k = consts[code[pc++]!] as string;
            if (typeof o === "object" && o !== null) {
              const v = (o as Record<string, unknown>)[k];
              if (v !== undefined && typeof v !== "function") {
                s[sp++] = v;
                break;
              }
            }
            this.sp = sp;
            s[sp++] = this.getSlow(o, k, f, at, code[at] === 98 /* GETLPS */);
            break;
          }
          case 30: // GETE
          case 99: { // GETES
            const k = s[--sp];
            const o = s[sp - 1];
            if (typeof k === "number") {
              if (Array.isArray(o) || typeof o === "string") {
                const v = o[k];
                if (v !== undefined) {
                  s[sp - 1] = v;
                  break;
                }
              }
            } else if (typeof k === "string" && typeof o === "object" && o !== null && !Array.isArray(o)) {
              const v = (o as Record<string, unknown>)[k];
              if (v !== undefined && typeof v !== "function" && k !== "__proto__") {
                s[sp - 1] = v;
                break;
              }
            }
            this.sp = sp;
            s[sp - 1] = this.getSlow(o, k, f, at, code[at] === 99 /* GETES */);
            break;
          }
          case 31: { // SETP
            const v = s[--sp];
            const o = s[sp - 1];
            const k = consts[code[pc++]!] as string;
            this.sp = sp;
            f.pc = at;
            if (typeof o === "object" && o !== null && !Array.isArray(o) && !(o instanceof Fn)) {
              if ((this.allocated += 16) > this.allocLimit) this.collect(0);
              (o as Record<string, unknown>)[k] = v;
            } else this.setSlow(o, k, v, f, at);
            s[sp - 1] = v;
            break;
          }
          case 32: { // SETE
            const v = s[--sp];
            const k = s[--sp];
            const o = s[sp - 1];
            this.sp = sp;
            f.pc = at;
            if (typeof k === "number" && Array.isArray(o) && Number.isInteger(k) && k >= 0 && k < o.length) o[k] = v;
            else this.setSlow(o, k, v, f, at);
            s[sp - 1] = v;
            break;
          }
          case 33: { // ADD
            const b = s[--sp];
            const a = s[sp - 1];
            if (typeof a === "number" && typeof b === "number") s[sp - 1] = a + b;
            else if (typeof a === "string" && typeof b === "string") {
              const r = a + b;
              this.sp = sp;
              if ((this.allocated += 16 + r.length) > this.allocLimit) this.collect(16 + r.length);
              s[sp - 1] = r;
            } else {
              this.sp = sp;
              s[sp - 1] = this.add(a, b, f, at);
            }
            break;
          }
          case 34: // SUB
          case 35: // MUL
          case 36: // DIV
          case 37: { // MOD
            const b = s[--sp];
            const a = s[sp - 1];
            if (typeof a === "number" && typeof b === "number") {
              const op = code[at];
              s[sp - 1] = op === 34 /* SUB */ ? a - b : op === 35 /* MUL */ ? a * b : op === 36 /* DIV */ ? a / b : a % b;
            } else s[sp - 1] = this.arith(code[at]!, a, b, f, at);
            break;
          }
          case 38: // LT
          case 39: // LE
          case 40: // GT
          case 41: { // GE
            const b = s[--sp];
            const a = s[sp - 1];
            if (typeof a === "number" && typeof b === "number") {
              const op = code[at];
              s[sp - 1] = op === 38 /* LT */ ? a < b : op === 39 /* LE */ ? a <= b : op === 40 /* GT */ ? a > b : a >= b;
            } else s[sp - 1] = this.compare(code[at]!, a, b, f, at);
            break;
          }
          case 42: // SEQ
          case 43: { // SNE
            const b = s[--sp];
            const a = s[sp - 1];
            if (a !== b && typeof a === "object" && typeof b === "object" && a !== null && b !== null) {
              this.identityCheck(a, b, f, at);
              left -= this.extra;
              this.extra = 0;
            }
            s[sp - 1] = code[at] === 42 /* SEQ */ ? a === b : a !== b;
            break;
          }
          case 44: { // NEG
            const a = s[sp - 1];
            s[sp - 1] = typeof a === "number" ? -a : -this.num(a, f, at);
            break;
          }
          case 45: { // POS
            const a = s[sp - 1];
            s[sp - 1] = typeof a === "number" ? a : this.num(a, f, at);
            break;
          }
          case 46: // NOT
            s[sp - 1] = !s[sp - 1];
            break;
          case 47: // TYPEOF
            s[sp - 1] = typeOf(s[sp - 1]);
            break;
          case 48: { // INC
            const a = s[sp - 1];
            s[sp - 1] = (typeof a === "number" ? a : this.num(a, f, at)) + 1;
            break;
          }
          case 49: { // DEC
            const a = s[sp - 1];
            s[sp - 1] = (typeof a === "number" ? a : this.num(a, f, at)) - 1;
            break;
          }
          case 50: { // INCL
            const i = base + code[pc++]!;
            const a = s[i];
            s[i] = (typeof a === "number" ? a : this.num(a, f, at)) + code[pc++]!;
            break;
          }
          case 51: // JMP
            pc = code[pc]!;
            break;
          case 52: // JF
            if (s[--sp]) pc++;
            else pc = code[pc]!;
            break;
          case 53: // JT
            if (s[--sp]) pc = code[pc]!;
            else pc++;
            break;
          case 54: // JFK
            if (s[sp - 1]) {
              sp--;
              pc++;
            } else pc = code[pc]!;
            break;
          case 55: // JTK
            if (s[sp - 1]) pc = code[pc]!;
            else {
              sp--;
              pc++;
            }
            break;
          case 56: { // JNNK
            const v = s[sp - 1];
            if (v !== undefined && v !== null) pc = code[pc]!;
            else {
              sp--;
              pc++;
            }
            break;
          }
          case 57: { // CALL
            const w = code[pc++]!;
            const argc = w & 0xffff;
            const fp = sp - argc - 1;
            const callee = s[fp];
            if (callee instanceof Closure) {
              f.pc = pc;
              this.sp = sp;
              sp = this.enter(callee, fp, argc, w >>> 16);
              s = this.s;
              f = frames[frames.length - 1]!;
              code = f.proto.code;
              consts = f.proto.consts;
              pc = 0;
              base = f.base;
            } else if (callee instanceof NativeFn) {
              f.pc = at;
              this.sp = sp;
              s[fp] = this.callNative(callee[NATIVE_ID], f, at, fp + 1, argc);
              sp = fp + 1;
              if (this.extra) {
                left -= this.extra;
                this.extra = 0;
              }
            } else {
              f.pc = at;
              this.notCallable(callee, f, at);
            }
            break;
          }
          case 58: { // CALLM
            const name = consts[code[pc++]!] as string;
            const w = code[pc++]!;
            const argc = w & 0xffff;
            f.pc = at;
            this.sp = sp;
            const o = s[sp - argc - 1];
            if (name === "push" && argc === 1 && Array.isArray(o)) {
              // the hot one, inline (a frozen array throws a TypeError: the read-only message)
              if ((this.allocated += 8) > this.allocLimit) this.collect(8);
              s[sp - 2] = o.push(s[sp - 1]);
              sp--;
              break;
            }
            sp = this.callMethod(f, at, name, argc, sp);
            if (this.extra) {
              left -= this.extra;
              this.extra = 0;
            }
            const fn = this.mEnter;
            if (fn) {
              f.pc = pc;
              const fp = sp - (fn[PROTO].prelude ? argc + 2 : argc + 1);
              sp = this.enter(fn, fp, sp - fp - 1, w >>> 16);
              s = this.s;
              f = frames[frames.length - 1]!;
              code = f.proto.code;
              consts = f.proto.consts;
              pc = 0;
              base = f.base;
            }
            break;
          }
          case 59: { // CALLN
            const id = code[pc++]!;
            const argc = code[pc++]!;
            const b = sp - argc;
            f.pc = at;
            this.sp = sp;
            s[b] = this.callNative(id, f, at, b, argc);
            sp = b + 1;
            if (this.extra) {
              left -= this.extra;
              this.extra = 0;
            }
            break;
          }
          case 60: // RET
          case 61: { // RETU
            let v: unknown;
            if (code[at] === 60 /* RET */) v = s[sp - 1];
            else if (f.want) this.noReturn(f);
            frames.pop();
            const fb = f.base;
            if (frames.length === this.stopDepth) {
              this.result = v;
              this.sp = 0;
              this.left = left;
              return R_DONE;
            }
            s[fb - 1] = v;
            sp = fb;
            f = frames[frames.length - 1]!;
            code = f.proto.code;
            consts = f.proto.consts;
            pc = f.pc;
            base = f.base;
            break;
          }
          case 62: { // ARR
            const n = code[pc++]!;
            const a = s.slice(sp - n, sp);
            sp -= n;
            s[sp++] = a;
            this.sp = sp;
            f.pc = at;
            if ((this.allocated += 32 + 8 * n) > this.allocLimit) this.collect(0);
            break;
          }
          case 63: { // OBJ
            const keys = consts[code[pc++]!] as string[];
            const n = code[pc++]!;
            const o = newObject();
            const b = sp - n;
            for (let i = 0; i < n; i++) o[keys[i]!] = s[b + i];
            sp = b;
            s[sp++] = o;
            this.sp = sp;
            f.pc = at;
            if ((this.allocated += 32 + 16 * n) > this.allocLimit) this.collect(0);
            break;
          }
          case 64: { // CLOSURE
            const p = this.program!.protos[code[pc++]!]!;
            s[sp++] = this.makeClosure(p, f);
            this.sp = sp;
            f.pc = at;
            if ((this.allocated += 32 + 4 * p.captures.length) > this.allocLimit) this.collect(0);
            break;
          }
          case 65: { // FOROF_INIT
            const v = s[sp - 1];
            if (!Array.isArray(v)) {
              f.pc = at;
              this.sp = sp;
              s[sp - 1] = this.iterable(v, f, at, "of");
              left -= this.extra;
              this.extra = 0;
            }
            break;
          }
          case 66: { // FOROF
            const i = base + code[pc]!;
            const arr = s[i] as unknown[];
            const k = s[i + 1] as number;
            if (k < arr.length) {
              s[sp++] = arr[k];
              s[i + 1] = k + 1;
              pc += 2;
            } else pc = code[pc + 1]!;
            break;
          }
          case 67: { // TEMPLATE
            const n = code[pc++]!;
            f.pc = at;
            this.sp = sp;
            let out = "";
            for (let i = sp - n; i < sp; i++) {
              const v = s[i];
              out += typeof v === "string" ? v : toStr(v);
            }
            sp -= n;
            s[sp++] = out;
            this.sp = sp;
            if ((this.allocated += 16 + out.length) > this.allocLimit) this.collect(0);
            break;
          }
          case 68: { // LINE
            left++; // statement boundaries are free
            const line = code[pc++]!;
            if (this.dbgOn) {
              if (this.skipLine) this.skipLine = false;
              else {
                const depth = frames.length;
                const mode = this.stepMode;
                let reason: "step" | "breakpoint" | null = null;
                // not inside a callback written on the breakpoint's own line: that line's statement is the enclosing one
                if (this.bp[line] && line !== f.proto.inlineLine) reason = "breakpoint";
                else if (mode === MODE_INTO || (mode === MODE_OVER && depth <= this.stepDepth) || (mode === MODE_OUT && depth < this.stepDepth)) reason = "step";
                if (reason) {
                  f.pc = at;
                  this.sp = sp;
                  this.left = left;
                  this.pauseLine = line;
                  this.pauseDepth = depth;
                  this.pauseReason = reason;
                  return R_PAUSED;
                }
              }
            }
            break;
          }
          case 69: { // UNPACK
            const n = code[pc++]!;
            let a = s[--sp];
            if (!Array.isArray(a)) {
              f.pc = at;
              this.sp = sp + 1;
              a = this.iterable(a, f, at, "destructure");
              left -= this.extra;
              this.extra = 0;
            }
            if ((a as unknown[]).length < n) {
              f.pc = at;
              this.sp = sp;
              this.badIndex(a as unknown[], n - 1, f, at);
            }
            for (let i = 0; i < n; i++) s[sp++] = (a as unknown[])[i];
            break;
          }
          case 70: { // UNPACKO
            const keys = consts[code[pc++]!] as string[];
            const n = code[pc++]!;
            const o = s[--sp];
            f.pc = at;
            this.sp = sp;
            if (o === undefined || o === null) throw new RuntimeErr(`cannot destructure \`${this.patSource(f, at)}\`: it is ${o}`);
            const plain = typeof o === "object" && !Array.isArray(o) && !(o instanceof Fn);
            for (let i = 0; i < n; i++) {
              const k = keys[i]!;
              const v = plain ? (o as Record<string, unknown>)[k] : undefined;
              s[sp++] = v !== undefined && typeof v !== "function" ? v : this.getSlow(o, k, f, at, false);
            }
            break;
          }
          case 71: // JLT
          case 72: // JLE
          case 73: // JGT
          case 74: { // JGE
            const b = s[--sp];
            const a = s[--sp];
            const op = code[at];
            let r: boolean;
            if (typeof a === "number" && typeof b === "number") r = op === 71 /* JLT */ ? a < b : op === 72 /* JLE */ ? a <= b : op === 73 /* JGT */ ? a > b : a >= b;
            else {
              f.pc = at;
              r = this.compare(op === 71 /* JLT */ ? O.LT : op === 72 /* JLE */ ? O.LE : op === 73 /* JGT */ ? O.GT : O.GE, a, b, f, at);
            }
            if (r) pc++;
            else pc = code[pc]!;
            break;
          }
          case 75: { // JSEQ
            const b = s[--sp];
            const a = s[--sp];
            if (a === b) pc++;
            else {
              if (typeof a === "object" && typeof b === "object" && a !== null && b !== null) {
                this.identityCheck(a, b, f, at);
                left -= this.extra;
                this.extra = 0;
              }
              pc = code[pc]!;
            }
            break;
          }
          case 76: { // JSNE
            const b = s[--sp];
            const a = s[--sp];
            if (a !== b) {
              if (typeof a === "object" && typeof b === "object" && a !== null && b !== null) {
                this.identityCheck(a, b, f, at);
                left -= this.extra;
                this.extra = 0;
              }
              pc++;
            } else pc = code[pc]!;
            break;
          }
          case 77: { // ADDI
            const a = s[sp - 1];
            const n = code[pc++]!;
            if (typeof a === "number") s[sp - 1] = a + n;
            else {
              this.sp = sp;
              f.pc = at;
              s[sp - 1] = this.add(a, n, f, at);
            }
            break;
          }
          case 78: { // SUBI
            const a = s[sp - 1];
            s[sp - 1] = (typeof a === "number" ? a : this.num(a, f, at)) - code[pc++]!;
            break;
          }
          case 79: { // MULI
            const a = s[sp - 1];
            s[sp - 1] = (typeof a === "number" ? a : this.num(a, f, at)) * code[pc++]!;
            break;
          }
          case 80: { // MODI
            const a = s[sp - 1];
            s[sp - 1] = (typeof a === "number" ? a : this.num(a, f, at)) % code[pc++]!;
            break;
          }
          case 81: { // ADDL
            const v = s[--sp];
            const i = base + code[pc++]!;
            const a = s[i];
            if (typeof a === "number" && typeof v === "number") s[i] = a + v;
            else {
              this.sp = sp;
              f.pc = at;
              s[i] = this.add(a, v, f, at);
            }
            break;
          }
          case 82: { // FOROFL
            const i = base + code[pc]!;
            const arr = s[i] as unknown[];
            const k = s[i + 1] as number;
            if (k < arr.length) {
              s[base + code[pc + 2]!] = arr[k];
              s[i + 1] = k + 1;
              pc += 3;
            } else pc = code[pc + 1]!;
            break;
          }
          case 83: { // POW
            const b = s[--sp];
            const a = s[sp - 1];
            f.pc = at;
            this.sp = sp;
            if (typeof a !== "number" || typeof b !== "number") this.badOperands(f, at, a, b, "arith");
            s[sp - 1] = pow(a as number, b as number);
            break;
          }
          case 84: { // IN
            const o = s[--sp];
            f.pc = at;
            this.sp = sp;
            s[sp - 1] = this.hasProp(s[sp - 1], o, f, at);
            break;
          }
          case 85: { // JNIL
            const v = s[sp - 1];
            if (v === undefined || v === null) {
              sp -= code[pc + 1]!;
              s[sp - 1] = undefined;
              pc = code[pc]!;
            } else pc += 2;
            break;
          }
          case 86: { // APPEND
            const v = s[--sp];
            (s[sp - 1] as unknown[]).push(v);
            this.sp = sp;
            f.pc = at;
            if ((this.allocated += 8) > this.allocLimit) this.collect(0);
            break;
          }
          case 87: { // SPREADA
            const it = s[--sp];
            f.pc = at;
            this.sp = sp + 1;
            const src = this.iterable(it, f, at, "spread");
            this.alloc(8 * src.length);
            const dst = s[sp - 1] as unknown[];
            for (let i = 0; i < src.length; i++) dst.push(src[i]);
            left -= this.extra + src.length;
            this.extra = 0;
            break;
          }
          case 88: { // OBJSPREAD
            const src = s[--sp];
            f.pc = at;
            this.sp = sp + 1;
            const keys = spreadKeys(src);
            this.alloc(16 * keys.length);
            const o = s[sp - 1] as Record<string, unknown>;
            for (const k of keys) {
              if (k === "__proto__") throw new RuntimeErr("`__proto__` is not supported", "Unsupported");
              o[k] = typeof src === "string" ? src[Number(k)] : (src as Record<string, unknown>)[k];
            }
            left -= keys.length;
            break;
          }
          case 89: { // OBJSET
            const v = s[--sp];
            (s[sp - 1] as Record<string, unknown>)[consts[code[pc++]!] as string] = v;
            this.sp = sp;
            f.pc = at;
            if ((this.allocated += 16) > this.allocLimit) this.collect(0);
            break;
          }
          case 90: { // CALLV
            const mode = code[pc++]!;
            f.pc = at;
            this.sp = sp;
            sp = this.spreadArgs(sp);
            const argc = this.spreadN;
            left -= this.extra;
            this.extra = 0;
            const fp = sp - argc - 1;
            const callee = s[fp];
            if (callee instanceof Closure) {
              f.pc = pc;
              this.sp = sp;
              sp = this.enter(callee, fp, argc, mode);
              s = this.s;
              f = frames[frames.length - 1]!;
              code = f.proto.code;
              consts = f.proto.consts;
              pc = 0;
              base = f.base;
            } else if (callee instanceof NativeFn) {
              this.sp = sp;
              s[fp] = this.callNative(callee[NATIVE_ID], f, at, fp + 1, argc);
              sp = fp + 1;
              left -= this.extra;
              this.extra = 0;
            } else this.notCallable(callee, f, at);
            break;
          }
          case 91: { // CALLMV
            const name = consts[code[pc++]!] as string;
            const mode = code[pc++]!;
            f.pc = at;
            this.sp = sp;
            sp = this.spreadArgs(sp);
            const argc = this.spreadN;
            this.sp = sp;
            sp = this.callMethod(f, at, name, argc, sp);
            left -= this.extra;
            this.extra = 0;
            const fn = this.mEnter;
            if (fn) {
              f.pc = pc;
              const fp = sp - (fn[PROTO].prelude ? argc + 2 : argc + 1);
              sp = this.enter(fn, fp, sp - fp - 1, mode);
              s = this.s;
              f = frames[frames.length - 1]!;
              code = f.proto.code;
              consts = f.proto.consts;
              pc = 0;
              base = f.base;
            }
            break;
          }
          case 92: { // TOARR
            const v = s[sp - 1];
            if (!Array.isArray(v)) {
              f.pc = at;
              this.sp = sp;
              s[sp - 1] = this.iterable(v, f, at, "destructure");
              left -= this.extra;
              this.extra = 0;
            }
            break;
          }
          case 93: { // OBJCHK
            const v = s[sp - 1];
            if (v === undefined || v === null) {
              f.pc = at;
              throw new RuntimeErr(`cannot destructure \`${this.patSource(f, at)}\`: it is ${v}`);
            }
            break;
          }
          case 94: { // RESTA
            const n = code[pc++]!;
            const a = s[sp - 1] as unknown[];
            const len = Math.max(0, a.length - n);
            this.sp = sp;
            f.pc = at;
            this.alloc(arrBytes(len));
            s[sp - 1] = a.slice(n);
            left -= len;
            break;
          }
          case 95: { // RESTO
            const skip = consts[code[pc++]!] as string[];
            const src = s[sp - 1];
            this.sp = sp;
            f.pc = at;
            const keys = spreadKeys(src).filter((k) => !skip.includes(k));
            this.alloc(32 + 16 * keys.length);
            const o = newObject();
            for (const k of keys) o[k] = typeof src === "string" ? src[Number(k)] : (src as Record<string, unknown>)[k];
            s[sp - 1] = o;
            left -= keys.length;
            break;
          }
          case 96: // JNUNDEF
            if (s[sp - 1] !== undefined) pc = code[pc]!;
            else {
              sp--;
              pc++;
            }
            break;
          default:
            throw new Error(`bad opcode ${code[at]} at ${at}`);
        }
      }
    } catch (e) {
      f.pc = at;
      this.sp = sp;
      this.left = left;
      throw e;
    }
  }

  private slotName(f: Frame, slot: number, at: number): string {
    const l = f.proto.locals.find((x) => x.slot === slot && at < x.end);
    return l?.name ?? "variable";
  }
}

function preludeKey(c: Closure): string {
  for (const [k, v] of PRELUDE) if (v === c) return k;
  throw new Error("snapshot: unknown prelude function");
}

/** Snapshot of every drone VM of a runtime (World checkpoints). */
interface JsRuntimeSnapshot extends RuntimeSnapshot {
  readonly vms: readonly JsDroneVM[];
  readonly drones: readonly DroneSnapshot[];
}

export class JsRuntime implements DroneRuntime {
  private readonly shared: SharedCaches;
  readonly vms: JsDroneVM[] = [];

  constructor(opts: { hostData?: HostDataMode } = {}) {
    this.shared = { programs: new Map(), plans: new WeakMap(), hostData: opts.hostData ?? "share", senses: new Map() };
  }

  createDroneVM(opts: DroneVMOptions): DroneVM {
    const vm = new JsDroneVM({ ...opts, shared: this.shared });
    this.vms.push(vm);
    return vm;
  }

  /** Every drone's state as plain data. Call only between VM calls. */
  snapshot(): RuntimeSnapshot {
    const drones = this.vms.map((vm) => vm.snapshot());
    const snap: JsRuntimeSnapshot = { vms: [...this.vms], drones, byteLength: drones.reduce((n, d) => n + d.byteLength, 0) };
    return snap;
  }

  restore(snapshot: RuntimeSnapshot): void {
    const s = snapshot as JsRuntimeSnapshot;
    if (!Array.isArray(s.drones) || !Array.isArray(s.vms)) throw new Error("JsRuntime.restore: not a snapshot of this runtime");
    if (s.vms.length !== this.vms.length || s.vms.some((vm, i) => vm !== this.vms[i])) throw new Error("JsRuntime.restore: drones were created or disposed since the snapshot");
    this.vms.forEach((vm, i) => vm.restore(s.drones[i]!));
  }
}

export async function loadJsRuntime(): Promise<DroneRuntime> {
  return new JsRuntime();
}
