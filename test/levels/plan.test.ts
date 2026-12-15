// plan(): the read-only show file, with the real Lua VM.

import { describe, expect, it } from "vitest";
import { planPrelude, toLuaLiteral, PlanError } from "../../src/engine/plan";
import type { LevelConfig } from "../../src/engine/types";
import { World } from "../../src/engine/world";
import { loadLuaRuntime } from "../../src/vm/index";
import type { LuaValue } from "../../src/vm/types";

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

async function world(plan: LuaValue | undefined, source: string) {
  const runtime = await loadLuaRuntime();
  return new World({ level: level(plan), seed: 1, runtime, source, chunkName: "drone" });
}

const PLAN: LuaValue = [
  { x: 2, y: 3, r: 255, g: 0, b: 0 },
  { x: 4, y: 5, r: 0, g: 255, b: 0 },
];

describe("plan()", () => {
  it("returns the level's data, the same for every drone, indexable by id()", async () => {
    const w = await world(PLAN, `
function step()
  local me = plan()[id()]
  log(me.x .. "," .. me.y .. "," .. me.g .. " n=" .. #plan())
end`);
    expect(w.loadErrors()).toEqual([]);
    w.step();
    expect(w.inspect(1)!.log.map((l) => l.text)).toEqual(["2,3,0 n=2"]);
    expect(w.inspect(2)!.log.map((l) => l.text)).toEqual(["4,5,255 n=2"]);
    w.dispose();
  });

  it("supports ipairs, pairs and # through the read-only proxies", async () => {
    const w = await world({ list: [10, 20, 30], name: "show", nested: { deep: { v: 7 } } }, `
function step()
  local p = plan()
  local sum = 0
  for _, v in ipairs(p.list) do sum = sum + v end
  local keys = {}
  for k in pairs(p) do keys[#keys + 1] = k end
  table.sort(keys)
  log(sum, #p.list, table.concat(keys, ","), p.nested.deep.v, p.name, p.missing == nil)
end`);
    w.step();
    expect(w.inspect(1)!.log[0]!.text).toBe("60\t3\tlist,name,nested\t7\tshow\ttrue");
    w.dispose();
  });

  it("is read-only: writes raise an error at the player's own line", async () => {
    const src = ["function step()", "  local p = plan()", "  p[1].x = 99 -- line 3", "end"].join("\n");
    const w = await world(PLAN, src);
    w.step();
    const err = w.inspect(1)!.lastError!;
    expect(err.message).toMatch(/plan\(\) data is read-only/);
    expect(err.message).toMatch(/^drone:3:/);
    expect(err.line).toBe(3);
    // nested and top level too, and table.insert
    const w2 = await world(PLAN, "function step()\n  table.insert(plan(), 5)\nend");
    w2.step();
    expect(w2.inspect(1)!.lastError).toMatchObject({ line: 2 });
    expect(w2.inspect(1)!.lastError!.message).toMatch(/read-only/);
    // the metatable is protected
    const w3 = await world(PLAN, "function step()\n  log(tostring(getmetatable(plan())))\n  setmetatable(plan(), nil)\nend");
    w3.step();
    expect(w3.inspect(1)!.log[0]!.text).toBe("false");
    expect(w3.inspect(1)!.lastError).toMatchObject({ line: 3 });
    for (const x of [w, w2, w3]) x.dispose();
  });

  it("does not shift the player's line numbers (runtime and syntax errors)", async () => {
    const runtimeErr = ["-- line 1", "", "function step()", "  local t = nil", "  return t.x -- line 5", "end"].join("\n");
    const syntaxErr = ["function step()", "  local x = = 1 -- line 2", "end"].join("\n");
    for (const plan of [undefined, PLAN]) {
      const w = await world(plan, runtimeErr);
      w.step();
      const e = w.inspect(1)!.lastError!;
      expect(e.line, `plan=${plan !== undefined}`).toBe(5);
      expect(e.message).toMatch(/^drone:5:/);
      w.dispose();
      const s = await world(plan, syntaxErr);
      expect(s.loadErrors()[0]!.message).toMatch(/^drone:2:/);
      expect(s.inspect(1)!.lastError!.line).toBe(2);
      s.dispose();
    }
  });

  it("is absent (nil) in levels without plan data", async () => {
    const w = await world(undefined, "function step() log(tostring(plan)) end");
    w.step();
    expect(w.inspect(1)!.log[0]!.text).toBe("nil");
    w.dispose();
  });

  it("does not show up in the inspector's globals", async () => {
    const w = await world(PLAN, "mine = 1\nfunction step() end");
    expect(Object.keys(w.inspect(1)!.globals)).toEqual(["mine"]);
    w.dispose();
  });

  it("serialises awkward values faithfully", async () => {
    const data: LuaValue = { ["end"]: "kw", "with space": 'q"uo\\te\nnl\u0001', unicode: "héllo ✓", neg: -3, frac: 0.1, big: 2 ** 60, t: true, f: false, empty: [] };
    const w = await world(data, `
function step()
  local p = plan()
  log(p["end"], p["with space"] == 'q"uo\\\\te\\nnl\\1', p.unicode, p.neg, p.frac == 0.1, p.big == 2^60, p.t, p.f, #p.empty)
end`);
    expect(w.loadErrors()).toEqual([]);
    w.step();
    expect(w.inspect(1)!.log[0]!.text).toBe("kw\ttrue\théllo ✓\t-3\ttrue\ttrue\ttrue\tfalse\t0");
    w.dispose();
  });

  it("rejects non-finite numbers and oversized plans", () => {
    expect(() => toLuaLiteral({ x: Infinity })).toThrow(PlanError);
    expect(() => planPrelude({ s: "x".repeat(70_000) })).toThrow(/too large/);
  });
});

describe("plan() proxies outside Lua", () => {
  it("the inspector shows plan() tables' contents, not an empty proxy", async () => {
    const w = await world(PLAN, `
function step()
  ME = plan()[id()]
end`);
    w.step();
    expect(w.inspect(1)!.globals.ME).toEqual({ x: 2, y: 3, r: 255, g: 0, b: 0 });
    w.dispose();
  });

  it("broadcast() sends plan() tables' contents, including nested proxies", async () => {
    const w = await world(PLAN, `
function step()
  broadcast("slot", plan()[id()])
  broadcast("all", plan())
end`);
    w.step();
    const b = w.inspect(1)!.broadcasts;
    expect(b.slot).toEqual({ x: 2, y: 3, r: 255, g: 0, b: 0 });
    expect(b.all).toEqual(PLAN);
    w.dispose();
  });
});
