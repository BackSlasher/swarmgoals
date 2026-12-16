// The builtins a drone script can call: the drone API, the deterministic part
// of Math, and a few helpers. The compiler resolves them by name to an id
// (CALLN id argc), so a call costs one instruction plus any per-element work
// (see `cost` in the natives below).

/** What natives need from the VM. */
export interface NativeCtx {
  /** Value stack; arguments are s[base .. base + argc). */
  s: unknown[];
  /** Charge extra instructions (per-element work in natives). */
  charge(n: number): void;
  /** Charge bytes of new memory (arrays, strings) against the cap. */
  alloc(bytes: number): void;
  /** Throw a friendly runtime error at the current line. */
  fail(message: string): never;
  /** The drone API (0-based ids). */
  api: DroneApi;
}

export interface DroneApi {
  id(): number;
  pos(): [number, number];
  move(dx: number, dy: number): void;
  stop(): void;
  neighbors(): unknown[];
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

const num = (c: NativeCtx, v: unknown, fn: string, what = "a number"): number => {
  if (typeof v !== "number") c.fail(`${fn} expects ${what}, got ${describeType(v)}`);
  return v;
};

export function describeType(v: unknown): string {
  if (v === undefined) return "undefined";
  if (v === null) return "null";
  if (Array.isArray(v)) return "an array";
  if (typeof v === "object") return v instanceof Fn ? "a function" : "an object";
  if (typeof v === "string") return "a string";
  return `a ${typeof v}`;
}

/** Base class of callable values (Closure in the VM, NativeFn here). */
export abstract class Fn {
  abstract readonly name: string;
}

export class NativeFn extends Fn {
  constructor(
    readonly id: number,
    readonly name: string,
  ) {
    super();
  }
}

/** Formats a value for log() and template literals in messages. */
export function show(v: unknown, depth = 0): string {
  if (typeof v === "string") return depth === 0 ? v : JSON.stringify(v);
  if (v === undefined) return "undefined";
  if (v === null || typeof v !== "object") return String(v);
  if (v instanceof Fn) return `function ${v.name}`;
  if (depth > 2) return Array.isArray(v) ? "[...]" : "{...}";
  if (Array.isArray(v)) return "[" + v.slice(0, 20).map((x) => show(x, depth + 1)).join(", ") + (v.length > 20 ? ", ..." : "") + "]";
  const keys = Object.keys(v);
  return "{" + keys.slice(0, 20).map((k) => `${k}: ${show((v as Record<string, unknown>)[k], depth + 1)}`).join(", ") + (keys.length > 20 ? ", ..." : "") + "}";
}

const arg = (c: NativeCtx, base: number, argc: number, i: number): unknown => (i < argc ? c.s[base + i] : undefined);

const math1 = (name: string, f: (x: number) => number): NativeDef => ({
  name: `Math.${name}`,
  impl: (c, b, n) => f(num(c, arg(c, b, n, 0), `Math.${name}()`)),
});

const mathN = (name: string, f: (...xs: number[]) => number): NativeDef => ({
  name: `Math.${name}`,
  impl: (c, b, n) => {
    const xs: number[] = [];
    for (let i = 0; i < n; i++) xs.push(num(c, c.s[b + i], `Math.${name}()`));
    c.charge(n);
    return f(...xs);
  },
});

export const NATIVES: readonly NativeDef[] = [
  // ---- drone API
  { name: "id", host: true, impl: (c) => c.api.id() },
  {
    name: "pos",
    host: true,
    impl: (c) => {
      c.alloc(32);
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
  {
    name: "neighbors",
    host: true,
    impl: (c) => {
      const ns = c.api.neighbors();
      c.alloc(16 + ns.length * 56);
      return ns;
    },
  },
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
      c.api.light(Number(arg(c, b, n, 0)), Number(arg(c, b, n, 1)), Number(arg(c, b, n, 2)));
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
  // ---- Math (deterministic subset: exactly specified by IEEE 754 / ECMAScript)
  math1("floor", Math.floor),
  math1("ceil", Math.ceil),
  math1("round", Math.round),
  math1("abs", Math.abs),
  math1("sign", Math.sign),
  math1("sqrt", Math.sqrt),
  math1("trunc", Math.trunc),
  mathN("min", Math.min),
  mathN("max", Math.max),
  // ---- helpers
  {
    name: "Object.keys",
    impl: (c, b, n) => {
      const o = arg(c, b, n, 0);
      if (o === null || typeof o !== "object" || o instanceof Fn) c.fail(`Object.keys() expects an object, got ${describeType(o)}`);
      const ks = Object.keys(o as object);
      c.charge(ks.length);
      c.alloc(16 + ks.length * 8);
      return ks;
    },
  },
  {
    name: "Object.values",
    impl: (c, b, n) => {
      const o = arg(c, b, n, 0);
      if (o === null || typeof o !== "object" || o instanceof Fn) c.fail(`Object.values() expects an object, got ${describeType(o)}`);
      const vs = Object.values(o as object);
      c.charge(vs.length);
      c.alloc(16 + vs.length * 8);
      return vs;
    },
  },
  { name: "Array.isArray", impl: (c, b, n) => Array.isArray(arg(c, b, n, 0)) },
  { name: "String", impl: (c, b, n) => (n === 0 ? "" : show(arg(c, b, n, 0))) },
  { name: "Number", impl: (c, b, n) => (n === 0 ? 0 : Number(arg(c, b, n, 0))) },
];

export const NATIVE_ID = new Map(NATIVES.map((d, i) => [d.name, i]));

/** Global builtin functions (callable by bare name). */
export const GLOBAL_FUNCTIONS = new Set(NATIVES.filter((d) => !d.name.includes(".")).map((d) => d.name));

/** Namespaces with callable members (Math.floor...). */
export const NAMESPACES = new Set(["Math", "Object", "Array"]);

/** Constant members of namespaces. */
export const NAMESPACE_CONSTANTS = new Map<string, number>([["Math.PI", Math.PI]]);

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
  ["eval", "`eval` is not available"],
  ["Function", "`Function` is not available"],
  ["Promise", "there is nothing to wait for: step() runs once per tick"],
  ["JSON", "`JSON` is not available"],
  ["Reflect", "`Reflect` is not available"],
  ["Proxy", "`Proxy` is not available"],
  ["Symbol", "`Symbol` is not available"],
  ["Map", "use a plain object `{}` as a map"],
  ["Set", "use a plain object `{}` or an array as a set"],
  ["arguments", "`arguments` is not supported: name the parameters"],
  ["require", "drones cannot load modules"],
  ["fetch", "drones have no network: use `broadcast()` and `neighbors()`"],
]);
