// The drone JS interpreter: runs bytecode from ./compile with an explicit call
// stack held as data, so execution can stop after any instruction (budget,
// breakpoint, line step) and resume later. Implements DroneVM / LuaRuntime from
// ../vm/types so the engine runs it unchanged.
//
// Values are plain JS values: numbers, strings, booleans, null, undefined,
// arrays and plain objects. Functions are Closure / NativeFn instances whose
// internals sit behind symbol keys, out of reach of string property names.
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
  type LuaErrorInfo,
  type LuaRuntime,
  type LuaValue,
  type RuntimeSnapshot,
  type StackFrame,
  type StepMode,
  type StepResult,
} from "../vm/types";
import { describeType, Fn, NativeFn, NATIVES, type DroneApi, type NativeCtx } from "./builtins";
import { CompileError, compileProgram, suggest, type FuncProto, type Program } from "./compile";
import * as O from "./opcodes";
import { PRELUDE_SOURCE } from "./prelude";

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
}

export class Box {
  constructor(public v: unknown) {}
}

/** Marks a let/const binding that has not been initialised yet (temporal dead zone). */
const TDZ: unique symbol = Symbol("tdz");

interface Frame {
  proto: FuncProto;
  closure: Closure;
  pc: number;
  base: number;
}

class RuntimeErr extends Error {}
class MemoryErr extends Error {}

const MAX_FRAMES = 200;
const BP_LINES = 8192;
const NATIVE_FNS = NATIVES.map((d, i) => new NativeFn(i, d.name));
const NATIVE_IMPLS = NATIVES.map((d) => d.impl);
const NATIVE_HOST = NATIVES.map((d) => !!d.host);

// Callback-taking array methods are bytecode (./prelude), so a breakpoint in a
// callback pauses like anywhere else and their work counts against the budget.
const PRELUDE: Map<string, Closure> = (() => {
  const prog = compileProgram(PRELUDE_SOURCE, { prelude: true });
  const m = new Map<string, Closure>();
  for (const p of prog.protos) {
    const key = p.name;
    p.name = `Array.${key === "reduce1" ? "reduce" : key}`;
    m.set(key, new Closure(p, []));
  }
  return m;
})();
const ARRAY_METHODS = ["push", "pop", "includes", "indexOf", "slice", "join", ...[...PRELUDE.keys()].filter((k) => k !== "reduce1")];

// StepResult codes from run()
const R_DONE = 0,
  R_BUDGET = 1,
  R_PAUSED = 2;

const MODE_NONE = 0,
  MODE_INTO = 1,
  MODE_OVER = 2,
  MODE_OUT = 3;
const MODES: Record<StepMode, number> = { none: MODE_NONE, into: MODE_INTO, over: MODE_OVER, out: MODE_OUT };

function typeOf(v: unknown): string {
  if (v instanceof Fn) return "function";
  return typeof v;
}

function str(v: unknown): string {
  if (v instanceof Fn) return `function ${v.name}`;
  return String(v);
}

/** Deeply frozen copy of host data (plan()): shared by every drone of a runtime. */
function frozenCopy(v: unknown, depth = 0): unknown {
  if (v === null || typeof v !== "object" || depth > 32) return v;
  const out: Record<string, unknown> | unknown[] = Array.isArray(v) ? v.map((x) => frozenCopy(x, depth + 1)) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, frozenCopy(x, depth + 1)]));
  return Object.freeze(out);
}

/** Inspector view of a value (LuaValue: undefined reads as null). */
function toView(v: unknown, depth = 0): LuaValue {
  if (v === undefined || v === null || v === TDZ) return null;
  if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") return v;
  if (v instanceof Fn) return `function ${v.name}()`;
  if (v instanceof Box) return toView(v.v, depth);
  if (depth >= 6) return Array.isArray(v) ? "[...]" : "{...}";
  if (Array.isArray(v)) return v.slice(0, 64).map((x) => toView(x, depth + 1));
  if (typeof v === "object") {
    const out: { [k: string]: LuaValue } = {};
    for (const k of Object.keys(v).slice(0, 64)) out[k] = toView((v as Record<string, unknown>)[k], depth + 1);
    return out;
  }
  return String(v);
}

function containsFunction(v: unknown, depth = 0): boolean {
  if (v === null || typeof v !== "object" || depth > 32) return false;
  if (v instanceof Fn) return true;
  for (const x of Array.isArray(v) ? v : Object.values(v)) if (containsFunction(x, depth + 1)) return true;
  return false;
}

export interface JsVMOptions extends DroneVMOptions {
  /** Shared caches of the runtime. */
  shared?: SharedCaches;
}

interface SharedCaches {
  programs: Map<string, Program | CompileError>;
  plans: WeakMap<object, unknown>;
}

export class JsDroneVM implements DroneVM, NativeCtx {
  // ---- state (all of it plain data: rewind can deep-copy it)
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
  private readonly rng: Xoshiro128ss;
  private readonly shared: SharedCaches;
  private nativeFrame: Frame | null = null;
  private nativeAt = 0;
  readonly api: DroneApi;

  constructor(private readonly opts: JsVMOptions) {
    this.host = opts.host;
    this.drone = opts.drone;
    this.rng = Xoshiro128ss.fromSeed(opts.seed >>> 0);
    this.cap = Math.max(0, Math.floor(opts.limits.memoryCap));
    this.allocLimit = this.cap;
    this.shared = opts.shared ?? { programs: new Map(), plans: new WeakMap() };
    const h = this.host,
      d = this.drone;
    this.api = {
      id: () => h.id(d) - 1,
      pos: () => {
        const [x, y] = h.pos(d);
        return [x, y];
      },
      move: (dx, dy) => h.move(d, dx, dy),
      stop: () => h.stop(d),
      neighbors: () => h.neighbors(d).map((n) => ({ id: n.id - 1, dx: n.dx, dy: n.dy, dist: n.dist, data: n.data })),
      broadcast: (key, value) => {
        if (containsFunction(value)) this.fail("functions cannot be broadcast");
        h.broadcast(d, key, (value === undefined ? null : value) as LuaValue);
      },
      light: (r, g, b) => h.light(d, r, g, b),
      status: (label) => h.status(d, label),
      log: (text) => h.log(d, text),
      plan: () => this.planData,
      random: () => this.rng.nextFloat(),
      callSite: (fn) => {
        const f = this.nativeFrame;
        h.callSite?.(d, f ? f.proto.lines[this.nativeAt]! || null : null, fn);
      },
    };
  }

  // ---------------------------------------------------------------- NativeCtx

  charge(n: number): void {
    this.extra += n;
  }

  alloc(bytes: number): void {
    this.allocated += bytes;
    if (this.allocated > this.allocLimit) this.collect();
  }

  fail(message: string): never {
    throw new RuntimeErr(message);
  }

  /** Measure live memory; throw if over the cap. Deterministic: depends only on the drone's state. */
  private collect(): void {
    const live = this.measure();
    if (live > this.cap) throw new MemoryErr(`not enough memory: about ${live} bytes in use, the limit is ${this.cap}`);
    this.lastLive = live;
    this.allocated = 0;
    this.allocLimit = Math.max(1024, this.cap - live);
  }

  /** Approximate bytes held by values reachable from globals, the stack and frames. */
  private measure(): number {
    const seen = new Set<object>();
    let total = 0;
    const visit = (v: unknown, depth: number): void => {
      if (typeof v === "string") {
        total += 16 + v.length;
        return;
      }
      if (v === null || typeof v !== "object") return;
      if (seen.has(v) || Object.isFrozen(v)) return; // frozen: shared host data (plan, broadcasts)
      seen.add(v);
      if (depth > 4000) return;
      if (v instanceof Box) {
        total += 16;
        visit(v.v, depth + 1);
      } else if (v instanceof Closure) {
        if (v[PROTO].prelude) return;
        total += 32 + 8 * v[UPVALS].length;
        for (const b of v[UPVALS]) visit(b, depth + 1);
      } else if (v instanceof Fn) {
        return;
      } else if (Array.isArray(v)) {
        total += 32 + 8 * v.length;
        for (const x of v) visit(x, depth + 1);
      } else {
        const keys = Object.keys(v);
        total += 32 + 16 * keys.length;
        for (const k of keys) {
          total += 16 + k.length;
          visit((v as Record<string, unknown>)[k], depth + 1);
        }
      }
    };
    for (const g of this.globals) visit(g, 0);
    for (let i = 0; i < this.sp; i++) visit(this.s[i], 0);
    for (const f of this.frames) visit(f.closure, 0);
    total += 8 * this.sp + 64 * this.frames.length;
    return total;
  }

  // ---------------------------------------------------------------- DroneVM

  /** The engine hands plan() data here instead of loading a Lua prelude chunk. */
  loadPlan(plan: LuaValue): void {
    if (plan === null || typeof plan !== "object") {
      this.planData = plan;
      return;
    }
    let p = this.shared.plans.get(plan);
    if (p === undefined) {
      p = frozenCopy(plan);
      this.shared.plans.set(plan, p);
    }
    this.planData = p;
  }

  load(source: string, chunkName: string): LoadResult {
    if (this.disposed || this.dead) return { ok: false, error: { message: "drone VM is not usable", line: null } };
    this.chunk = chunkName;
    let prog = this.shared.programs.get(source);
    if (prog === undefined) {
      try {
        prog = compileProgram(source);
      } catch (e) {
        if (!(e instanceof CompileError)) throw e;
        prog = e;
      }
      this.shared.programs.set(source, prog);
    }
    if (prog instanceof CompileError) {
      return { ok: false, error: { message: `${chunkName}:${prog.line}: ${prog.message} (column ${prog.column})`, line: prog.line } };
    }
    this.program = prog;
    this.globals = new Array<unknown>(prog.globals.length).fill(TDZ);
    // top level, then init()
    const r = this.callToEnd(new Closure(prog.main, []));
    if (r) return { ok: false, error: r };
    const gi = prog.globals.indexOf("step");
    const step = gi >= 0 ? this.globals[gi] : undefined;
    if (!(step instanceof Closure)) return { ok: false, error: { message: `${chunkName}: define \`function step() { ... }\`: every drone runs it once per tick`, line: null } };
    this.stepFn = step;
    const ii = prog.globals.indexOf("init");
    const init = ii >= 0 ? this.globals[ii] : undefined;
    if (init instanceof Closure) {
      const r2 = this.callToEnd(init);
      if (r2) return { ok: false, error: r2 };
    }
    return { ok: true };
  }

  /** Run a function to completion during load (no debugger); returns an error or null. */
  private callToEnd(fn: Closure): LuaErrorInfo | null {
    this.begin(fn);
    this.left = Math.max(1, Math.floor(this.opts.limits.instructionBudget));
    const r = this.exec();
    if (r.status === "ok") return null;
    this.reset();
    if (r.status === "budget" || r.status === "suspended") return { message: `${this.chunk}:${r.line ?? "?"}: the top level used up the whole instruction budget`, line: r.line };
    if (r.status === "error" || r.status === "memory") return r.error;
    return { message: "drone VM is dead", line: null };
  }

  private begin(fn: Closure): void {
    this.s[0] = fn;
    this.sp = 1;
    this.frames = [];
    this.stopDepth = 0;
    this.sp = this.enter(fn, 0, 0);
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
    try {
      code = this.run();
    } catch (e) {
      const used = budget - Math.max(0, this.left);
      const line = this.currentLine();
      if (e instanceof MemoryErr) {
        this.dead = true;
        this.reset();
        return { status: "memory", instructions: used, error: { message: `${this.chunk}:${line ?? "?"}: ${e.message}`, line } };
      }
      let message: string;
      if (e instanceof RuntimeErr) message = e.message;
      else if (e instanceof HostError) message = e.message;
      else if (e instanceof TypeError && this.readOnlyWrite()) message = "this value is read-only: it comes from plan() or a neighbour's broadcast; copy it into a new object to change it";
      else if (e instanceof RangeError && /call stack/i.test(e.message)) message = "too much recursion";
      else message = `internal engine error: ${e instanceof Error ? e.message : String(e)}`;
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
    if (this.opts.limits.budgetMode === "yield" && this.inStep) {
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
    return op === O.SETP || op === O.SETE;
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

  inspectGlobals(): { [name: string]: LuaValue } {
    const out: { [name: string]: LuaValue } = {};
    const p = this.program;
    if (!p) return out;
    p.globals.forEach((name, i) => {
      const v = this.globals[i];
      if (v === TDZ || v instanceof Fn) return;
      out[name] = toView(v);
    });
    return out;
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

  // ---------------------------------------------------------------- calls

  /** Push a frame for `fn` whose callee slot is s[fp] and args s[fp+1 .. fp+argc]. Returns the new sp. */
  private enter(fn: Closure, fp: number, argc: number): number {
    if (this.frames.length >= MAX_FRAMES) throw new RuntimeErr(`too much recursion: more than ${MAX_FRAMES} nested calls`);
    const p = fn[PROTO];
    const base = fp + 1;
    const s = this.s;
    const need = base + p.nslots + p.maxStack;
    while (s.length < need) s.push(undefined);
    for (let i = argc; i < p.nparams; i++) s[base + i] = undefined;
    this.frames.push({ proto: p, closure: fn, pc: 0, base });
    return base + p.nslots;
  }

  private makeClosure(p: FuncProto, f: Frame): Closure {
    const caps = p.captures;
    const ups: Box[] = new Array(caps.length >> 1);
    for (let i = 0; i < caps.length; i += 2) {
      ups[i >> 1] = caps[i] === 0 ? (this.s[f.base + caps[i + 1]!] as Box) : f.closure[UPVALS][caps[i + 1]!]!;
    }
    return new Closure(p, ups);
  }

  // ---------------------------------------------------------------- slow paths

  private desc(f: Frame, at: number): string {
    return f.proto.desc[at] ?? "value";
  }

  private getSlow(o: unknown, k: unknown, f: Frame, at: number): unknown {
    if (o === undefined || o === null) {
      const d = this.desc(f, at);
      throw new RuntimeErr(`cannot read \`${String(k)}\` of ${o} (\`${d}\` is ${o})`);
    }
    if (typeof o === "string") {
      if (k === "length") return o.length;
      if (typeof k === "number") return o[k];
      throw new RuntimeErr(`strings have no \`${String(k)}\` here (only \`.length\` and \`[i]\`)`);
    }
    if (typeof o !== "object") return undefined; // numbers, booleans: no properties
    if (k === "__proto__") throw new RuntimeErr("`__proto__` is not supported");
    if (Array.isArray(o)) {
      if (typeof k === "string" && ARRAY_METHODS.includes(k)) throw new RuntimeErr(`\`${this.desc(f, at)}.${k}\` is a method: call it, e.g. \`${this.desc(f, at)}.${k}(...)\``);
      if (typeof k === "string" && /^(0|[1-9]\d*)$/.test(k)) return o[Number(k)];
      return undefined;
    }
    const v = (o as Record<string, unknown>)[k as string];
    if (typeof v === "function") throw new RuntimeErr(`\`${String(k)}\` is not supported on objects`);
    return v;
  }

  private setSlow(o: unknown, k: unknown, v: unknown, f: Frame, at: number): void {
    if (o === undefined || o === null) {
      const d = this.desc(f, at);
      throw new RuntimeErr(`cannot set \`${String(k)}\` of ${o} (\`${d}\` is ${o})`);
    }
    if (typeof o !== "object") throw new RuntimeErr(`cannot set \`${String(k)}\` on ${describeType(o)} (\`${this.desc(f, at)}\`)`);
    if (k === "__proto__") throw new RuntimeErr("`__proto__` is not supported");
    if (o instanceof Fn) throw new RuntimeErr("functions have no fields to set");
    if (Array.isArray(o)) {
      if (k === "length") {
        if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > o.length) throw new RuntimeErr("an array's length can only be made shorter");
        o.length = v;
        return;
      }
      const i = typeof k === "string" && /^(0|[1-9]\d*)$/.test(k) ? Number(k) : k;
      if (typeof i !== "number" || !Number.isInteger(i) || i < 0) throw new RuntimeErr(`arrays have numbered elements only: \`${String(k)}\` is not a valid index`);
      if (i > o.length + 1024) throw new RuntimeErr(`index ${i} is too far past the end of the array (length ${o.length})`);
      if (i >= o.length) this.alloc(8 * (i + 1 - o.length));
      o[i] = v;
      return;
    }
    this.alloc(16);
    (o as Record<string, unknown>)[k as string] = v;
  }

  private add(a: unknown, b: unknown): unknown {
    const r: unknown = (a as number) + (b as number);
    if (typeof r === "string") {
      if (a instanceof Fn || b instanceof Fn) {
        const t = str(a) + str(b);
        this.alloc(16 + t.length);
        return t;
      }
      this.alloc(16 + r.length);
    }
    return r;
  }

  private callMethod(f: Frame, at: number, name: string, argc: number, sp: number): { sp: number; enter: Closure | null; fp: number } {
    const s = this.s;
    const op = sp - argc - 1;
    const o = s[op];
    if (Array.isArray(o)) {
      switch (name) {
        case "push":
          for (let i = 0; i < argc; i++) o.push(s[op + 1 + i]);
          this.alloc(8 * argc);
          s[op] = o.length;
          return { sp: op + 1, enter: null, fp: op };
        case "pop":
          s[op] = o.pop();
          return { sp: op + 1, enter: null, fp: op };
        case "includes":
        case "indexOf": {
          const x = s[op + 1];
          let i = 0;
          for (; i < o.length; i++) if (o[i] === x || (name === "includes" && x !== x && o[i] !== o[i])) break;
          this.charge(i);
          s[op] = name === "includes" ? i < o.length : i < o.length ? i : -1;
          return { sp: op + 1, enter: null, fp: op };
        }
        case "slice": {
          const r = o.slice(argc > 0 ? (s[op + 1] as number) : undefined, argc > 1 ? (s[op + 2] as number) : undefined);
          this.charge(r.length);
          this.alloc(32 + 8 * r.length);
          s[op] = r;
          return { sp: op + 1, enter: null, fp: op };
        }
        case "join": {
          const sep = argc > 0 && s[op + 1] !== undefined ? str(s[op + 1]) : ",";
          const r = o.map((x) => (x === undefined || x === null ? "" : str(x))).join(sep);
          this.charge(o.length);
          this.alloc(16 + r.length);
          s[op] = r;
          return { sp: op + 1, enter: null, fp: op };
        }
      }
      const key = name === "reduce" && argc === 1 ? "reduce1" : name;
      const fn = PRELUDE.get(key);
      if (!fn) {
        const hint = suggest(name, ARRAY_METHODS);
        throw new RuntimeErr(`arrays have no method \`${name}\`${hint ? `; did you mean \`${hint}\`?` : ""} (available: ${ARRAY_METHODS.join(", ")})`);
      }
      if (!(s[op + 1] instanceof Fn)) throw new RuntimeErr(`\`${name}()\` needs a function, e.g. \`${this.desc(f, at)}.${name}((x) => ...)\``);
      if (key === "reduce1" && o.length === 0) throw new RuntimeErr("`reduce()` of an empty array needs a starting value: `reduce(fn, start)`");
      // [arr, args...] -> [helper, arr, args...]
      for (let k = sp; k > op; k--) s[k] = s[k - 1];
      s[op] = fn;
      return { sp: sp + 1, enter: fn, fp: op };
    }
    if (o !== null && typeof o === "object" && !(o instanceof Fn)) {
      const v = (o as Record<string, unknown>)[name];
      if (v instanceof Closure) {
        s[op] = v; // [obj, args...] -> [fn, args...]: no `this`
        return { sp, enter: v, fp: op };
      }
      if (v instanceof NativeFn) {
        s[op] = v;
        return { sp, enter: null, fp: -1 };
      }
      throw new RuntimeErr(`\`${this.desc(f, at)}.${name}\` is not a function (it is ${describeType(typeof v === "function" ? undefined : v)})`);
    }
    if (o === undefined || o === null) throw new RuntimeErr(`cannot call \`${name}\` of ${o} (\`${this.desc(f, at)}\` is ${o})`);
    throw new RuntimeErr(`${describeType(o)} has no method \`${name}\``);
  }

  private callNative(id: number, f: Frame, at: number, base: number, argc: number): unknown {
    this.nativeFrame = f;
    this.nativeAt = at;
    if (NATIVE_HOST[id]) this.api.callSite(NATIVES[id]!.name);
    return NATIVE_IMPLS[id]!(this, base, argc);
  }

  // ---------------------------------------------------------------- the interpreter loop

  // Case labels are numeric literals (opcode names in comments) so the switch
  // compiles to a jump table; jsvm.test.ts checks them against opcodes.ts.
  /** Run until the outermost call returns (R_DONE), the budget runs out (R_BUDGET) or the debugger pauses (R_PAUSED). */
  private run(): number {
    const s = this.s;
    const frames = this.frames;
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
            if (v === TDZ) throw new RuntimeErr(`\`${this.slotName(f, code[pc - 1]!, at)}\` is used before its declaration`);
            s[sp++] = v;
            break;
          }
          case 14: // STOREB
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
            if (v === TDZ) throw new RuntimeErr(`\`${f.proto.upvalNames[i]}\` is used before its declaration`);
            s[sp++] = v;
            break;
          }
          case 20: // STOREU
            f.closure[UPVALS][code[pc++]!]!.v = s[--sp];
            break;
          case 21: // SETU
            f.closure[UPVALS][code[pc++]!]!.v = s[sp - 1];
            break;
          case 22: { // LOADG
            const g = code[pc++]!;
            const v = this.globals[g];
            if (v === TDZ) throw new RuntimeErr(`\`${this.program!.globals[g]}\` is used before its declaration`);
            s[sp++] = v;
            break;
          }
          case 23: // STOREG
          case 24: { // SETG
            const g = code[pc++]!;
            if (this.globals[g] === TDZ) throw new RuntimeErr(`\`${this.program!.globals[g]}\` is used before its declaration`);
            this.globals[g] = code[at] === 23 /* STOREG */ ? s[--sp] : s[sp - 1];
            break;
          }
          case 25: // DEFG
            this.globals[code[pc++]!] = s[--sp];
            break;
          case 26: // UNDEFREF
            throw new RuntimeErr(consts[code[pc++]!] as string);
          case 27: // LOADBI
            s[sp++] = NATIVE_FNS[code[pc++]!];
            break;
          case 28: { // GETP
            const o = s[sp - 1];
            const k = consts[code[pc++]!] as string;
            if (typeof o === "object" && o !== null) {
              const v = (o as Record<string, unknown>)[k];
              if (typeof v !== "function") {
                s[sp - 1] = v;
                break;
              }
            }
            s[sp - 1] = this.getSlow(o, k, f, at);
            break;
          }
          case 29: { // GETLP
            const o = s[base + code[pc++]!];
            const k = consts[code[pc++]!] as string;
            if (typeof o === "object" && o !== null) {
              const v = (o as Record<string, unknown>)[k];
              if (typeof v !== "function") {
                s[sp++] = v;
                break;
              }
            }
            s[sp++] = this.getSlow(o, k, f, at);
            break;
          }
          case 30: { // GETE
            const k = s[--sp];
            const o = s[sp - 1];
            if (typeof k === "number") {
              if (Array.isArray(o)) {
                s[sp - 1] = o[k];
                break;
              }
            } else if (typeof k === "string" && typeof o === "object" && o !== null && !Array.isArray(o) && k !== "__proto__") {
              const v = (o as Record<string, unknown>)[k];
              if (typeof v !== "function") {
                s[sp - 1] = v;
                break;
              }
            }
            s[sp - 1] = this.getSlow(o, k, f, at);
            break;
          }
          case 31: { // SETP
            const v = s[--sp];
            const o = s[sp - 1];
            const k = consts[code[pc++]!] as string;
            this.sp = sp;
            f.pc = at;
            if (typeof o === "object" && o !== null && !Array.isArray(o) && !(o instanceof Fn)) {
              if ((this.allocated += 16) > this.allocLimit) this.collect();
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
            else this.setSlow(o, typeof k === "number" || typeof k === "string" ? k : String(k), v, f, at);
            s[sp - 1] = v;
            break;
          }
          case 33: { // ADD
            const b = s[--sp];
            const a = s[sp - 1];
            if (typeof a === "number" && typeof b === "number") s[sp - 1] = a + b;
            else {
              this.sp = sp;
              s[sp - 1] = this.add(a, b);
            }
            break;
          }
          case 34: { // SUB
            const b = s[--sp] as number;
            s[sp - 1] = (s[sp - 1] as number) - b;
            break;
          }
          case 35: { // MUL
            const b = s[--sp] as number;
            s[sp - 1] = (s[sp - 1] as number) * b;
            break;
          }
          case 36: { // DIV
            const b = s[--sp] as number;
            s[sp - 1] = (s[sp - 1] as number) / b;
            break;
          }
          case 37: { // MOD
            const b = s[--sp] as number;
            s[sp - 1] = (s[sp - 1] as number) % b;
            break;
          }
          case 38: { // LT
            const b = s[--sp] as number;
            s[sp - 1] = (s[sp - 1] as number) < b;
            break;
          }
          case 39: { // LE
            const b = s[--sp] as number;
            s[sp - 1] = (s[sp - 1] as number) <= b;
            break;
          }
          case 40: { // GT
            const b = s[--sp] as number;
            s[sp - 1] = (s[sp - 1] as number) > b;
            break;
          }
          case 41: { // GE
            const b = s[--sp] as number;
            s[sp - 1] = (s[sp - 1] as number) >= b;
            break;
          }
          case 42: { // SEQ
            const b = s[--sp];
            s[sp - 1] = s[sp - 1] === b;
            break;
          }
          case 43: { // SNE
            const b = s[--sp];
            s[sp - 1] = s[sp - 1] !== b;
            break;
          }
          case 44: // NEG
            s[sp - 1] = -(s[sp - 1] as number);
            break;
          case 45: // POS
            s[sp - 1] = +(s[sp - 1] as number);
            break;
          case 46: // NOT
            s[sp - 1] = !s[sp - 1];
            break;
          case 47: // TYPEOF
            s[sp - 1] = typeOf(s[sp - 1]);
            break;
          case 48: // INC
            s[sp - 1] = +(s[sp - 1] as number) + 1;
            break;
          case 49: // DEC
            s[sp - 1] = +(s[sp - 1] as number) - 1;
            break;
          case 50: { // INCL
            const i = base + code[pc++]!;
            s[i] = +(s[i] as number) + code[pc++]!;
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
            const argc = code[pc++]!;
            const fp = sp - argc - 1;
            const callee = s[fp];
            if (callee instanceof Closure) {
              f.pc = pc;
              this.sp = sp;
              sp = this.enter(callee, fp, argc);
              f = frames[frames.length - 1]!;
              code = f.proto.code;
              consts = f.proto.consts;
              pc = 0;
              base = f.base;
            } else if (callee instanceof NativeFn) {
              f.pc = at;
              this.sp = sp;
              s[fp] = this.callNative(callee.id, f, at, fp + 1, argc);
              sp = fp + 1;
              if (this.extra) {
                left -= this.extra;
                this.extra = 0;
              }
            } else {
              f.pc = at;
              throw new RuntimeErr(`\`${this.desc(f, at)}\` is not a function (it is ${describeType(callee)})`);
            }
            break;
          }
          case 58: { // CALLM
            const name = consts[code[pc++]!] as string;
            const argc = code[pc++]!;
            f.pc = at;
            this.sp = sp;
            const r = this.callMethod(f, at, name, argc, sp);
            if (this.extra) {
              left -= this.extra;
              this.extra = 0;
            }
            if (r.enter) {
              f.pc = pc;
              sp = this.enter(r.enter, r.fp, r.sp - r.fp - 1);
              f = frames[frames.length - 1]!;
              code = f.proto.code;
              consts = f.proto.consts;
              pc = 0;
              base = f.base;
            } else if (r.fp < 0) {
              // a builtin stored in an object field
              const fp = sp - argc - 1;
              s[fp] = this.callNative((s[fp] as NativeFn).id, f, at, fp + 1, argc);
              sp = fp + 1;
            } else sp = r.sp;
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
            const v = code[at] === 60 /* RET */ ? s[sp - 1] : undefined;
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
            if ((this.allocated += 32 + 8 * n) > this.allocLimit) this.collect();
            break;
          }
          case 63: { // OBJ
            const keys = consts[code[pc++]!] as string[];
            const n = code[pc++]!;
            const o: Record<string, unknown> = {};
            const b = sp - n;
            for (let i = 0; i < n; i++) o[keys[i]!] = s[b + i];
            sp = b;
            s[sp++] = o;
            this.sp = sp;
            f.pc = at;
            if ((this.allocated += 32 + 16 * n) > this.allocLimit) this.collect();
            break;
          }
          case 64: { // CLOSURE
            const p = this.program!.protos[code[pc++]!]!;
            s[sp++] = this.makeClosure(p, f);
            this.sp = sp;
            f.pc = at;
            if ((this.allocated += 32 + 4 * p.captures.length) > this.allocLimit) this.collect();
            break;
          }
          case 65: { // FOROF_INIT
            const v = s[sp - 1];
            if (!Array.isArray(v)) {
              f.pc = at;
              throw new RuntimeErr(`\`${this.desc(f, at)}\` is ${describeType(v)}, not an array: \`for ... of\` works on arrays (use \`Object.keys(obj)\` for an object's keys)`);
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
            let out = "";
            for (let i = sp - n; i < sp; i++) out += str(s[i]);
            sp -= n;
            s[sp++] = out;
            this.sp = sp;
            f.pc = at;
            if ((this.allocated += 16 + out.length) > this.allocLimit) this.collect();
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
                if (this.bp[line]) reason = "breakpoint";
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
            const a = s[--sp];
            if (!Array.isArray(a)) {
              f.pc = at;
              throw new RuntimeErr(`cannot destructure \`${this.desc(f, at)}\`: it is ${describeType(a)}, not an array`);
            }
            for (let i = 0; i < n; i++) s[sp++] = a[i];
            break;
          }
          case 70: { // UNPACKO
            const keys = consts[code[pc++]!] as string[];
            const n = code[pc++]!;
            const o = s[--sp];
            f.pc = at;
            if (o === undefined || o === null) throw new RuntimeErr(`cannot destructure \`${this.desc(f, at)}\`: it is ${o}`);
            for (let i = 0; i < n; i++) {
              const k = keys[i]!;
              const v = typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined;
              s[sp++] = typeof v === "function" ? this.getSlow(o, k, f, at) : v;
            }
            break;
          }
          case 71: { // JLT
            const b = s[--sp] as number;
            if ((s[--sp] as number) < b) pc++;
            else pc = code[pc]!;
            break;
          }
          case 72: { // JLE
            const b = s[--sp] as number;
            if ((s[--sp] as number) <= b) pc++;
            else pc = code[pc]!;
            break;
          }
          case 73: { // JGT
            const b = s[--sp] as number;
            if ((s[--sp] as number) > b) pc++;
            else pc = code[pc]!;
            break;
          }
          case 74: { // JGE
            const b = s[--sp] as number;
            if ((s[--sp] as number) >= b) pc++;
            else pc = code[pc]!;
            break;
          }
          case 75: { // JSEQ
            const b = s[--sp];
            if (s[--sp] === b) pc++;
            else pc = code[pc]!;
            break;
          }
          case 76: { // JSNE
            const b = s[--sp];
            if (s[--sp] !== b) pc++;
            else pc = code[pc]!;
            break;
          }
          case 77: { // ADDI
            const a = s[sp - 1];
            const n = code[pc++]!;
            if (typeof a === "number") s[sp - 1] = a + n;
            else {
              this.sp = sp;
              f.pc = at;
              s[sp - 1] = this.add(a, n);
            }
            break;
          }
          case 78: // SUBI
            s[sp - 1] = (s[sp - 1] as number) - code[pc++]!;
            break;
          case 79: // MULI
            s[sp - 1] = (s[sp - 1] as number) * code[pc++]!;
            break;
          case 80: // MODI
            s[sp - 1] = (s[sp - 1] as number) % code[pc++]!;
            break;
          case 81: { // ADDL
            const v = s[--sp];
            const i = base + code[pc++]!;
            const a = s[i];
            if (typeof a === "number" && typeof v === "number") s[i] = a + v;
            else {
              this.sp = sp;
              f.pc = at;
              s[i] = this.add(a, v);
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

export class JsRuntime implements LuaRuntime {
  private readonly shared: SharedCaches = { programs: new Map(), plans: new WeakMap() };
  readonly vms: JsDroneVM[] = [];

  createDroneVM(opts: DroneVMOptions): DroneVM {
    const vm = new JsDroneVM({ ...opts, shared: this.shared });
    this.vms.push(vm);
    return vm;
  }

  snapshot?(): RuntimeSnapshot;
  restore?(snapshot: RuntimeSnapshot): void;
}

export async function loadJsRuntime(): Promise<LuaRuntime> {
  return new JsRuntime();
}
