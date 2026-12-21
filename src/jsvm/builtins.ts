// The builtins a drone script can call: the drone API, the deterministic part
// of Math, and a small standard library (Object, Array, Number, String, JSON,
// and methods on arrays, strings, numbers). The compiler resolves global and
// namespace functions by name to an id (CALLN id argc); methods are looked up
// by name at the call (CALLM). A call costs one instruction plus its per-element
// work (`charge`), and anything it creates is charged to the memory cap
// (`alloc`) before it is created. See docs/jsvm.md, "Cost model".
//
// Every argument handed to a host builtin is converted to a primitive by our
// own conversions first (values.ts), so no host code ever runs a conversion on
// a script object.

import { hypot, pow } from "./mathx";
import { arrayIndex, describeType, Fn, joinArray, mathArgMessage, MAX_NESTING, newObject, RuntimeErr, show, toNum, toStr, type ErrKind } from "./values";

/** What natives need from the VM. */
export interface NativeCtx {
  /** Value stack; arguments are s[base .. base + argc). For methods, the receiver is s[base - 1]. */
  s: unknown[];
  /** Charge extra instructions (per-element work in natives). */
  charge(n: number): void;
  /** Charge bytes of memory about to be created against the cap (before creating it). */
  alloc(bytes: number): void;
  /** The memory cap in bytes (bounds strings built in one go). */
  readonly memoryCap: number;
  /** Source text of the current builtin call's arguments, if the compiler recorded it (Math calls without spread). */
  callArgs(): string[] | null;
  /** Throw a friendly runtime error at the current line. */
  fail(message: string, kind?: ErrKind): never;
  /** The drone API (0-based ids). */
  api: DroneApi;
}

export interface DroneApi {
  id(): number;
  /** A read-only `[x, y]` with its own `x` and `y` as well. */
  pos(): readonly number[];
  move(dx: number, dy: number): void;
  stop(): void;
  neighbors(): unknown[];
  /** Fresh array of frozen {kind, dx, dy} entries ("shelf" entries also have a name). */
  sense(): unknown[];
  /** route(x, y, avoid): `avoid` flat (x0, y0, x1, y1, ...), already checked. The steps and the cells explored. */
  route(x: number, y: number, avoid: readonly number[]): { steps: [number, number][]; explored: number };
  lift(): void;
  drop(): void;
  carrying(): string | null;
  broadcast(key: string, value: unknown): void;
  light(r: number, g: number, b: number): void;
  status(label: string): void;
  log(text: string): void;
  plan(): unknown;
  random(): number;
  /** Report the line of a host-API call (HostBridge.callSite). */
  callSite(fn: string): void;
}

export type NativeImpl = (c: NativeCtx, base: number, argc: number) => unknown;

export interface NativeDef {
  /** Name as written in code: "move", "Math.floor". */
  name: string;
  impl: NativeImpl;
  /** True for the drone API (reports its call site to the engine). */
  host?: boolean;
}

/** Bytes charged for a string of n characters, an array of n elements, an object of n keys. */
export const strBytes = (n: number): number => 16 + n;
export const arrBytes = (n: number): number => 32 + 8 * n;
/** Instructions charged for touching n characters. */
export const strCost = (n: number): number => Math.ceil(n / 16);

const arg = (c: NativeCtx, base: number, argc: number, i: number): unknown => (i < argc ? c.s[base + i] : undefined);
const numArg = (c: NativeCtx, base: number, argc: number, i: number): number => toNum(arg(c, base, argc, i));

/** ToIntegerOrInfinity. */
const toInt = (v: unknown): number => {
  const n = toNum(v);
  if (Number.isNaN(n)) return 0;
  return Math.trunc(n) + 0; // +0: no -0
};

/** Relative index (slice, at, fill, ...): negative counts from the end, clamped to [0, len]. */
const relIndex = (v: unknown, len: number, dflt: number): number => {
  if (v === undefined) return dflt;
  const n = toInt(v);
  return n < 0 ? Math.max(len + n, 0) : Math.min(n, len);
};

/** A Math function's argument `i` is not a number (or is missing): the error names it when it can. */
function badMath(c: NativeCtx, fn: string, base: number, argc: number, i: number): never {
  c.fail(mathArgMessage(fn, i < argc ? describeType(c.s[base + i]) : "missing", i, argc, c.callArgs()));
}

// Math functions take numbers only (docs/jsvm.md, "Numbers"): JS would convert an
// array, a string, null or a boolean and quietly give NaN or a wrong number. One-
// argument functions check only their first argument, so `xs.map(Math.floor)` works.
const math1 = (name: string, f: (x: number) => number): NativeDef => ({
  name: `Math.${name}`,
  impl: (c, b, n) => {
    const x = c.s[b];
    if (n < 1 || typeof x !== "number") badMath(c, `Math.${name}`, b, n, 0);
    return f(x as number);
  },
});

const mathN = (name: string, f: (...xs: number[]) => number): NativeDef => ({
  name: `Math.${name}`,
  impl: (c, b, n) => {
    const xs: number[] = [];
    for (let i = 0; i < n; i++) {
      const x = c.s[b + i];
      if (typeof x !== "number") badMath(c, `Math.${name}`, b, n, i);
      xs.push(x as number);
    }
    c.charge(n);
    return f(...xs);
  },
});

function requireObjectLike(c: NativeCtx, v: unknown, fn: string): void {
  if (v === null || v === undefined) c.fail(`${fn} expects an object, got ${describeType(v)}`, "TypeError");
}

/**
 * `same(a, b)`: the same contents (docs/jsvm.md, "Comparing contents"). Leaves compare
 * with `===` (so NaN is not the same as NaN, and 0 is the same as -0); functions by
 * identity; arrays element by element (an array's own named fields, like pos()'s
 * `x` and `y`, are not elements and are ignored); objects by their own keys, in any
 * order, and values. An array is never the same as an object. Charges one
 * instruction per element or key compared. A pair already being compared counts as
 * the same, so cyclic values end and shared parts are walked once.
 */
export function sameContents(c: { charge(n: number): void }, a: unknown, b: unknown): boolean {
  let seen: Map<object, Set<object>> | null = null;
  const walk = (x: unknown, y: unknown, depth: number): boolean => {
    if (x === y) return true;
    if (x === null || y === null || typeof x !== "object" || typeof y !== "object" || x instanceof Fn || y instanceof Fn) return false;
    const xa = Array.isArray(x);
    if (xa !== Array.isArray(y)) return false;
    if (depth > MAX_NESTING) throw new RuntimeErr(`a value is nested more than ${MAX_NESTING} levels deep`, "RangeError");
    seen ??= new Map();
    let ys = seen.get(x);
    if (ys?.has(y)) return true;
    if (!ys) seen.set(x, (ys = new Set()));
    ys.add(y);
    if (xa) {
      const ya = y as unknown[];
      if (x.length !== ya.length) return false;
      c.charge(x.length);
      for (let i = 0; i < x.length; i++) if (!walk(x[i], ya[i], depth + 1)) return false;
      return true;
    }
    const kx = Object.keys(x);
    if (kx.length !== Object.keys(y).length) return false;
    c.charge(kx.length);
    for (const k of kx) {
      if (!Object.prototype.hasOwnProperty.call(y, k)) return false;
      if (!walk((x as Record<string, unknown>)[k], (y as Record<string, unknown>)[k], depth + 1)) return false;
    }
    return true;
  };
  return walk(a, b, 0);
}

/** Own enumerable string keys, as Object.keys sees them for any script value. */
function ownKeys(v: unknown): string[] {
  if (typeof v === "string") return Array.from({ length: v.length }, (_, i) => String(i));
  if (v === null || typeof v !== "object" || v instanceof Fn) return [];
  return Object.keys(v);
}

function ownGet(v: unknown, k: string): unknown {
  if (typeof v === "string") return v[Number(k)];
  return (v as Record<string, unknown>)[k];
}

// ---------------------------------------------------------------- JSON

/** JSON.stringify for script values, exactly as JS formats them. */
export function jsonStringify(c: NativeCtx, value: unknown, gap: string, limit: number): string | undefined {
  const stack: object[] = [];
  let size = 0;
  const grow = (s: string): string => {
    size += s.length;
    if (size > limit) c.fail(`JSON.stringify: the text would be longer than ${limit} characters`, "RangeError");
    return s;
  };
  const ser = (v: unknown, indent: string): string | undefined => {
    if (v === null) return grow("null");
    if (v === undefined || v instanceof Fn) return undefined;
    if (typeof v === "boolean") return grow(v ? "true" : "false");
    if (typeof v === "number") return grow(Number.isFinite(v) ? String(v) : "null");
    if (typeof v === "string") return grow(JSON.stringify(v));
    const o = v as object;
    if (stack.includes(o)) c.fail("JSON.stringify: the value contains itself (a cycle)", "TypeError");
    if (stack.length >= MAX_NESTING) c.fail(`JSON.stringify: nested more than ${MAX_NESTING} levels deep`, "RangeError");
    if (!Array.isArray(o) && Object.prototype.hasOwnProperty.call(o, "toJSON") && (o as Record<string, unknown>).toJSON instanceof Fn) {
      c.fail("JSON.stringify: objects with their own `toJSON` are not supported", "Unsupported");
    }
    stack.push(o);
    const inner = indent + gap;
    const parts: string[] = [];
    let out: string;
    if (Array.isArray(o)) {
      c.charge(o.length);
      for (const x of o) {
        parts.push(ser(x, inner) ?? grow("null"));
        grow(inner + ",\n");
      }
      if (parts.length === 0) out = "[]";
      else if (gap === "") out = `[${parts.join(",")}]`;
      else out = `[\n${inner}${parts.join(`,\n${inner}`)}\n${indent}]`;
    } else {
      const keys = Object.keys(o);
      c.charge(keys.length);
      for (const k of keys) {
        const s = ser((o as Record<string, unknown>)[k], inner);
        if (s !== undefined) parts.push(grow(JSON.stringify(k)) + grow(gap === "" ? ":" : ": ") + s);
        grow(inner + ",\n");
      }
      if (parts.length === 0) out = "{}";
      else if (gap === "") out = `{${parts.join(",")}}`;
      else out = `{\n${inner}${parts.join(`,\n${inner}`)}\n${indent}}`;
    }
    stack.pop();
    return out;
  };
  return ser(value, "");
}

/** Host JSON value -> script value (objects get the script prototype). Returns [value, bytes]. */
function fromJson(c: NativeCtx, v: unknown): [unknown, number] {
  let bytes = 0;
  let count = 0;
  const conv = (x: unknown, depth: number): unknown => {
    count++;
    if (typeof x === "string") {
      bytes += strBytes(x.length);
      return x;
    }
    if (x === null || typeof x !== "object") return x;
    if (depth > MAX_NESTING) c.fail(`JSON.parse: nested more than ${MAX_NESTING} levels deep`, "RangeError");
    if (Array.isArray(x)) {
      bytes += arrBytes(x.length);
      return x.map((e) => conv(e, depth + 1));
    }
    const o = newObject();
    for (const k of Object.keys(x)) {
      if (k === "__proto__") c.fail("JSON.parse: a `__proto__` key is not supported", "Unsupported");
      bytes += 32 + k.length;
      o[k] = conv((x as Record<string, unknown>)[k], depth + 1);
    }
    bytes += 32;
    return o;
  };
  const r = conv(v, 0);
  c.charge(count);
  return [r, bytes];
}

// ---------------------------------------------------------------- route()

const own = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/** One entry of route()'s avoid list: {x, y} (a plan() entry, a pos()) or [x, y]. */
function avoidCell(c: NativeCtx, e: unknown, i: number): [number, number] {
  const what = `route(x, y, avoid): avoid[${i}]`;
  let ex: unknown, ey: unknown;
  if (Array.isArray(e)) {
    if (e.length !== 2) c.fail(`${what} is an array of ${e.length}; a cell is [x, y] or {x, y}`);
    [ex, ey] = e;
  } else if (e !== null && typeof e === "object" && !(e instanceof Fn)) {
    const o = e as Record<string, unknown>;
    if (!own(o, "x") || !own(o, "y")) {
      if (own(o, "dx") && own(o, "dy")) c.fail(`${what} has dx and dy but no x and y: avoid takes map cells, not offsets. For a neighbour n, use {x: me.x + n.dx, y: me.y + n.dy}`);
      c.fail(`${what} is an object without ${own(o, "x") ? "y" : "x"}; a cell is {x, y} or [x, y]`);
    }
    ex = o.x;
    ey = o.y;
  } else c.fail(`${what} is ${describeType(e)}; a cell is {x, y} or [x, y]`);
  if (typeof ex !== "number" || typeof ey !== "number" || !Number.isInteger(ex) || !Number.isInteger(ey)) c.fail(`${what} is (${show(ex)}, ${show(ey)}); a cell's x and y are whole numbers`);
  return [ex as number, ey as number];
}

// ---------------------------------------------------------------- globals and namespaces

export const NATIVES: readonly NativeDef[] = [
  // ---- drone API
  { name: "id", host: true, impl: (c) => c.api.id() },
  {
    name: "pos",
    host: true,
    impl: (c) => {
      c.alloc(arrBytes(2));
      return c.api.pos();
    },
  },
  {
    name: "move",
    host: true,
    impl: (c, b, n) => {
      const dx = arg(c, b, n, 0),
        dy = arg(c, b, n, 1);
      if (typeof dx !== "number" || typeof dy !== "number") c.fail(`move(dx, dy) expects two numbers, got ${describeType(dx)} and ${describeType(dy)}`);
      c.api.move(dx as number, dy as number);
      return undefined;
    },
  },
  { name: "stop", host: true, impl: (c) => (c.api.stop(), undefined) },
  { name: "neighbors", host: true, impl: (c) => c.api.neighbors() },
  {
    name: "sense",
    host: true,
    impl: (c) => {
      const r = c.api.sense();
      c.charge(r.length); // 1 per entry, like an array method touching it
      return r;
    },
  },
  {
    // route(x, y, avoid?): the autopilot's path planner, a read (src/engine/route.ts).
    // Costs 1, plus 1 per cell in avoid, plus 1 per cell the search explores.
    name: "route",
    host: true,
    impl: (c, b, n) => {
      const x = arg(c, b, n, 0),
        y = arg(c, b, n, 1),
        avoid = arg(c, b, n, 2);
      if (typeof x !== "number" || typeof y !== "number") c.fail(`route(x, y, avoid) expects two numbers for the cell to go to, got ${describeType(x)} and ${describeType(y)}`);
      if (!Number.isInteger(x) || !Number.isInteger(y)) c.fail(`route(x, y, avoid) takes a whole-number cell; got route(${show(x)}, ${show(y)}). Round first, e.g. Math.round`);
      const flat: number[] = [];
      if (avoid !== undefined) {
        if (!Array.isArray(avoid)) c.fail(`route(x, y, avoid): avoid is a list of cells, such as [{x: 3, y: 4}] or [[3, 4]], but got ${describeType(avoid)}`);
        const cells = avoid as unknown[];
        c.charge(cells.length);
        for (let i = 0; i < cells.length; i++) flat.push(...avoidCell(c, cells[i], i));
      }
      const r = c.api.route(x as number, y as number, flat);
      c.charge(r.explored);
      c.alloc(arrBytes(r.steps.length) + r.steps.length * arrBytes(2));
      return r.steps.map(([dx, dy]) => [dx, dy]);
    },
  },
  { name: "lift", host: true, impl: (c) => (c.api.lift(), undefined) },
  { name: "drop", host: true, impl: (c) => (c.api.drop(), undefined) },
  { name: "carrying", host: true, impl: (c) => c.api.carrying() },
  {
    name: "broadcast",
    host: true,
    impl: (c, b, n) => {
      const key = arg(c, b, n, 0);
      if (typeof key !== "string") c.fail(`broadcast(key, value) expects a string key, got ${describeType(key)}`);
      c.api.broadcast(key as string, arg(c, b, n, 1));
      return undefined;
    },
  },
  {
    name: "light",
    host: true,
    impl: (c, b, n) => {
      c.api.light(numArg(c, b, n, 0), numArg(c, b, n, 1), numArg(c, b, n, 2));
      return undefined;
    },
  },
  {
    name: "status",
    host: true,
    impl: (c, b, n) => {
      const v = arg(c, b, n, 0);
      c.api.status(v === undefined ? "" : show(v));
      return undefined;
    },
  },
  {
    name: "log",
    host: true,
    impl: (c, b, n) => {
      const parts: string[] = [];
      for (let i = 0; i < n; i++) parts.push(show(c.s[b + i]));
      c.charge(n);
      c.api.log(parts.join(" "));
      return undefined;
    },
  },
  { name: "plan", host: true, impl: (c) => c.api.plan() },
  { name: "random", host: true, impl: (c) => c.api.random() },
  // ---- Math (deterministic: exactly specified by IEEE 754 / ECMAScript, or our own code in mathx.ts)
  math1("floor", Math.floor),
  math1("ceil", Math.ceil),
  math1("round", Math.round),
  math1("abs", Math.abs),
  math1("sign", Math.sign),
  math1("sqrt", Math.sqrt),
  math1("trunc", Math.trunc),
  mathN("min", Math.min),
  mathN("max", Math.max),
  mathN("hypot", (...xs) => hypot(xs)),
  {
    name: "Math.pow",
    impl: (c, b, n) => {
      const x = c.s[b],
        y = c.s[b + 1];
      if (n < 1 || typeof x !== "number") badMath(c, "Math.pow", b, n, 0);
      if (n < 2 || typeof y !== "number") badMath(c, "Math.pow", b, n, 1);
      return pow(x as number, y as number);
    },
  },
  // ---- Object, Array, Number, String, JSON
  {
    name: "Object.keys",
    impl: (c, b, n) => {
      const o = arg(c, b, n, 0);
      requireObjectLike(c, o, "Object.keys()");
      const len = ownKeys(o).length;
      c.alloc(arrBytes(len) + 24 * len);
      c.charge(len);
      return ownKeys(o);
    },
  },
  {
    name: "Object.values",
    impl: (c, b, n) => {
      const o = arg(c, b, n, 0);
      requireObjectLike(c, o, "Object.values()");
      const ks = ownKeys(o);
      c.alloc(arrBytes(ks.length));
      c.charge(ks.length);
      return ks.map((k) => ownGet(o, k));
    },
  },
  {
    name: "Object.entries",
    impl: (c, b, n) => {
      const o = arg(c, b, n, 0);
      requireObjectLike(c, o, "Object.entries()");
      const ks = ownKeys(o);
      c.alloc(arrBytes(ks.length) + ks.length * (arrBytes(2) + 24));
      c.charge(ks.length);
      return ks.map((k) => [k, ownGet(o, k)]);
    },
  },
  {
    name: "same",
    impl: (c, b, n) => {
      if (n < 2) c.fail(`same(a, b) compares two values, but got ${n === 0 ? "none" : "only one"}`);
      return sameContents(c, c.s[b], c.s[b + 1]);
    },
  },
  {
    // assert(cond, msg?): the player's own check. Truthiness as `if`; the message is formatted as log() does.
    // Costs the call's 1 instruction; a failure ends the run, so formatting it is not charged.
    name: "assert",
    impl: (c, b, n) => {
      if (n > 0 && c.s[b]) return undefined;
      const msg = n > 1 ? c.s[b + 1] : undefined;
      c.fail(msg === undefined ? "assert failed" : `assert failed: ${show(msg)}`, "AssertionError");
    },
  },
  { name: "Array.isArray", impl: (c, b, n) => Array.isArray(arg(c, b, n, 0)) },
  { name: "Number", impl: (c, b, n) => (n === 0 ? 0 : numArg(c, b, n, 0)) },
  { name: "Number.isInteger", impl: (c, b, n) => Number.isInteger(arg(c, b, n, 0)) },
  { name: "Number.isFinite", impl: (c, b, n) => Number.isFinite(arg(c, b, n, 0)) },
  { name: "Number.isNaN", impl: (c, b, n) => Number.isNaN(arg(c, b, n, 0)) },
  {
    name: "String",
    impl: (c, b, n) => {
      if (n === 0) return "";
      const s = toStr(arg(c, b, n, 0));
      c.alloc(strBytes(s.length));
      return s;
    },
  },
  { name: "parseInt", impl: (c, b, n) => parseInt(toStr(arg(c, b, n, 0)), n > 1 ? toNum(arg(c, b, n, 1)) : undefined) },
  { name: "parseFloat", impl: (c, b, n) => parseFloat(toStr(arg(c, b, n, 0))) },
  {
    name: "JSON.stringify",
    impl: (c, b, n) => {
      const rep = arg(c, b, n, 1);
      if (rep !== undefined && rep !== null) c.fail("JSON.stringify: a replacer is not supported (pass null)", "Unsupported");
      const sp = arg(c, b, n, 2);
      let gap = "";
      if (typeof sp === "number") gap = " ".repeat(Math.max(0, Math.min(10, toInt(sp))));
      else if (typeof sp === "string") gap = sp.slice(0, 10);
      const out = jsonStringify(c, arg(c, b, n, 0), gap, c.memoryCap);
      if (out !== undefined) c.alloc(strBytes(out.length));
      return out;
    },
  },
  {
    name: "JSON.parse",
    impl: (c, b, n) => {
      if (n > 1 && arg(c, b, n, 1) !== undefined) c.fail("JSON.parse: a reviver is not supported", "Unsupported");
      const text = toStr(arg(c, b, n, 0));
      let v: unknown;
      try {
        v = JSON.parse(text);
      } catch (e) {
        c.fail(`JSON.parse: ${(e as Error).message}`, "SyntaxError");
      }
      c.charge(strCost(text.length));
      const [r, bytes] = fromJson(c, v);
      c.alloc(bytes);
      return r;
    },
  },
];

export const NATIVE_ID = new Map(NATIVES.map((d, i) => [d.name, i]));

/** Global builtin functions (callable by bare name). */
export const GLOBAL_FUNCTIONS = new Set(NATIVES.filter((d) => !d.name.includes(".")).map((d) => d.name));

/** Namespaces with members (Math.floor...). `Number` is also a function. */
export const NAMESPACES = new Set(["Math", "Object", "Array", "Number", "JSON"]);

/** Constant members of namespaces. */
export const NAMESPACE_CONSTANTS = new Map<string, number>([
  ["Math.PI", Math.PI],
  ["Math.E", Math.E],
  ["Number.MAX_SAFE_INTEGER", Number.MAX_SAFE_INTEGER],
  ["Number.MIN_SAFE_INTEGER", Number.MIN_SAFE_INTEGER],
  ["Number.EPSILON", Number.EPSILON],
  ["Number.POSITIVE_INFINITY", Infinity],
  ["Number.NEGATIVE_INFINITY", -Infinity],
]);

// ---------------------------------------------------------------- methods

/** A method: the receiver is s[base - 1], arguments s[base .. base + argc). */
export type MethodImpl = (c: NativeCtx, recv: never, base: number, argc: number) => unknown;

function mutable(c: NativeCtx, a: unknown[], name: string): void {
  if (Object.isFrozen(a)) c.fail(`this array is read-only: it comes from plan(), pos() or a neighbour's broadcast; copy it first (\`[...arr]\`) to ${name} it`, "TypeError");
}

function sameValueZero(a: unknown, b: unknown): boolean {
  return a === b || (a !== a && b !== b);
}

type ArrM = (c: NativeCtx, a: unknown[], b: number, n: number) => unknown;
type StrM = (c: NativeCtx, s: string, b: number, n: number) => unknown;

/** Array methods implemented natively. (Callback methods are bytecode: see prelude.ts.) */
export const ARRAY_NATIVE: ReadonlyMap<string, ArrM> = new Map<string, ArrM>([
  [
    "push",
    (c, a, b, n) => {
      mutable(c, a, "change");
      c.alloc(8 * n);
      for (let i = 0; i < n; i++) a.push(c.s[b + i]);
      return a.length;
    },
  ],
  [
    "pop",
    (c, a) => {
      mutable(c, a, "change");
      return a.pop();
    },
  ],
  [
    "shift",
    (c, a) => {
      mutable(c, a, "change");
      c.charge(a.length);
      return a.shift();
    },
  ],
  [
    "unshift",
    (c, a, b, n) => {
      mutable(c, a, "change");
      c.alloc(8 * n);
      c.charge(a.length + n);
      a.unshift(...c.s.slice(b, b + n));
      return a.length;
    },
  ],
  [
    "includes",
    (c, a, b, n) => {
      const x = arg(c, b, n, 0);
      const from = relIndex(arg(c, b, n, 1), a.length, 0);
      let i = from;
      for (; i < a.length; i++) if (sameValueZero(a[i], x)) break;
      c.charge(i - from);
      return i < a.length;
    },
  ],
  [
    "indexOf",
    (c, a, b, n) => {
      const x = arg(c, b, n, 0);
      const from = relIndex(arg(c, b, n, 1), a.length, 0);
      let i = from;
      for (; i < a.length; i++) if (a[i] === x) break;
      c.charge(i - from);
      return i < a.length ? i : -1;
    },
  ],
  [
    "lastIndexOf",
    (c, a, b, n) => {
      const x = arg(c, b, n, 0);
      let from = a.length - 1;
      if (n > 1) {
        const k = toInt(arg(c, b, n, 1));
        from = k >= 0 ? Math.min(k, a.length - 1) : a.length + k;
      }
      let i = from;
      for (; i >= 0; i--) if (a[i] === x) break;
      c.charge(from - i);
      return i;
    },
  ],
  [
    "slice",
    (c, a, b, n) => {
      const start = relIndex(arg(c, b, n, 0), a.length, 0);
      const end = relIndex(arg(c, b, n, 1), a.length, a.length);
      const len = Math.max(0, end - start);
      c.alloc(arrBytes(len));
      c.charge(len);
      return a.slice(start, end);
    },
  ],
  [
    "splice",
    (c, a, b, n) => {
      mutable(c, a, "change");
      const start = relIndex(arg(c, b, n, 0), a.length, 0);
      const del = n === 0 ? 0 : n === 1 ? a.length - start : Math.min(Math.max(toInt(arg(c, b, n, 1)), 0), a.length - start);
      const items = n > 2 ? c.s.slice(b + 2, b + n) : [];
      c.alloc(arrBytes(del) + 8 * items.length);
      c.charge(a.length - start + items.length);
      return a.splice(start, del, ...items);
    },
  ],
  [
    "join",
    (c, a, b, n) => {
      const sepv = arg(c, b, n, 0);
      const sep = sepv === undefined ? "," : toStr(sepv);
      const r = joinArray(a, sep);
      c.charge(a.length + strCost(r.length));
      c.alloc(strBytes(r.length));
      return r;
    },
  ],
  [
    "toString",
    (c, a) => {
      const r = joinArray(a, ",");
      c.charge(a.length + strCost(r.length));
      c.alloc(strBytes(r.length));
      return r;
    },
  ],
  [
    "concat",
    (c, a, b, n) => {
      let len = a.length;
      for (let i = 0; i < n; i++) {
        const x = c.s[b + i];
        len += Array.isArray(x) ? x.length : 1;
      }
      c.alloc(arrBytes(len));
      c.charge(len);
      const out = a.slice();
      for (let i = 0; i < n; i++) {
        const x = c.s[b + i];
        if (Array.isArray(x)) for (const e of x) out.push(e);
        else out.push(x);
      }
      return out;
    },
  ],
  [
    "reverse",
    (c, a) => {
      mutable(c, a, "change");
      c.charge(a.length);
      return a.reverse();
    },
  ],
  [
    "fill",
    (c, a, b, n) => {
      mutable(c, a, "change");
      const v = arg(c, b, n, 0);
      const start = relIndex(arg(c, b, n, 1), a.length, 0);
      const end = relIndex(arg(c, b, n, 2), a.length, a.length);
      for (let i = start; i < end; i++) a[i] = v;
      c.charge(Math.max(0, end - start));
      return a;
    },
  ],
  [
    "flat",
    (c, a, b, n) => {
      const dv = arg(c, b, n, 0);
      const depth = dv === undefined ? 1 : toInt(dv);
      // count first (bounded by the memory cap: shared sub-arrays can multiply the size)
      const maxLen = Math.floor(c.memoryCap / 8) + 1;
      let len = 0;
      const count = (x: unknown[], d: number): void => {
        if (d > MAX_NESTING) c.fail(`flat(): nested more than ${MAX_NESTING} levels deep`, "RangeError");
        for (const e of x) {
          if (Array.isArray(e) && d < depth) count(e, d + 1);
          else if (++len > maxLen) c.alloc(arrBytes(len));
        }
      };
      count(a, 0);
      c.alloc(arrBytes(len));
      c.charge(len);
      const out: unknown[] = [];
      const fill = (x: unknown[], d: number): void => {
        for (const e of x) {
          if (Array.isArray(e) && d < depth) fill(e, d + 1);
          else out.push(e);
        }
      };
      fill(a, 0);
      return out;
    },
  ],
  [
    "at",
    (c, a, b, n) => {
      const k = toInt(arg(c, b, n, 0));
      return a[k < 0 ? a.length + k : k];
    },
  ],
]);

/** Default sort (no comparator): JS sorts as text. Allowed when every element is a string (or undefined). */
export function defaultSort(c: NativeCtx, a: unknown[]): unknown[] {
  mutable(c, a, "sort");
  const strs: string[] = [];
  let undef = 0;
  for (const x of a) {
    if (x === undefined) undef++;
    else if (typeof x === "string") strs.push(x);
    else {
      c.fail(
        `\`sort()\` without a comparator sorts as text, so [10, 9, 1] becomes [1, 10, 9]: pass a comparator, e.g. \`.sort((a, b) => a - b)\` for numbers (it found ${describeType(x)})`,
        "Unsupported",
      );
    }
  }
  c.charge(strs.length * Math.max(1, Math.ceil(Math.log2(strs.length + 1))));
  strs.sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  let i = 0;
  for (; i < strs.length; i++) a[i] = strs[i];
  for (; i < a.length; i++) a[i] = undefined;
  return a;
}

/** String methods. */
export const STRING_METHODS: ReadonlyMap<string, StrM> = new Map<string, StrM>([
  ["at", (c, s, b, n) => s.at(toInt(arg(c, b, n, 0)))],
  ["charAt", (c, s, b, n) => s.charAt(toInt(arg(c, b, n, 0)))],
  ["charCodeAt", (c, s, b, n) => s.charCodeAt(toInt(arg(c, b, n, 0)))],
  ["codePointAt", (c, s, b, n) => s.codePointAt(toInt(arg(c, b, n, 0)))],
  [
    "indexOf",
    (c, s, b, n) => {
      c.charge(strCost(s.length));
      return s.indexOf(toStr(arg(c, b, n, 0)), toInt(arg(c, b, n, 1)));
    },
  ],
  [
    "lastIndexOf",
    (c, s, b, n) => {
      c.charge(strCost(s.length));
      const p = arg(c, b, n, 1);
      const pn = toNum(p);
      return s.lastIndexOf(toStr(arg(c, b, n, 0)), Number.isNaN(pn) ? Infinity : toInt(pn));
    },
  ],
  [
    "includes",
    (c, s, b, n) => {
      c.charge(strCost(s.length));
      return s.includes(searchStr(c, b, n), toInt(arg(c, b, n, 1)));
    },
  ],
  [
    "startsWith",
    (c, s, b, n) => {
      const x = searchStr(c, b, n);
      c.charge(strCost(x.length));
      return s.startsWith(x, toInt(arg(c, b, n, 1)));
    },
  ],
  [
    "endsWith",
    (c, s, b, n) => {
      const x = searchStr(c, b, n);
      c.charge(strCost(x.length));
      const e = arg(c, b, n, 1);
      return s.endsWith(x, e === undefined ? s.length : toInt(e));
    },
  ],
  [
    "slice",
    (c, s, b, n) => {
      const e = arg(c, b, n, 1);
      const r = s.slice(toInt(arg(c, b, n, 0)), e === undefined ? undefined : toInt(e));
      c.charge(strCost(r.length));
      c.alloc(strBytes(r.length));
      return r;
    },
  ],
  [
    "substring",
    (c, s, b, n) => {
      const e = arg(c, b, n, 1);
      const r = s.substring(toInt(arg(c, b, n, 0)), e === undefined ? undefined : toInt(e));
      c.charge(strCost(r.length));
      c.alloc(strBytes(r.length));
      return r;
    },
  ],
  [
    "split",
    (c, s, b, n) => {
      const sepv = arg(c, b, n, 0);
      const lim = arg(c, b, n, 1);
      const limit = lim === undefined ? undefined : toNum(lim) >>> 0;
      if (sepv === undefined) {
        c.alloc(arrBytes(1) + strBytes(s.length));
        return limit === 0 ? [] : [s];
      }
      const sep = toStr(sepv);
      const r = s.split(sep, limit);
      c.charge(strCost(s.length) + r.length);
      c.alloc(arrBytes(r.length) + 16 * r.length + s.length);
      return r;
    },
  ],
  ["toUpperCase", (c, s) => strResult(c, s.toUpperCase())],
  ["toLowerCase", (c, s) => strResult(c, s.toLowerCase())],
  ["trim", (c, s) => strResult(c, s.trim())],
  ["trimStart", (c, s) => strResult(c, s.trimStart())],
  ["trimEnd", (c, s) => strResult(c, s.trimEnd())],
  ["padStart", (c, s, b, n) => pad(c, s, b, n, true)],
  ["padEnd", (c, s, b, n) => pad(c, s, b, n, false)],
  [
    "repeat",
    (c, s, b, n) => {
      const k = toInt(arg(c, b, n, 0));
      if (k < 0 || k === Infinity) c.fail(`repeat(): invalid count ${k}`, "RangeError");
      if (s.length === 0 || k === 0) return "";
      c.alloc(strBytes(s.length * k)); // before building it: a huge count is a memory error, not a host crash
      c.charge(strCost(s.length * k));
      return s.repeat(k);
    },
  ],
  [
    "concat",
    (c, s, b, n) => {
      let r = s;
      for (let i = 0; i < n; i++) {
        const x = toStr(c.s[b + i]);
        c.alloc(strBytes(r.length + x.length));
        r += x;
      }
      c.charge(strCost(r.length));
      return r;
    },
  ],
  ["toString", (_c, s) => s],
]);

/** The search string of includes/startsWith/endsWith (JS refuses a RegExp here; drones have none). */
function searchStr(c: NativeCtx, b: number, n: number): string {
  return toStr(arg(c, b, n, 0));
}

function strResult(c: NativeCtx, r: string): string {
  c.charge(strCost(r.length));
  c.alloc(strBytes(r.length));
  return r;
}

function pad(c: NativeCtx, s: string, b: number, n: number, start: boolean): string {
  const target = toNum(arg(c, b, n, 0));
  const fv = arg(c, b, n, 1);
  const fill = fv === undefined ? " " : toStr(fv);
  const len = Math.trunc(target);
  if (!(len > s.length) || fill === "") return s;
  c.alloc(strBytes(len)); // before building it
  c.charge(strCost(len));
  return start ? s.padStart(len, fill) : s.padEnd(len, fill);
}

/** Number methods. */
export const NUMBER_METHODS: ReadonlyMap<string, (c: NativeCtx, x: number, b: number, n: number) => unknown> = new Map([
  [
    "toString",
    (c: NativeCtx, x: number, b: number, n: number) => {
      const rv = arg(c, b, n, 0);
      const radix = rv === undefined ? 10 : toInt(rv);
      if (radix < 2 || radix > 36) c.fail("toString() radix must be between 2 and 36", "RangeError");
      if (radix !== 10 && !Number.isInteger(x) && Number.isFinite(x)) {
        c.fail("toString(radix) of a fraction is not exact on every machine: only whole numbers can use a radix", "Unsupported");
      }
      return x.toString(radix);
    },
  ],
  [
    "toFixed",
    (c: NativeCtx, x: number, b: number, n: number) => {
      const d = toInt(arg(c, b, n, 0));
      if (d < 0 || d > 100) c.fail("toFixed() digits must be between 0 and 100", "RangeError");
      return x.toFixed(d);
    },
  ],
]);

export const BOOLEAN_METHODS: ReadonlyMap<string, (c: NativeCtx, x: boolean) => unknown> = new Map([["toString", (_c: NativeCtx, x: boolean) => String(x)]]);

/** Names of every array method a script can call (native and bytecode). */
export const ARRAY_CALLBACK_METHODS = ["map", "filter", "find", "findIndex", "some", "every", "forEach", "reduce", "sort"] as const;
export const ARRAY_METHOD_NAMES: readonly string[] = [...ARRAY_NATIVE.keys(), ...ARRAY_CALLBACK_METHODS].sort();
export const STRING_METHOD_NAMES: readonly string[] = [...STRING_METHODS.keys()].sort();
export const NUMBER_METHOD_NAMES: readonly string[] = [...NUMBER_METHODS.keys()];

/** `obj.hasOwnProperty(k)`, the one Object.prototype method objects have. */
export function hasOwn(o: object, k: unknown): boolean {
  const key = typeof k === "number" ? String(k) : toStr(k);
  if (Array.isArray(o)) return key === "length" || arrayIndex(key) < o.length;
  return Object.prototype.hasOwnProperty.call(o, key);
}

/** Globals that exist in browsers or Node but not for drones, with a reason. */
export const FORBIDDEN_GLOBALS = new Map<string, string>([
  ["window", "drones run without a browser page"],
  ["document", "drones run without a browser page"],
  ["globalThis", "drones have no global object"],
  ["self", "drones have no global object"],
  ["global", "drones have no global object"],
  ["console", "use `log(...)` to write to the drone's log"],
  ["Date", "drones have no clock: count ticks in a variable instead"],
  ["performance", "drones have no clock: count ticks in a variable instead"],
  ["setTimeout", "step() runs once per tick: count ticks to wait"],
  ["setInterval", "step() runs once per tick: count ticks to wait"],
  ["eval", "drones cannot run code from text"],
  ["Function", "drones cannot make functions from text: write `function` or `=>`"],
  ["Promise", "there is nothing to wait for: step() runs once per tick"],
  ["Reflect", "it reaches inside objects; use `Object.keys` and `obj[key]`"],
  ["Proxy", "objects here are plain data"],
  ["Symbol", "use strings as keys"],
  ["Map", "use a plain object `{}` as a map"],
  ["Set", "use a plain object `{}` or an array as a set"],
  ["WeakMap", "use a plain object `{}` as a map"],
  ["BigInt", "drones count with plain numbers"],
  ["Intl", "drones have no locale: format text yourself"],
  ["arguments", "`arguments` is not supported: name the parameters, or use a rest parameter `(...args)`"],
  ["require", "drones cannot load modules"],
  ["fetch", "drones have no network: use `broadcast()` and `neighbors()`"],
]);
