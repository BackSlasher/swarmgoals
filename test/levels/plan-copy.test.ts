// "Copy as JS" in the Briefing's plan panel: the copied text is a valid literal
// in the drone JS subset and equals what plan() returns, for every level and
// for awkward shapes. Checked inside the JS VM: the copy is pasted into a
// drone's program and compared field by field with plan().
//
// Still on the Lua VM: this checks the UI's planToLua (src/ui/planView.ts),
// which the UI work replaces with a JS copy. Port this test along with it.

import { describe, expect, it } from "vitest";
import type { LevelConfig } from "../../src/engine/types";
import { World } from "../../src/engine/world";
import { JsRuntime } from "../../src/jsvm/vm";
import { LEVELS } from "../../src/levels/index";
import { planToJs } from "../../src/ui/planView";
import type { DroneValue } from "../../src/engine/vm";

function level(plan: DroneValue): LevelConfig {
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
function deq(a, b, path) {
  const differ = \`\${path}: \${String(a)} vs \${String(b)}\`;
  if (typeof a !== typeof b || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return a === b ? null : differ;
  if (typeof a !== "object") return a === b ? null : differ;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return \`\${path}: length \${a.length} vs \${b.length}\`;
    for (let i = 0; i < a.length; i++) {
      const d = deq(a[i], b[i], \`\${path}[\${i}]\`);
      if (d !== null) return d;
    }
    return null;
  }
  for (const k of Object.keys(a)) {
    const d = deq(a[k], b[k], \`\${path}.\${k}\`);
    if (d !== null) return d;
  }
  for (const k of Object.keys(b)) if (a[k] === undefined) return \`\${path}.\${k} missing in the copy\`;
  return null;
}
function step() {
  log(deq(COPY, plan(), "plan()") ?? "equal");
}
`;

function roundTrip(plan: DroneValue, copy = planToJs(plan)): string {
  const source = `const COPY = ${copy};\n${COMPARE}`;
  const w = new World({ level: level(plan), seed: 1, runtime: new JsRuntime(), source, chunkName: "drone" });
  try {
    const errs = w.loadErrors();
    if (errs.length) return `load error: ${errs[0]!.message}`;
    w.step();
    const d = w.inspect(w.snapshot().drones[0]!.id)!;
    return d.lastError ? `error: ${d.lastError.message}` : (d.log[0]?.text ?? "(no log)");
  } finally {
    w.dispose();
  }
}

describe("Copy as JS", () => {
  for (const l of LEVELS.filter((l) => l.config.plan !== undefined)) {
    it(`${l.id}: the copied literal loads in the JS VM and equals plan()`, () => {
      expect(roundTrip(l.config.plan!)).toBe("equal");
    });
  }

  it("awkward shapes: keywords and spaces in keys, escapes, floats, nesting, booleans", () => {
    const plan: DroneValue = {
      end: true,
      "two words": "quote \" backslash \\ newline \n tab \t",
      list: [1, -2, 0.5, 1e21, 3.25],
      nested: { deep: { deeper: [{ x: 1, y: 2, r: 3, g: 4, b: 5, label: "ünïcode" }] } },
      long: Array.from({ length: 40 }, (_, i) => ({ x: i, y: i * 2, r: 255, g: i, b: 0 })),
    };
    expect(roundTrip(plan)).toBe("equal");
    expect(roundTrip(5)).toBe("equal");
    expect(roundTrip("show")).toBe("equal");
  });

  it("the comparison does catch a wrong copy", () => {
    expect(roundTrip([{ x: 1, y: 2 }], "[{x: 1, y: 3}]")).toBe("plan()[0].y: 3 vs 2");
    expect(roundTrip({ a: 1, b: 2 }, "{a: 1}")).toBe("plan().b missing in the copy");
  });
});
