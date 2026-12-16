// The sandbox demos' example scripts (scripts/*.js, src/sandbox/premades.ts)
// load on the JS runtime. What each one does is checked in test/integration/m1.test.ts.

import { describe, expect, it } from "vitest";
import type { LevelConfig } from "../../src/engine/types";
import { World } from "../../src/engine/world";
import { EXAMPLE_SCRIPTS, PREMADES } from "../../src/sandbox/premades";
import { createJsRuntime } from "../../src/worker/jsRuntime";

const world = (level: LevelConfig, source: string, seed = 3) => new World({ level, seed, runtime: createJsRuntime(), source });

describe("sandbox example scripts", () => {
  it("every premade's script loads", () => {
    for (const p of PREMADES) {
      const w = world(p.make(), EXAMPLE_SCRIPTS[p.script]!);
      expect(w.loadErrors(), p.id).toEqual([]);
      w.dispose();
    }
  });
});
