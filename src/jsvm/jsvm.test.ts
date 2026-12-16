// Unit tests for the drone JS subset: semantics (checked against the host JS
// engine running the same code), subset rejection, budget pause and resume,
// breakpoints and stepping, memory cap, determinism.

import { describe, expect, it } from "vitest";
import { testHost as mockHost } from "./testutil";
import type { DroneVM, StepResult, VMLimits } from "../engine/vm";
import { compileProgram, CompileError } from "./compile";
import { JsDroneVM, JsRuntime } from "./vm";

const LIMITS: VMLimits = { instructionBudget: 1_000_000, budgetMode: "abort", memoryCap: 1 << 20 };

function makeVM(source: string, limits: Partial<VMLimits> = {}, host = mockHost()) {
  const rt = new JsRuntime();
  const vm = rt.createDroneVM({ drone: 0, seed: 1, limits: { ...LIMITS, ...limits }, host }) as JsDroneVM;
  const r = vm.load(source, "drone");
  return { vm, host, load: r };
}

/** Run `body` (which must call out(v) for results) in our VM and in the host engine, and compare. */
function sameAsJs(body: string): unknown[] {
  const src = `const results = [];\nfunction out(v) { results.push(v); }\n${body}\nfunction step() {}`;
  const { vm, load } = makeVM(src);
  expect(load.error?.message ?? null).toBeNull();
  const ours = vm.inspectGlobals().results as unknown[];
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const native = new Function(`"use strict";\n${src}\nreturn results;`)() as unknown[];
  const norm = (x: unknown) => JSON.parse(JSON.stringify(x, (_k, v: unknown) => (v === undefined ? null : v))) as unknown;
  expect(norm(ours)).toEqual(norm(native));
  return ours;
}

function compileError(src: string): CompileError {
  try {
    compileProgram(src);
  } catch (e) {
    if (e instanceof CompileError) return e;
    throw e;
  }
  throw new Error(`expected a compile error for: ${src}`);
}

function stepUntilDone(vm: DroneVM, max = 1000): StepResult[] {
  const out: StepResult[] = [];
  for (let i = 0; i < max; i++) {
    const r = vm.step();
    out.push(r);
    if (r.status !== "paused" && r.status !== "suspended") return out;
  }
  throw new Error("did not finish");
}

describe("semantics match JS", () => {
  it("arithmetic, comparison, logic", () => {
    sameAsJs(`
      out(1 + 2 * 3 - 4 / 2); out(7 % 3); out(-7 % 3); out(5 / 2); out(1 / 3);
      out(2 < 3); out(3 <= 3); out("a" < "b"); out(1 === 1); out(1 !== "1");
      out(0 || "x"); out(1 && 2); out(null ?? 5); out(0 ?? 5); out(!0); out(!!"");
      out(true ? "y" : "n"); out(typeof 1); out(typeof "s"); out(typeof undefined); out(typeof null);
      out(typeof step); out(typeof nope); out("n" + 1); out(1 + 2 + "x"); out(-(-3)); out(+"4");
      out(Math.floor(-2.5)); out(Math.round(2.5)); out(Math.round(-2.5)); out(Math.max(1, 9, 3)); out(Math.min());
      out(Math.sign(-4)); out(Math.sqrt(2)); out(Math.trunc(-1.7)); out(Math.abs(-3)); out(Math.ceil(0.1));
    `);
  });

  it("variables, closures and per-iteration bindings", () => {
    sameAsJs(`
      let a = 1; a += 4; a -= 1; a *= 3; a /= 2; a %= 5; out(a);
      let i = 0; out(i++); out(i); out(++i); out(i--); out(--i);
      const fs = [];
      for (let k = 0; k < 3; k++) fs.push(() => k);
      out(fs.map((f) => f()));
      const gs = [];
      for (const x of [10, 20]) gs.push(() => x * 2);
      out(gs.map((g) => g()));
      function counter() { let n = 0; return () => { n++; return n; }; }
      const c1 = counter(), c2 = counter();
      c1(); c1(); out(c1()); out(c2());
      function fib(n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); }
      out(fib(15));
      const later = () => hoisted(2);
      function hoisted(x) { return x * 21; }
      out(later());
      { let outer = 1; { let inner = 2; out(inner); } out(outer); }
    `);
  });

  it("loops, break, continue, early return", () => {
    sameAsJs(`
      let s = 0;
      for (let i = 0; i < 10; i++) { if (i === 3) continue; if (i === 8) break; s += i; }
      out(s);
      let w = 0; while (true) { w++; if (w > 5) break; } out(w);
      function first(xs) { for (const x of xs) { if (x > 2) return x; } return -1; }
      out(first([1, 2, 3, 4])); out(first([]));
      const grid = [];
      for (let y = 0; y < 3; y++) { const row = []; for (let x = 0; x < 3; x++) { if (x === y) continue; row.push(x * 10 + y); } grid.push(row); }
      out(grid);
      for (;;) { break; }
    `);
  });

  it("arrays, objects, destructuring, templates", () => {
    sameAsJs(`
      const xs = [3, 1, 2];
      out(xs.length); out(xs[0]); out(xs[5] ?? "none"); out(xs.includes(2)); out(xs.indexOf(2)); out(xs.indexOf(9));
      xs.push(7, 8); out(xs.pop()); out(xs); out(xs.slice(1, 3)); out(xs.slice(-2)); out(xs.join("-"));
      out(xs.filter((x) => x > 1)); out(xs.find((x) => x > 1)); out(xs.find((x) => x > 100));
      out(xs.findIndex((x) => x === 2)); out(xs.some((x) => x > 6)); out(xs.every((x) => x > 0));
      out(xs.reduce((a, b) => a + b, 0)); out(xs.reduce((a, b) => a * b));
      const o = { x: 1, y: 2, "z w": 3 };
      o.x = 5; o["q"] = 9; out(o); out(o.nope ?? "none"); out(Object.keys(o)); out(Object.values(o));
      const { x: ox, y: oy } = o; out(ox + oy);
      const [p, q, r = 0] = [7, 8]; out([p, q, r]);
      const [, second] = [1, 2]; out(second);
      const name = "bee"; out(\`hello \${name} \${1 + 1} \${[1, 2]}\`);
      out({ a: [1, { b: 2 }] }); out(Array.isArray([])); out(Array.isArray({}));
      xs.length = 1; out(xs);
      const m = {}; m[3] = "three"; m[1] = "one"; m.b = 1; m.a = 2; out(Object.keys(m));
      const holder = { f: (v) => v + 1 }; out(holder.f(1));
      out(String(12)); out(Number("3.5")); out(Math.PI);
      let tot = 0; [1, 2, 3].forEach((v) => { tot += v; }); out(tot);
    `);
  });
});

describe("drone API", () => {
  it("is 0-based: id(), neighbour ids and plan()[id()]", () => {
    const host = mockHost();
    host.neighborList = [{ id: 1, dx: 1, dy: 0, dist: 1, data: { k: 5 } }];
    const rt = new JsRuntime();
    const vm = rt.createDroneVM({ drone: 0, seed: 1, limits: LIMITS, host: { ...host, id: () => 0 } }) as JsDroneVM;
    vm.loadPlan([{ x: 2, y: 4 }, { x: 9, y: 9 }]);
    const load = vm.load(
      `let me = null; let n = null; let p = null; let q = null;
       function step() {
         me = plan()[id()];
         const [x, y] = pos();
         p = [x, y];
         q = pos();
         n = neighbors()[0];
         move(1, 0); light(1, 2, 3); broadcast("hi", { a: [1] }); status("ok"); log("x", 1, [2]);
       }`,
      "drone",
    );
    expect(load).toEqual({ ok: true });
    expect(vm.step().status).toBe("ok");
    const g = vm.inspectGlobals();
    expect(g.me).toEqual({ x: 2, y: 4 });
    expect(g.n).toEqual({ id: 1, dx: 1, dy: 0, dist: 1, data: { k: 5 } });
    expect(g.p).toEqual([3, 4]);
    expect(g.q).toEqual({ x: 3, y: 4 }); // the inspector shows a position as {x, y}
    expect(host.moves).toEqual([[1, 0]]);
    expect(host.broadcasts).toEqual([["hi", { a: [1] }]]);
    expect(host.logs).toEqual(["x 1 [1, 2]".replace("[1, 2]", "[2]")]);
  });

  it("plan() data is read-only", () => {
    const { vm } = makeVM("function step() {}");
    vm.loadPlan([{ x: 1 }]);
    vm.load("function step() { plan()[0].x = 5; }", "drone");
    const r = vm.step();
    expect(r.status).toBe("error");
    expect(r.status === "error" && r.error.message).toMatch(/drone:1: this value is read-only/);
  });

  it("init() runs after the top level, and top-level code can call the API", () => {
    const { vm, host } = makeVM(`const me = id(); let t = 0; function init() { t = 10; log("init", me); } function step() { t++; }`);
    expect(host.logs).toEqual(["init 100"]);
    vm.step();
    expect(vm.inspectGlobals()).toEqual({ me: 100, t: 11 });
  });
});

describe("friendly errors", () => {
  const runErr = (src: string): string => {
    const { vm, load } = makeVM(src);
    expect(load.ok, load.error?.message).toBe(true);
    const r = vm.step();
    if (r.status !== "error") throw new Error(`expected an error, got ${r.status}`);
    return r.error.message;
  };

  it("undefined names suggest a close match", () => {
    expect(runErr("function step() {\n  const me = 1;\n  move(mee, 0);\n}")).toBe("drone:3: `mee` is not defined; did you mean `me`?");
    expect(runErr("function step() { nieghbors(); }")).toBe("drone:1: `nieghbors` is not defined; did you mean `neighbors`?");
    expect(runErr("function step() { cnt = 1; }")).toMatch(/`cnt` is not declared: declare it first with `let cnt = \.\.\.`/);
  });

  it("member access on undefined names the expression", () => {
    expect(runErr("let me = undefined;\nfunction step() { light(me.x, 0, 0); }")).toBe("drone:2: cannot read `x` of undefined (`me` is undefined)");
    expect(runErr("function step() { const p = [undefined]; return p[0].y; }")).toBe("drone:1: cannot read `y` of undefined (`p[0]` is undefined)");
    expect(runErr("function step() { const o = null; o.k = 1; }")).toBe("drone:1: cannot set `k` of null (`o` is null)");
  });

  it("calls, arrays, recursion", () => {
    expect(runErr("function step() { const f = 3; f(); }")).toBe("drone:1: `f` is not a function (it is a number)");
    expect(runErr("function step() { [1].mapp((x) => x); }")).toMatch(/arrays have no method `mapp`; did you mean `map`\?/);
    expect(runErr("function step() { [1].map(3); }")).toMatch(/`map\(\)` needs a function/);
    expect(runErr("function f(n) { return f(n + 1); }\nfunction step() { f(0); }")).toMatch(/drone:1: too much recursion/);
    expect(runErr("function step() { for (const x of 5) {} }")).toMatch(/`5` is a number, not an array/);
    expect(runErr("function step() { const [a] = undefined; }")).toMatch(/cannot destructure `undefined`/);
  });

  it("errors inside array callbacks report the player's line", () => {
    expect(runErr("function step() {\n  [{}, {}].map((v) => v.q?.r);\n}")).toBe("drone:2: `v` has no property `q` (it is empty). If it may be missing, write `v.q ?? fallback`");
    expect(runErr("function step() {\n  [{}, {}].map((v) => v.q.r ?? 0);\n}")).toBe("drone:2: cannot read `r` of undefined (`v.q` is undefined)");
  });
});

describe("subset rejection", () => {
  const cases: [string, RegExp][] = [
    ["var x = 1;", /`var` is not supported/],
    ["let a = 1; if (a == 1) {}", /use `===` instead of `==`/],
    ["let a = 1; if (a != 1) {}", /use `!==` instead of `!=`/],
    ["function f() { return this; }", /`this` is not supported/],
    ["class A {}", /`class` is not supported/],
    ["const d = new Map();", /`new` is not supported/],
    ["async function f() {}", /`async` functions are not supported/],
    ["function* g() {}", /generators/],
    ["try { } catch (e) { }", /`try` is not supported/],
    ["throw 1;", /`throw` is not supported/],
    ["const o = { get x() { return 1; } };", /getters and setters/],
    ["eval('1');", /`eval` is not available/],
    ["const r = /ab+/;", /regular expressions/],
    ["const o = {}; delete o.x;", /`delete` is not supported/],
    ["const t = Date.now();", /`Date` is not available: drones have no clock/],
    ["window.x = 1;", /`window` is not available/],
    ["const r = Math.random();", /use `random\(\)`/],
    ["const r = Math.sin(1);", /`Math.sin` is not available/],
    ["const c = 1; c = 2;", /`c` is a constant/],
    ["function f() { return x; let x = 1; }", /`x` is used before its declaration/],
    ["let x = 1 x", /syntax error/],
    ["for (const k in {}) {}", /`for \.\.\. in` is not supported/],
  ];
  for (const [src, re] of cases) {
    it(src, () => {
      const e = compileError(src);
      expect(e.message).toMatch(re);
      expect(e.line).toBeGreaterThanOrEqual(1);
      expect(e.column).toBeGreaterThanOrEqual(1);
    });
  }

  it("reports line and column through load()", () => {
    const { load } = makeVM("function step() {\n  var x = 1;\n}");
    expect(load.ok).toBe(false);
    expect(load.error).toEqual({ message: "drone:2: `var` is not supported: use `let` (or `const` if it never changes) (column 3)", line: 2 });
  });
});

describe("budget", () => {
  const LOOP = `
let total = 0;
function work(n) {
  let acc = 0;
  for (let i = 0; i < n; i++) {
    acc += i;
  }
  return acc;
}
function step() {
  total = work(1000);
  move(1, 0);
}`;

  it("abort mode: step() is cut off and the next tick starts fresh", () => {
    const { vm, host } = makeVM(LOOP, { instructionBudget: 500 });
    const r = vm.step();
    expect(r).toMatchObject({ status: "budget", instructions: 500 });
    expect([5, 6]).toContain(r.status === "budget" && r.line); // the loop header or its body
    expect(host.moves).toEqual([]);
    expect(vm.inspectGlobals().total).toBe(0);
  });

  it("yield mode: step() pauses mid-function and resumes next tick with the same result", () => {
    const straight = makeVM(LOOP);
    const full = straight.vm.step();
    expect(full.status).toBe("ok");
    const used = full.status === "ok" ? full.instructions : 0;
    const { vm, host } = makeVM(LOOP, { instructionBudget: 700, budgetMode: "yield" });
    const results = stepUntilDone(vm);
    expect(results.slice(0, -1).every((r) => r.status === "suspended")).toBe(true);
    expect(results.at(-1)!.status).toBe("ok");
    expect(results.length).toBe(Math.ceil(used / 700));
    // the call stack is held mid-function while suspended
    expect(vm.inspectGlobals().total).toBe(499500);
    expect(host.moves).toEqual([[1, 0]]);
    const total = results.reduce((n, r) => n + ("instructions" in r ? r.instructions : 0), 0);
    expect(total).toBe(used);
  });

  it("an infinite loop costs exactly one budget per tick", () => {
    const { vm } = makeVM("function step() { while (true) {} }", { instructionBudget: 1000 });
    for (let i = 0; i < 3; i++) expect(vm.step()).toMatchObject({ status: "budget", instructions: 1000, line: 1 });
  });

  it("call stack and locals are visible while suspended", () => {
    const { vm } = makeVM(LOOP, { instructionBudget: 300, budgetMode: "yield" });
    expect(vm.step().status).toBe("suspended");
    const stack = vm.getCallStack().map((f) => [f.name, f.line]);
    expect(stack.map((f) => f[0])).toEqual(["work", "step"]);
    expect([5, 6]).toContain(stack[0]![1]);
    expect(stack[1]![1]).toBe(11);
    const locals = vm.getLocals();
    expect(locals.find((l) => l.name === "n")).toMatchObject({ frame: 0, value: 1000 });
    expect(locals.find((l) => l.name === "i")?.frame).toBe(0);
  });
});

describe("debugger", () => {
  const SRC = `let t = 0;
function helper(v) {
  const doubled = v * 2;
  return doubled + 1;
}
function step() {
  t++;
  const a = helper(t);
  const b = [1, 2].map((x) => x + a);
  move(1, 0);
}`;

  it("breakpoint pauses before the line; locals and stack are readable", () => {
    const { vm } = makeVM(SRC);
    vm.setBreakpoints!([4]);
    const r = vm.step();
    expect(r).toMatchObject({ status: "paused", line: 4, depth: 2, reason: "breakpoint" });
    expect(vm.getCallStack!().map((f) => `${f.name}:${f.line}`)).toEqual(["helper:4", "step:8"]);
    const locals = vm.getLocals!();
    expect(locals.filter((l) => l.frame === 0).map((l) => [l.name, l.value])).toEqual([
      ["v", 1],
      ["doubled", 2],
    ]);
    expect(vm.step().status).toBe("ok");
  });

  it("step into / over / out walk the lines like a debugger", () => {
    const { vm } = makeVM(SRC);
    vm.setBreakpoints!([7]);
    const lines: string[] = [];
    let r = vm.step();
    expect(r).toMatchObject({ status: "paused", line: 7 });
    vm.setBreakpoints!([]);
    const cmd = (mode: "into" | "over" | "out") => {
      vm.setStepMode!(mode);
      r = vm.step();
      lines.push(r.status === "paused" ? `${mode}->${r.line}@${r.depth}` : `${mode}->${r.status}`);
    };
    cmd("over"); // 7 -> 8
    cmd("into"); // into helper: 3
    cmd("over"); // 4
    cmd("out"); // back in step: still on line 8? no line event until the next statement: 9
    cmd("into"); // into the arrow callback (line 9, depth 4: step > Array.map > arrow)
    cmd("out"); // out of the callback: next line event in a caller frame of depth < 4... Array.map has no lines, so step:10
    cmd("over"); // ends step()
    expect(lines).toEqual(["over->8@1", "into->3@2", "over->4@2", "out->9@1", "into->9@3", "out->10@1", "over->ok"]);
    expect(vm.getCallStack!()).toEqual([]);
  });

  it("instruction counts are identical with and without the debugger", () => {
    const plain = makeVM(SRC);
    const dbg = makeVM(SRC);
    for (let tick = 0; tick < 5; tick++) {
      const a = plain.vm.step();
      dbg.vm.setStepMode!("into");
      let r = dbg.vm.step();
      let pauses = 0;
      while (r.status === "paused") {
        pauses++;
        r = dbg.vm.step();
      }
      expect(pauses).toBeGreaterThan(5);
      expect(r).toEqual(a);
    }
    expect(dbg.vm.inspectGlobals()).toEqual(plain.vm.inspectGlobals());
  });
});

describe("memory", () => {
  it("a growing array hits the cap with a memory error and the drone is dead", () => {
    const { vm } = makeVM("const hog = [];\nfunction step() {\n  for (let i = 0; i < 1000; i++) hog.push([i, i, i]);\n}", { memoryCap: 64 * 1024 });
    let r: StepResult = vm.step();
    for (let i = 0; i < 50 && r.status === "ok"; i++) r = vm.step();
    expect(r.status).toBe("memory");
    expect(r.status === "memory" && r.error.message).toMatch(/drone:3: not enough memory/);
    expect(vm.step()).toEqual({ status: "dead" });
  });

  it("temporary garbage does not count", () => {
    const { vm } = makeVM("function step() { for (let i = 0; i < 2000; i++) { const t = [i, i, i, i]; } }", { memoryCap: 64 * 1024 });
    for (let i = 0; i < 20; i++) expect(vm.step().status).toBe("ok");
    expect(vm.memoryUsed()).toBeLessThan(4096);
  });
});

describe("determinism", () => {
  const SRC = `
let log2 = [];
let o = {};
function step() {
  const r = random();
  o["k" + Math.floor(r * 10)] = (o["k" + Math.floor(r * 10)] ?? 0) + 1;
  log2.push(Math.floor(r * 1000));
  if (log2.length > 50) log2 = log2.slice(25);
}`;
  it("same seed, same state; different seed, different state", () => {
    const run = (seed: number) => {
      const rt = new JsRuntime();
      const vm = rt.createDroneVM({ drone: 0, seed, limits: LIMITS, host: mockHost() });
      vm.load(SRC, "drone");
      const counts: number[] = [];
      for (let i = 0; i < 200; i++) {
        const r = vm.step();
        counts.push("instructions" in r ? r.instructions : -1);
      }
      return JSON.stringify([vm.inspectGlobals(), counts, vm.memoryUsed()]);
    };
    expect(run(7)).toBe(run(7));
    expect(run(7)).not.toBe(run(8));
  });
});

describe("interpreter dispatch", () => {
  it("the literal case labels in vm.ts match opcodes.ts", async () => {
    const { readFileSync } = await import("node:fs");
    const O = await import("./opcodes");
    const src = readFileSync(new URL("./vm.ts", import.meta.url), "utf8");
    const cases = [...src.matchAll(/case (\d+): (?:\{ )?\/\/ ([A-Z_0-9]+)/g)];
    expect(cases.length).toBeGreaterThan(60);
    for (const [, n, name] of cases) expect([name, (O as unknown as Record<string, number>)[name!]]).toEqual([name, Number(n)]);
    for (const [, n, name] of src.matchAll(/(\d+) \/\* ([A-Z_0-9]+) \*\//g)) expect((O as unknown as Record<string, number>)[name!]).toBe(Number(n));
  });
});
