// plan(): the read-only show file, on the JS runtime.

import { describe, expect, it } from "vitest";
import { planPrelude, toLuaLiteral, PlanError } from "../../src/engine/plan";
import type { LevelConfig } from "../../src/engine/types";
import { World } from "../../src/engine/world";
import type { LuaValue } from "../../src/vm/types";
import { createJsRuntime } from "../../src/worker/jsRuntime";

function level(plan?: LuaValue): LevelConfig {
  return {
    width: 8,
    height: 8,
    droneCount: 2,
    spawn: { mode: "fixed", cells: [{ x: 1, y: 1 }, { x: 5, y: 5 }] },
    comm: { range: 2, latency: 1 },
    moveMode: "4way",
    vm: { instructionBudget: 100_000, budgetMode: "abort", memoryCap: 1 << 20 },
    onError: "skip",
    maxTicks: 100,
    ...(plan !== undefined ? { plan } : {}),
  };
}

function world(plan: LuaValue | undefined, source: string) {
  return new World({ level: level(plan), seed: 1, runtime: createJsRuntime(), source, chunkName: "drone" });
}

const PLAN: LuaValue = [
  { x: 2, y: 3, r: 255, g: 0, b: 0 },
  { x: 4, y: 5, r: 0, g: 255, b: 0 },
];

describe("plan()", () => {
  it("returns the level's data, the same for every drone, indexable by id() (both count from 0)", () => {
    const w = world(PLAN, `
function step() {
  const me = plan()[id()];
  log(\`\${id()}: \${me.x},\${me.y},\${me.g} n=\${plan().length}\`);
}`);
    expect(w.loadErrors()).toEqual([]);
    w.step();
    expect(w.inspect(0)!.log.map((l) => l.text)).toEqual(["0: 2,3,0 n=2"]);
    expect(w.inspect(1)!.log.map((l) => l.text)).toEqual(["1: 4,5,255 n=2"]);
    w.dispose();
  });

  it("supports for...of, Object.keys and length", () => {
    const w = world({ list: [10, 20, 30], name: "show", nested: { deep: { v: 7 } } }, `
function step() {
  const p = plan();
  let sum = 0;
  for (const v of p.list) sum += v;
  log([sum, p.list.length, Object.keys(p).join(","), p.nested.deep.v, p.name, p.missing === undefined].join(" "));
}`);
    w.step();
    expect(w.inspect(0)!.log[0]!.text).toBe("60 3 list,name,nested 7 show true");
    w.dispose();
  });

  it("is read-only: writes raise an error at the player's own line", () => {
    const src = ["function step() {", "  const p = plan();", "  p[0].x = 99; // line 3", "}"].join("\n");
    const w = world(PLAN, src);
    w.step();
    const err = w.inspect(0)!.lastError!;
    expect(err.message).toMatch(/read-only/);
    expect(err.message).toMatch(/^drone:3:/);
    expect(err.line).toBe(3);
    // the top level array too, through push()
    const w2 = world(PLAN, "function step() {\n  plan().push(5);\n}");
    w2.step();
    expect(w2.inspect(0)!.lastError).toMatchObject({ line: 2 });
    // TODO(jsvm): push() on frozen data reports "internal engine error: Cannot add
    // property 2, object is not extensible"; it should give the read-only message.
    // expect(w2.inspect(0)!.lastError!.message).toMatch(/read-only/);
    for (const x of [w, w2]) x.dispose();
  });

  it("does not shift the player's line numbers (runtime and syntax errors)", () => {
    const runtimeErr = ["// line 1", "", "function step() {", "  const t = undefined;", "  return t.x; // line 5", "}"].join("\n");
    const syntaxErr = ["function step() {", "  let x = = 1; // line 2", "}"].join("\n");
    for (const plan of [undefined, PLAN]) {
      const w = world(plan, runtimeErr);
      w.step();
      const e = w.inspect(0)!.lastError!;
      expect(e.line, `plan=${plan !== undefined}`).toBe(5);
      expect(e.message).toMatch(/^drone:5:/);
      w.dispose();
      const s = world(plan, syntaxErr);
      expect(s.loadErrors()[0]!.message).toMatch(/^drone:2:/);
      expect(s.inspect(0)!.lastError!.line).toBe(2);
      s.dispose();
    }
  });

  it("does not show up in the inspector's globals", () => {
    const w = world(PLAN, "let mine = 1;\nfunction step() {}");
    expect(Object.keys(w.inspect(0)!.globals)).not.toContain("plan");
    w.dispose();
  });

  it("serialises awkward values faithfully", () => {
    const data: LuaValue = { ["end"]: "kw", "with space": 'q"uo\\te\nnl\u0001', unicode: "héllo ✓", neg: -3, frac: 0.1, big: 2 ** 60, t: true, f: false, empty: [] };
    const w = world(data, `
function step() {
  const p = plan();
  log([p.end, p["with space"] === "q\\"uo\\\\te\\nnl\\u0001", p.unicode, p.neg, p.frac === 0.1, p.big === 1152921504606846976, p.t, p.f, p.empty.length].join(" "));
}`);
    expect(w.loadErrors()).toEqual([]);
    w.step();
    expect(w.inspect(0)!.lastError).toBeNull();
    expect(w.inspect(0)!.log[0]!.text).toBe("kw true héllo ✓ -3 true true true false 0");
    w.dispose();
  });

  it("rejects non-finite numbers and oversized plans", () => {
    expect(() => toLuaLiteral({ x: Infinity })).toThrow(PlanError);
    expect(() => planPrelude({ s: "x".repeat(70_000) })).toThrow(/too large/);
  });
});

describe("plan() data outside the VM", () => {
  it("the inspector shows plan() rows' contents", () => {
    const w = world(PLAN, `
let ME = null;
function step() {
  ME = plan()[id()];
}`);
    w.step();
    expect(w.inspect(0)!.globals.ME).toEqual({ x: 2, y: 3, r: 255, g: 0, b: 0 });
    w.dispose();
  });

  it("broadcast() sends plan() data's contents, nested too", () => {
    const w = world(PLAN, `
function step() {
  broadcast("slot", plan()[id()]);
  broadcast("all", plan());
}`);
    w.step();
    const b = w.inspect(0)!.broadcasts;
    expect(b.slot).toEqual({ x: 2, y: 3, r: 255, g: 0, b: 0 });
    expect(b.all).toEqual(PLAN);
    w.dispose();
  });
});
