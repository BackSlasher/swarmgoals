// Levels 1-1 and 1-2 ported to the drone JS subset (spike, docs/jsvm-spike.md):
// the JS reference solutions pass every test case headlessly, the JS starters
// do not, and the JS and Lua solutions (the same logic) produce identical runs.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { JsRuntime } from "../../src/jsvm/vm";
import { jsStarterFor } from "../../src/levels/js/index";
import { levelById } from "../../src/levels/index";
import { verifySolution } from "../../src/verify/verify";
import { loadLuaRuntime } from "../../src/vm/index";

const read = (rel: string) => readFileSync(new URL(`../../src/levels/${rel}`, import.meta.url), "utf8");

for (const [id, file] of [
  ["first-light", "first_light"],
  ["crossing-paths", "crossing_paths"],
] as const) {
  describe(`${id} in JS`, () => {
    const level = levelById(id)!;

    it("the JS reference solution passes every test", () => {
      const report = verifySolution({ level: level.config, source: read(`js/solutions/${file}.js`), tests: level.tests, runtime: new JsRuntime() });
      expect(report.tests.map((t) => t.reason)).toEqual(report.tests.map(() => expect.stringMatching(/^goal at tick/)));
      expect(report.passed).toBe(true);
    });

    it("the JS starter loads and does not pass", () => {
      const starter = jsStarterFor(level.starter)!;
      expect(starter).toBeDefined();
      const report = verifySolution({ level: level.config, source: starter, tests: level.tests, runtime: new JsRuntime() });
      expect(report.tests.every((t) => t.loadError === null)).toBe(true);
      expect(report.passed).toBe(false);
    });

    it("runs exactly like the Lua reference solution (same ticks, energy and final state hash)", async () => {
      const js = verifySolution({ level: level.config, source: read(`js/solutions/${file}.js`), tests: level.tests, runtime: new JsRuntime() });
      const lua = verifySolution({ level: level.config, source: read(`solutions/${file}.lua`), tests: level.tests, runtime: await loadLuaRuntime() });
      const key = (r: typeof js) => r.tests.map((t) => [t.reason, t.ticks, t.energy, t.hash]);
      expect(key(js)).toEqual(key(lua));
    });
  });
}

describe("gather in JS", () => {
  it("gather.js (port of gather.lua) gathers 20 drones without crashing", async () => {
    const { gatherLevel } = await import("../../src/engine/levels");
    const { World } = await import("../../src/engine/world");
    const source = readFileSync(new URL("../../scripts/gather.js", import.meta.url), "utf8");
    const w = new World({ level: gatherLevel(20), seed: 3, runtime: new JsRuntime(), source });
    expect(w.loadErrors()).toEqual([]);
    const outcome = w.run(2000);
    expect(outcome?.kind).toBe("goal");
  });
});
