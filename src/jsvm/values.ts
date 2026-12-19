// Script values and the JS conversions on them, done by our own code so that
// no host conversion (which would look up toString/valueOf on a prototype)
// ever runs on a script object.
//
// Script values are plain JS values: numbers, strings, booleans, null,
// undefined, arrays, objects and functions (Fn instances). Objects that a
// script creates have a frozen, empty, null prototype (OBJ_PROTO): there is no
// Object.prototype behind them to read or pollute. Arrays are host arrays (so
// `Array.isArray`, indexing and length are the engine's), but every read of a
// name that would reach Array.prototype goes through the VM's slow path, which
// never hands out a host function. Arrays never have holes.

/** Prototype of every object a script creates: frozen, empty, itself without prototype. */
export const OBJ_PROTO: object = Object.freeze(Object.create(null) as object);

/** A new empty script object. (`Object.create` with a non-null prototype keeps V8's fast maps.) */
export const newObject = (): Record<string, unknown> => Object.create(OBJ_PROTO) as Record<string, unknown>;

/** Kinds of runtime error, named after the JS error a JS engine would throw.
 *  "AssertionError" is the player's own `assert()` failing (as Node's assert names it). */
export type ErrKind = "TypeError" | "ReferenceError" | "RangeError" | "SyntaxError" | "Unsupported" | "Host" | "AssertionError";

export class RuntimeErr extends Error {
  constructor(
    message: string,
    readonly kind: ErrKind = "TypeError",
  ) {
    super(message);
  }
}

/** Base class of callable values. Internals are symbol-keyed: no string property name reaches them. */
export abstract class Fn {
  abstract readonly name: string;
}

export const NATIVE_ID: unique symbol = Symbol("nativeId");

/** A builtin function value (`Math.floor`, `log`): callable. */
export class NativeFn extends Fn {
  readonly [NATIVE_ID]: number;
  constructor(
    id: number,
    readonly name: string,
  ) {
    super();
    this[NATIVE_ID] = id;
  }
}

/** A builtin method read without calling it (`arr.push`). Has a name and a type, like in JS; calling it detached is an error. */
export const METHOD_ON: unique symbol = Symbol("methodOn");

export type MethodOn = "array" | "string" | "number" | "boolean" | "object";

export class MethodFn extends Fn {
  readonly [METHOD_ON]: MethodOn;
  constructor(
    readonly name: string,
    on: MethodOn,
  ) {
    super();
    this[METHOD_ON] = on;
  }
}

const methodFns = new Map<string, MethodFn>();
export function methodFn(on: MethodOn, name: string): MethodFn {
  const key = `${on}.${name}`;
  let m = methodFns.get(key);
  if (!m) methodFns.set(key, (m = new MethodFn(name, on)));
  return m;
}

export function isScriptObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof Fn);
}

/** Names on Object.prototype: reading one from an object is refused (JS would hand out a host function). */
export const OBJECT_PROTO_NAMES: ReadonlySet<string> = new Set(Object.getOwnPropertyNames(Object.prototype));

/** Closures expose their source text under this key (for `String(f)`). */
export const FN_SOURCE: unique symbol = Symbol("source");

/** `String(f)`: the source text for script functions, `[native code]` for builtins (as V8 prints them). */
export function fnToString(f: Fn): string {
  const src = (f as unknown as { [FN_SOURCE]?: string })[FN_SOURCE];
  if (typeof src === "string") return src;
  return `function ${f.name.replace(/^.*\./, "")}() { [native code] }`;
}

export const MAX_NESTING = 1000;

/** A string or value built in one go would pass the memory cap (the VM turns this into a memory error). */
export class MemoryLimitErr extends Error {}

let strLimit = Infinity;
/** Longest string a conversion may build (the VM sets it to the drone's memory cap before running). */
export function setStringLimit(n: number): void {
  strLimit = n;
}

function deepErr(): never {
  throw new RuntimeErr(`a value is nested more than ${MAX_NESTING} levels deep`, "RangeError");
}

/** ToPrimitive for script objects: arrays join, objects give "[object Object]", functions their source. */
export function toPrimitive(v: unknown, depth = 0): string | number | boolean | null | undefined {
  if (v === null || typeof v !== "object") return v as string | number | boolean | null | undefined;
  if (v instanceof Fn) return fnToString(v);
  if (Array.isArray(v)) return joinArray(v, ",", depth);
  const o = v as Record<string, unknown>;
  if (Object.prototype.hasOwnProperty.call(o, "toString") || Object.prototype.hasOwnProperty.call(o, "valueOf")) {
    throw new RuntimeErr("this object has its own `toString` or `valueOf`: drones don't call those when converting; build the text yourself", "Unsupported");
  }
  return "[object Object]";
}

/** Array.prototype.join on a script array (cycles give "", as in V8). */
const joining = new Set<unknown[]>();
export function joinArray(a: readonly unknown[], sep: string, depth = 0): string {
  if (depth > MAX_NESTING) deepErr();
  if (joining.has(a as unknown[])) return "";
  joining.add(a as unknown[]);
  try {
    let out = "";
    for (let i = 0; i < a.length; i++) {
      if (i > 0) out += sep;
      const x = a[i];
      if (x !== undefined && x !== null) out += toStr(x, depth + 1);
      if (out.length > strLimit) throw new MemoryLimitErr(`a string of more than ${strLimit} characters`);
    }
    return out;
  } finally {
    joining.delete(a as unknown[]);
  }
}

/** ToString. */
export function toStr(v: unknown, depth = 0): string {
  if (typeof v === "string") return v;
  if (v === null || typeof v !== "object") return String(v);
  return String(toPrimitive(v, depth));
}

/** ToNumber. */
export function toNum(v: unknown): number {
  if (typeof v === "number") return v;
  if (v === null || typeof v !== "object") return Number(v);
  return Number(toPrimitive(v));
}

/** ToPropertyKey, for a computed key: numbers stay numbers (array indexes), everything else becomes a string. */
export function toKey(k: unknown): string | number {
  if (typeof k === "number" || typeof k === "string") return k;
  return toStr(k);
}

/** Primitive operand for arithmetic and comparison: objects go through our ToPrimitive. */
export function prim(v: unknown): unknown {
  return v !== null && typeof v === "object" ? toPrimitive(v) : v;
}

export function typeOf(v: unknown): string {
  if (v instanceof Fn) return "function";
  return typeof v;
}

export function describeType(v: unknown): string {
  if (v === undefined) return "undefined";
  if (v === null) return "null";
  if (Array.isArray(v)) return "an array";
  if (typeof v === "object") return v instanceof Fn ? "a function" : "an object";
  if (typeof v === "string") return "a string";
  return `a ${typeof v}`;
}

/** How many arguments each Math function checks: 1 or 2, or all of them (-1: min, max, hypot). */
export const MATH_ARITY: Readonly<Record<string, number>> = { floor: 1, ceil: 1, round: 1, abs: 1, sign: 1, sqrt: 1, trunc: 1, pow: 2, min: -1, max: -1, hypot: -1 };

/**
 * The error for a Math function given something other than a number (docs/jsvm.md,
 * "Numbers"). Shared by the run-time check and the compile-time lint, so both say
 * the same. `fn` is "Math.max"; `type` is describeType() of the argument, or
 * "missing" when there are fewer arguments than the function needs; `i` is its
 * position; `args` the source text of every argument, or null when not known (a
 * spread call, or a call from a callback method). Texts that were cut short
 * ("...") are not suggested back.
 */
export function mathArgMessage(fn: string, type: string, i: number, argc: number, args: readonly string[] | null): string {
  const arity = MATH_ARITY[fn.slice(5)] ?? -1;
  const takes = arity === 1 ? "takes a number" : arity === 2 ? "takes two numbers" : "takes numbers";
  if (type === "missing") return `${fn} ${takes}, but it got ${argc === 0 ? "none" : `only ${argc}`}`;
  const text = args?.[i];
  const usable = text !== undefined && !text.endsWith("...") && args!.every((a) => !a.endsWith("..."));
  const what = text !== undefined ? `\`${text}\`` : `argument ${i + 1}`;
  if (type === "undefined") return `${fn} ${takes}, but ${what} is undefined${usable ? `. If it may be missing, give it a default: \`(${text} ?? 0)\`` : ""}`;
  const head = `${fn} ${takes}, not ${type} (${what})`;
  switch (type) {
    case "an array":
      if (arity === -1) return `${head}: ${usable ? `did you mean \`${fn}(${args!.map((a, k) => (k === i ? `...${a}` : a)).join(", ")})\`?` : `spread it, e.g. \`${fn}(...list)\``}`;
      if (arity === 1 && usable) return `${head}: to apply it to each element, use \`${text}.map(${fn})\``;
      return head;
    case "a string":
      return `${head}: convert it first, e.g. \`Number(${usable ? text : "s"})\``;
    case "null":
      return usable ? `${head}: if it may be null, check for that first, or give it a default: \`(${text} ?? 0)\`` : head;
    default:
      return head;
  }
}

/** Canonical array index: "0", "12" (not "01", "-1", "1.5"). */
export function arrayIndex(k: string | number): number {
  if (typeof k === "number") return Number.isInteger(k) && k >= 0 && k < 4294967295 ? k : -1;
  if (k.length === 0 || k.length > 10) return -1;
  const n = Number(k);
  return Number.isInteger(n) && n >= 0 && n < 4294967295 && String(n) === k ? n : -1;
}

/** Formats a value for log() and status(): strings bare at the top level, JS-like literals inside. */
export function show(v: unknown, depth = 0): string {
  if (typeof v === "string") return depth === 0 ? v : JSON.stringify(v);
  if (v === undefined) return "undefined";
  if (v === null || typeof v !== "object") return Object.is(v, -0) ? "-0" : String(v);
  if (v instanceof Fn) return `function ${v.name}`;
  if (depth > 2) return Array.isArray(v) ? "[...]" : "{...}";
  if (Array.isArray(v)) {
    // a position from pos() (an array with its own x and y) prints as {x: 3, y: 4}
    const keys = Object.keys(v);
    if (keys.length > v.length) return "{" + keys.filter((k) => arrayIndex(k) < 0).map((k) => `${k}: ${show((v as unknown as Record<string, unknown>)[k], depth + 1)}`).join(", ") + "}";
  }
  if (Array.isArray(v)) return "[" + v.slice(0, 20).map((x) => show(x, depth + 1)).join(", ") + (v.length > 20 ? ", ..." : "") + "]";
  const keys = Object.keys(v);
  return "{" + keys.slice(0, 20).map((k) => `${k}: ${show((v as Record<string, unknown>)[k], depth + 1)}`).join(", ") + (keys.length > 20 ? ", ..." : "") + "}";
}

/** Strings to code points, as `for...of` and array destructuring see them. */
export function codePoints(s: string): string[] {
  return Array.from(s);
}
