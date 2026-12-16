// The sandbox: a script reaches no host object, function or prototype; it
// cannot pollute a prototype; deep recursion and deep data hit friendly
// limits rather than the host's stack; big strings and arrays are bounded by
// the memory cap before they are built; and engine data it is handed cannot
// be changed under the engine.

import { describe, expect, it } from "vitest";
import type { Neighbor } from "../engine/vm";
import { compileError, makeVM, runOurs, testHost } from "./testutil";
import { JsRuntime, type JsDroneVM } from "./vm";

const frozenInbox = () => Object.freeze({ list: Object.freeze([1]) }) as unknown as Neighbor["data"];

function fails(body: string, kind: string, re: RegExp, limits = {}) {
  const r = runOurs(body, limits);
  expect(r.error, `${body}\n${r.message}`).toBe(kind);
  expect(r.message).toMatch(re);
}

describe("no way to host objects", () => {
  it("global escape hatches are compile errors", () => {
    for (const [src, re] of [
      ["globalThis.x = 1;", /`globalThis` is not available/],
      ["const F = Function;", /`Function` is not available/],
      ["eval('1');", /`eval` is not available/],
      ["const r = Reflect;", /`Reflect` is not available/],
      ["const p = new Proxy({}, {});", /`new` is not supported|`Proxy`/],
      ["function f() { return this; }", /`this` is not supported/],
      ["const o = {}; o.__proto__ = null;", /`__proto__` is not supported/],
      ["const o = { __proto__: null };", /__proto__/],
      ["const m = Math; m.x = 1;", /through its members/],
      ["import x from 'y';", /syntax error|import/],
      ["const r = require('fs');", /`require` is not available/],
    ] as [string, RegExp][]) {
      expect(compileError(src).message, src).toMatch(re);
    }
  });

  it("__proto__ through computed keys, in any spelling, is refused", () => {
    for (const body of [`const o = {}; out(o["__proto__"]);`, `const o = {}; out(o[["__proto__"]]);`, `const o = {}; const k = "__pro" + "to__"; o[k] = { polluted: 1 };`, `const o = {}; const k = ["__proto__"]; o[k] = 1;`])
      fails(body, "Unsupported", /`__proto__` is not supported/);
    expect(runOurs(`out("__proto__" in {});`).out).toEqual(["true"]); // as in JS (inherited); nothing is reached
    fails(`out(JSON.parse('{"__proto__": {"x": 1}}'));`, "Unsupported", /`__proto__` key/);
  });

  it("constructor, prototype and function internals are unreachable", () => {
    for (const [base, kind] of [["[]", "arrays"], ['""', "strings"], ["(1)", "numbers"], ["(() => 1)", "functions"], ["Math.floor", "functions"], ["[].push", "functions"]]) {
      fails(`const k = "constructor"; out(${base}[k]);`, "Unsupported", new RegExp(`${kind} have no \`constructor\``));
    }
    for (const k of ["prototype", "call", "apply", "bind", "length", "caller"]) fails(`function f() {} const k = "${k}"; out(f[k]);`, "Unsupported", /functions have no/);
    for (const k of ["constructor", "toString", "valueOf", "__defineGetter__", "__lookupGetter__", "isPrototypeOf"]) fails(`const o = {}; const k = "${k}"; out(o[k]);`, "Unsupported", /not supported/);
  });

  it("script objects have no host prototype at all", () => {
    const { vm } = makeVM(`const o = { a: 1 }; const arr = [o]; const parsed = JSON.parse('{"b": {"c": 2}}'); function step() {}`);
    const o = vm.globalValue("o") as object;
    const parsed = vm.globalValue("parsed") as { b: object };
    for (const x of [o, parsed, parsed.b]) {
      expect(Object.getPrototypeOf(x)).not.toBe(Object.prototype);
      expect(Object.isFrozen(Object.getPrototypeOf(x))).toBe(true);
      expect(Object.getPrototypeOf(Object.getPrototypeOf(x))).toBeNull();
    }
  });

  it("objects from the engine (frozen inbox data with Object.prototype) don't leak it", () => {
    const data = JSON.parse('{"k": {"inner": [1, {"z": 2}]}}');
    const freeze = (v: unknown): unknown => (v && typeof v === "object" ? (Object.values(v).forEach(freeze), Object.freeze(v)) : v);
    freeze(data);
    const host = testHost({ neighbors: (): Neighbor[] => [{ id: 1, dx: 1, dy: 0, dist: 1, data }] });
    for (const expr of ["n.data.constructor", "n.data.k.inner[1].constructor", 'n.data["toString"]', "n.constructor", "n.data.k.valueOf", "({ ...n.data }).constructor"]) {
      const { vm } = makeVM(`function step() { const n = neighbors()[0]; log(typeof ${expr}); }`, {}, host);
      const r = vm.step();
      expect(r.status, expr).toBe("error");
      expect((r as { error: { message: string } }).error.message).toMatch(/not supported/);
    }
  });

  it("prototype pollution is impossible: no write reaches a shared prototype", () => {
    const tries = `
      const o = {}; const a = [];
      for (const k of ["toString", "valueOf", "hasOwnProperty", "constructor", "x"]) { o[k] = 1; }
      const p = JSON.parse('{"a": 1}'); const q = { ...p, polluted: true };
      out(({}).polluted ?? "none"); out(({}).x ?? "none"); out([].x ?? "none"); out("polluted" in {});
    `;
    const r = runOurs(tries);
    expect(r.error, r.message).toBeNull();
    expect(r.out).toEqual(['"none"', '"none"', '"none"', "false"]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).x).toBeUndefined();
    expect(([] as unknown as Record<string, unknown>).x).toBeUndefined();
    expect(Object.prototype.toString).toBe(Object.prototype.toString);
  });
});

describe("friendly limits instead of host stack overflows", () => {
  it("deep recursion, directly and through callbacks", () => {
    fails("function f(n) { return f(n + 1) + 1; } f(0);", "RangeError", /too much recursion: more than 1000 nested calls/);
    fails("function f(n) { return [1].map(() => f(n + 1)); } f(0);", "RangeError", /too much recursion/);
    fails("const f = (n) => [n, 1].sort((a, b) => f(a) - b); f(1);", "RangeError", /too much recursion/);
  });

  it("deeply nested data: conversion, JSON and flat", () => {
    const deep = "let a = []; for (let i = 0; i < 100000; i++) a = [a];";
    fails(`${deep} out(String(a).length);`, "RangeError", /nested more than 1000 levels/);
    fails(`${deep} out(JSON.stringify(a).length);`, "RangeError", /nested more than 1000 levels/);
    fails(`${deep} out(a.flat(Infinity).length);`, "RangeError", /nested more than 1000 levels/);
    fails(`${deep} out(a.join().length);`, "RangeError", /nested more than 1000 levels/);
  });

  it("deeply nested source is a compile error, not a crash", () => {
    const e = compileError(`const x = ${"(".repeat(20000)}1${")".repeat(20000)};`);
    expect(e.message).toMatch(/nested|syntax error/);
  });

  it("the inspector and memory walk survive deep data", () => {
    const { vm, load } = makeVM("let a = []; for (let i = 0; i < 200000; i++) a = [a]; function step() {}", { memoryCap: 1 << 26 });
    expect(load.ok, load.error?.message).toBe(true);
    expect(vm.memoryUsed()).toBeGreaterThan(200000 * 32);
    expect(JSON.stringify(vm.inspectGlobals()).length).toBeLessThan(10000);
  });
});

describe("memory cap bounds strings and arrays before they are built", () => {
  const cap = { memoryCap: 1 << 22 };
  const memory = (body: string) => fails(body, "Memory", /not enough memory/, cap);
  it("strings", () => {
    memory('let s = "x"; for (;;) s += s;');
    memory('out("x".repeat(1e9).length);');
    memory('out("x".padStart(1e9).length);');
    memory('out("ab".padEnd(2 ** 30, "cd").length);');
    memory('const s = "ab".repeat(1000); const parts = []; for (let i = 0; i < 100000; i++) parts.push(s); out(parts.join("").length);');
  });

  it("arrays, including shared sub-arrays (a DAG) that multiply on flattening or joining", () => {
    const dag = "let a = [1, 2, 3, 4, 5, 6, 7, 8]; for (let i = 0; i < 40; i++) a = [a, a];";
    memory(`${dag} out(a.join().length);`);
    memory(`${dag} out(\`\${a}\`.length);`);
    memory(`${dag} out(a.flat(Infinity).length);`);
    fails(`${dag} out(JSON.stringify(a).length);`, "RangeError", /would be longer than/, cap);
    memory('let a = ["xxxxxxxxxxxxxxxx"]; for (let i = 0; i < 40; i++) a = a.concat(a);');
    memory("let o = {}; for (let i = 0; i < 1e6; i++) o['k' + i] = i;");
    fails("const a = []; a[1e9] = 1;", "Unsupported", /too far past the end/, cap);
    fails("const a = []; a.length = 1e9;", "Unsupported", /can only be made shorter/, cap);
    fails("const a = [1]; for (let i = 0; i < 30; i++) a.push(...a);", "RangeError", /too many arguments in a spread call/, cap);
  });
});

describe("engine data handed to scripts", () => {
  it("plan() data and neighbour inboxes are read-only, with a clear message", () => {
    const rt = new JsRuntime();
    const vm = rt.createDroneVM({ drone: 0, seed: 1, limits: { instructionBudget: 1e6, budgetMode: "abort", memoryCap: 1 << 20 }, host: testHost({ neighbors: () => [{ id: 1, dx: 1, dy: 0, dist: 1, data: frozenInbox() }] }) }) as JsDroneVM;
    vm.loadPlan([{ x: 1 }, [2]]);
    expect(vm.load("function step() {}", "drone").ok).toBe(true);
    for (const stmt of ["plan()[0].x = 5;", "plan().push(1);", "plan()[1].sort((a, b) => a - b);", "plan().length = 0;", "plan()[1][0] = 9;", "neighbors()[0].data.list.push(2);", "neighbors()[0].data.y = 1;", "plan().splice(0, 1);", "plan().reverse();", "plan()[1].fill(0);"]) {
      const v = rt.createDroneVM({ drone: 0, seed: 1, limits: { instructionBudget: 1e6, budgetMode: "abort", memoryCap: 1 << 20 }, host: testHost({ neighbors: () => [{ id: 1, dx: 1, dy: 0, dist: 1, data: frozenInbox() }] }) }) as JsDroneVM;
      v.loadPlan([{ x: 1 }, [2]]);
      expect(v.load(`function step() { ${stmt} }`, "drone").ok).toBe(true);
      const r = v.step();
      expect(r.status, stmt).toBe("error");
      expect((r as { error: { message: string } }).error.message, stmt).toMatch(/read-only/);
    }
  });

  it("copies are writable, and what a script changes never reaches the engine", () => {
    const inbox = Object.freeze({ v: Object.freeze([1, 2]) }) as unknown as Neighbor["data"];
    const position: [number, number] = [3, 4];
    const host = testHost({ neighbors: () => [{ id: 1, dx: 1, dy: 0, dist: 1, data: inbox }], pos: () => position });
    const { vm } = makeVM(
      `function step() {
        const n = neighbors()[0]; n.dx = 99; n.data = null;
        const p = [...pos()]; p[0] = 99; p.push(5);
        const mine = [...neighbors()[0].data.v]; mine.push(3);
        const copy = JSON.parse(JSON.stringify([])); copy.push(1);
        log(JSON.stringify([neighbors()[0].dx, neighbors()[0].data, pos(), mine, copy]));
      }`,
      {},
      host,
    );
    expect(vm.step().status).toBe("ok");
    expect(JSON.parse(host.logs[0]!)).toEqual([1, { v: [1, 2] }, [3, 4], [1, 2, 3], [1]]);
    // pos() itself is read-only, so its elements and x, y never disagree
    for (const stmt of ["pos()[0] = 1", "pos().x = 1", "pos().push(5)"]) {
      const r = makeVM(`function step() { ${stmt}; }`, {}, host).vm.step();
      expect(r.status, stmt).toBe("error");
      expect((r as { error: { message: string } }).error.message, stmt).toMatch(/read-only: it comes from plan\(\), pos\(\)/);
    }
    expect(position).toEqual([3, 4]);
    expect(inbox).toEqual({ v: [1, 2] });
  });

  it("broadcast payloads are bounded before the engine serialises them", () => {
    const { vm } = makeVM('function step() { let a = [1, 2, 3, 4, 5, 6, 7, 8]; for (let i = 0; i < 40; i++) a = [a, a]; broadcast("k", a); }', { memoryCap: 1 << 20 });
    const r = vm.step();
    expect(r.status).toBe("error");
    expect((r as { error: { message: string } }).error.message).toMatch(/longer than/);
  });

  it("copy-on-handoff mode gives mutable copies and the same results", () => {
    const inbox = Object.freeze({ v: Object.freeze([1, 2]) }) as unknown as Neighbor["data"];
    const rt = new JsRuntime({ hostData: "copy" });
    const host = testHost({ neighbors: () => [{ id: 1, dx: 1, dy: 0, dist: 1, data: inbox }] });
    const vm = rt.createDroneVM({ drone: 0, seed: 1, limits: { instructionBudget: 1e6, budgetMode: "abort", memoryCap: 1 << 20 }, host }) as JsDroneVM;
    expect(vm.load('function step() { const d = neighbors()[0].data; d.v.push(3); log(JSON.stringify([d, neighbors()[0].data])); }', "drone").ok).toBe(true);
    expect(vm.step().status).toBe("ok");
    expect(JSON.parse(host.logs[0]!)).toEqual([{ v: [1, 2, 3] }, { v: [1, 2] }]);
  });
});
