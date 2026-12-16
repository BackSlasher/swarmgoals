// "Copy as Lua" in the Briefing's plan panel: the copied text is valid Lua and
// loads as a table equal to what plan() returns, for every level and for
// awkward shapes. Checked inside the real Lua VM: the copy is pasted into a
// drone's program and compared field by field with plan().
//
// Still on the Lua VM: this checks the UI's planToLua (src/ui/planView.ts),
// which the UI work replaces with a JS copy. Port this test along with it.

import { describe, expect, it } from "vitest";
import type { LevelConfig } from "../../src/engine/types";
import { World } from "../../src/engine/world";
import { LEVELS } from "../../src/levels/index";
import { planToLua } from "../../src/ui/planView";
import { loadLuaRuntime } from "../../src/vm/index";
import type { LuaValue } from "../../src/vm/types";

function level(plan: LuaValue): LevelConfig {
  return {
    width: 4,
    height: 4,
    droneCount: 1,
    spawn: { mode: "fixed", cells: [{ x: 0, y: 0 }] },
    comm: { range: 2, latency: 1 },
    moveMode: "4way",
    vm: { instructionBudget: 5_000_000, budgetMode: "abort", memoryCap: 8 << 20 },
    onError: "skip",
    maxTicks: 10,
    plan,
  };
}

/** Logs "equal" when the pasted literal deep-equals plan() (both directions), else where it differs. */
const COMPARE = `
local function deq(a, b, path)
  if type(a) ~= type(b) then return path .. ": " .. type(a) .. " vs " .. type(b) end
  if type(a) ~= "table" then
    if a == b then return nil end
    return path .. ": " .. tostring(a) .. " vs " .. tostring(b)
  end
  for k, v in pairs(a) do
    local d = deq(v, b[k], path .. "[" .. tostring(k) .. "]")
    if d then return d end
  end
  for k in pairs(b) do
    if a[k] == nil then return path .. "[" .. tostring(k) .. "] missing in the copy" end
  end
  return nil
end
function step()
  log(deq(COPY, plan(), "plan()") or "equal")
end
`;

async function roundTrip(plan: LuaValue, copy = planToLua(plan)): Promise<string> {
  const runtime = await loadLuaRuntime();
  const source = `local COPY = ${copy}\n${COMPARE}`;
  const w = new World({ level: level(plan), seed: 1, runtime, source, chunkName: "drone" });
  try {
    const errs = w.loadErrors();
    if (errs.length) return `load error: ${errs[0]!.message}`;
    w.step();
    const d = w.inspect(0)!;
    return d.lastError ? `error: ${d.lastError.message}` : (d.log[0]?.text ?? "(no log)");
  } finally {
    w.dispose();
  }
}

describe("Copy as Lua", () => {
  for (const l of LEVELS.filter((l) => l.config.plan !== undefined)) {
    it(`${l.id}: the copied literal loads in Lua and equals plan()`, async () => {
      expect(await roundTrip(l.config.plan!)).toBe("equal");
    });
  }

  it("awkward shapes: keywords and spaces in keys, escapes, floats, nesting, booleans", async () => {
    const plan: LuaValue = {
      end: true,
      "two words": "quote \" backslash \\ newline \n tab \t",
      list: [1, -2, 0.5, 1e21, 3.25],
      nested: { deep: { deeper: [{ x: 1, y: 2, r: 3, g: 4, b: 5, label: "ünïcode" }] } },
      long: Array.from({ length: 40 }, (_, i) => ({ x: i, y: i * 2, r: 255, g: i, b: 0 })),
    };
    expect(await roundTrip(plan)).toBe("equal");
    expect(await roundTrip(5)).toBe("equal");
    expect(await roundTrip("show")).toBe("equal");
  });

  it("the comparison does catch a wrong copy", async () => {
    expect(await roundTrip([{ x: 1, y: 2 }], "{{x = 1, y = 3}}")).toBe("plan()[1][y]: 3 vs 2");
    expect(await roundTrip({ a: 1, b: 2 }, "{a = 1}")).toBe("plan()[b] missing in the copy");
  });
});
