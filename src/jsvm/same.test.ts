// Comparing contents (docs/jsvm.md, "Comparing contents"): the same(a, b)
// builtin, and `===` / `!==` refusing two different objects with the same
// contents. Each program also runs in V8 under the strict rules (strictv8.ts
// has the same same() and the same check), and both must agree.

import { describe, expect, it } from "vitest";
import { World } from "../engine/world";
import { createJsRuntime } from "../worker/jsRuntime";
import { compileError, makeVM, runOurs, runV8 } from "./testutil";

function both(body: string, api = false) {
  const ours = runOurs(body, {}, api);
  const v8 = runV8(body, { api });
  expect(ours.error === "Compile" ? "SyntaxError" : ours.error, `ours: ${ours.message}\nV8: ${v8.message}`).toBe(v8.error);
  expect(ours.out).toEqual(v8.out);
  return ours;
}
const ok = (body: string, api = false): string[] => {
  const o = both(body, api);
  expect(o.error, o.message).toBeNull();
  return o.out;
};
const err = (body: string, api = false): string => {
  const o = both(body, api);
  expect(o.error, o.message).toBe("TypeError");
  return o.message!.replace(/^drone:\d+: /, "");
};

describe("same(a, b)", () => {
  it("primitives compare like ===: NaN is not the same as NaN, 0 is the same as -0", () => {
    expect(ok(`out(same(1, 1)); out(same(1, 2)); out(same("a", "a")); out(same(true, true)); out(same(null, null)); out(same(undefined, undefined));`)).toEqual(["true", "false", "true", "true", "true", "true"]);
    expect(ok(`out(same(1, "1")); out(same(0, false)); out(same(null, undefined)); out(same(0 / 0, 0 / 0)); out(same(0, -0)); out(same([0 / 0], [0 / 0]));`)).toEqual(["false", "false", "false", "false", "true", "false"]);
  });

  it("arrays element by element, objects by keys in any order, nested", () => {
    expect(ok(`const a = [1, [2, 3], { k: "v" }]; out(same(a, [1, [2, 3], { k: "v" }])); out(same(a, [1, [2, 3]])); out(same(a, [1, [3, 2], { k: "v" }]));`)).toEqual(["true", "false", "false"]);
    expect(ok(`const o = { x: 1, y: 2 }; out(same(o, { y: 2, x: 1 })); out(same(o, { x: 1 })); out(same(o, { x: 1, z: 2 })); out(same({ a: { b: [1] } }, { a: { b: [1] } }));`)).toEqual(["true", "false", "false", "true"]);
    expect(ok(`const u = { a: undefined }; out(same(u, { a: undefined })); out(same(u, { b: undefined })); out(same([], [])); out(same({}, {}));`)).toEqual(["true", "false", "true", "true"]);
  });

  it("an array is never the same as an object, nor an object as a primitive", () => {
    expect(ok(`out(same([], {})); out(same({ 0: 1 }, [1])); out(same([1], 1)); out(same({}, null)); out(same("1,2", [1, 2]));`)).toEqual(["false", "false", "false", "false", "false"]);
  });

  it("functions by identity", () => {
    expect(ok(`const f = (x) => x; out(same(f, f)); out(same(f, (x) => x)); out(same({ f }, { f })); out(same([Math.floor], [Math.floor]));`)).toEqual(["true", "false", "true", "true"]);
  });

  it("pos() is its [x, y] (its named x and y are not elements); plan() and neighbour data compare by contents", () => {
    expect(ok(`out(same(pos(), [3, 4])); out(same([...pos()], pos())); out(same(pos(), { x: 3, y: 4 })); out(same(pos(), [4, 3]));`, true)).toEqual(["true", "true", "false", "false"]);
    expect(ok(`out(same(plan()[0], { x: 1, y: 2 })); out(same(plan()[1], { r: 255, x: 5, y: 0 })); out(same(neighbors()[0].data, { lead: 0, n: 2 }));`, true)).toEqual(["true", "true", "true"]);
  });

  it("cycles end: a pair already being compared counts as the same", () => {
    expect(ok(`const a = { v: 1 }; a.self = a; const b = { v: 1 }; b.self = b; out(same(a, b)); const c = { v: 2 }; c.self = c; out(same(a, c));`)).toEqual(["true", "false"]);
    expect(ok(`const a = [1]; a.push(a); const b = [1]; b.push(b); out(same(a, b));`)).toEqual(["true"]);
  });

  it("needs two arguments", () => {
    const o = runOurs(`out(same(1));`);
    expect(o.error).toBe("TypeError");
    expect(o.message).toMatch(/same\(a, b\) compares two values, but got only one/);
  });

  it("is a built-in name: declaring it is an error that suggests another; it is never gated", () => {
    expect(compileError(`function same(a, b) { return a === b; }\nfunction step() {}`).message).toBe("`same` is a built-in; pick another name, like `equal` or `isSame`");
    expect(compileError(`function step() { const same = 1; }`).message).toMatch(/^`same` is a built-in/);
    expect(makeVM(`function step() { log(same([1], [1])); }`).load.ok).toBe(true);
  });

  it("charges one instruction per element or key compared", () => {
    const cost = (body: string) => {
      const { vm, load } = makeVM(`const a = []; const b = []; for (let i = 0; i < 500; i++) { a.push({ i }); b.push({ i }); }\nfunction step() {\n${body}\n}`);
      expect(load.ok).toBe(true);
      const r = vm.step();
      expect(r.status).toBe("ok");
      return (r as { instructions: number }).instructions;
    };
    const base = cost("same(a, a);"); // identical: nothing walked
    expect(cost("same(a, b);") - base).toBe(500 + 500); // 500 elements, then 1 key in each of 500 objects
    // === walks only when both sides are different objects, and pays the same: { i: 0 } vs { i: 1 } is one key
    expect(cost("a[0] === b[1];") - cost("a[0] === a[0];")).toBe(1);
    expect(cost("a === b.slice(1);") - cost("a === a.slice(1);")).toBe(0); // different lengths: nothing to walk
  });
});

describe("=== and !== on different objects with the same contents", () => {
  it("is an error that points at same()", () => {
    expect(err(`const p = [1, 2]; const q = [1, 2]; out(p === q);`)).toBe("`===` compares identity: `p` and `q` are different arrays with the same contents. Use `same(p, q)` to compare contents.");
    expect(err(`const p = { x: 1 }; const q = { x: 1 }; out(q === p);`)).toBe("`===` compares identity: `q` and `p` are different objects with the same contents. Use `same(q, p)` to compare contents.");
    expect(err(`const p = [1, 2]; const q = [1, 2]; out(p !== q);`)).toBe("`!==` compares identity: `p` and `q` are different arrays with the same contents. Use `!same(p, q)` to compare contents.");
    expect(err(`const p = [1, 2]; if (p.slice() === p) out(1);`)).toBe("`===` compares identity: `p.slice()` and `p` are different arrays with the same contents. Use `same(p.slice(), p)` to compare contents.");
    expect(err(`const p = [1, 2]; while (p !== [...p].slice()) { out(1); }`)).toMatch(/^`!==` compares identity: .* Use `!same\(p, \[\.\.\.p\]\.slice\(\)\)` to compare contents\.$/);
  });

  it("pos() against a copy, and neighbour data against a fresh object", () => {
    expect(err(`const here = [...pos()]; out(pos() === here);`, true)).toMatch(/^`===` compares identity: `pos\(\)` and `here` are different arrays/);
    expect(err(`out(pos() === pos());`, true)).toMatch(/^`===` compares identity: `pos\(\)` and `pos\(\)` are different arrays/); // a new array per call
    expect(err(`const want = { n: 2, lead: 0 }; out(neighbors()[0].data === want);`, true)).toMatch(/^`===` compares identity: .* different objects with the same contents/);
  });

  it("identical objects, different contents, functions and primitives are fine", () => {
    expect(ok(`const p = [1, 2]; out(p === p); out(p !== p); out(p === [1, 2].slice(1)); out(p !== p.slice(1)); const o = {}; out(o === null); out(o !== undefined);`)).toEqual(["true", "false", "false", "true", "false", "true"]);
    expect(ok(`const f = (x) => x; const g = (x) => x; out(f === g); out([0 / 0].slice() === [0 / 0].slice());`)).toEqual(["false", "false"]);
    expect(ok(`const e = []; const o = {}; out(e === o); out("a" === "a");`)).toEqual(["false", "true"]);
  });

  it("a switch case compares with === too, and says so", () => {
    const { vm } = makeVM(`const a = [1];\nfunction step() {\n  switch (a.slice()) {\n    case a: log(1);\n  }\n}`);
    const r = vm.step();
    expect(r.status).toBe("error");
    expect((r as { error: { message: string } }).error.message).toBe("drone:4: `switch` compares with `===`, which compares identity: `a.slice()` and the case `a` are different arrays with the same contents. Use `if (same(a.slice(), a))` to compare contents.");
  });
});

describe("broadcast data from a neighbour in a real World run", () => {
  const level = {
    width: 4,
    height: 2,
    droneCount: 2,
    spawn: { mode: "fixed" as const, cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }] },
    comm: { range: 2, latency: 1 },
    moveMode: "4way" as const,
    vm: { instructionBudget: 10_000, budgetMode: "abort" as const, memoryCap: 1 << 20 },
    maxTicks: 10,
  };

  it("same() compares it by contents; === on it is the error, with drone and line", () => {
    const src = (cmp: string) =>
      `const want = { cell: [2, 1], tag: "a" };\nfunction step() {\n  broadcast("want", { tag: "a", cell: [2, 1] });\n  for (const n of neighbors()) {\n    if ("want" in n.data) log(${cmp});\n  }\n}`;
    const w = new World({ level, seed: 1, runtime: createJsRuntime(), source: src("same(n.data.want, want)") });
    expect(w.loadErrors()).toEqual([]);
    w.step();
    w.step();
    expect(w.inspect(0)!.lastError).toBeFalsy();
    expect(w.inspect(0)!.log.map((l) => l.text)).toContain("true");
    w.dispose();

    const w2 = new World({ level, seed: 1, runtime: createJsRuntime(), source: src("n.data.want === want") });
    w2.step();
    w2.step();
    const e = w2.inspect(0)!.lastError!;
    expect(e.message).toMatch(/`===` compares identity: `n\.data\.want` and `want` are different objects with the same contents\. Use `same\(n\.data\.want, want\)` to compare contents\./);
    expect(e.line).toBe(5);
    w2.dispose();
  });
});
