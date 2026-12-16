// Premade sandbox worlds (the M1 demos): a world plus starter code. Ids are
// stable: they appear in URLs (#/sandbox/<id>) and as a user sandbox's
// baseWorld. `codeKey` is the CodeStore key the demo's edits are saved under
// (shared by the sizes of one demo, as before). Keys end in ":js": code saved
// by older versions stays under the old keys, unused.

import fireflyJs from "../../scripts/firefly.js?raw";
import gatherJs from "../../scripts/gather.js?raw";
import infiniteJs from "../../scripts/infinite_loop.js?raw";
import memoryJs from "../../scripts/memory_hog.js?raw";
import wallsJs from "../../scripts/walls.js?raw";
import { fireflyLevel, gatherLevel, sandboxLevel } from "../engine/levels";
import type { LevelConfig } from "../engine/types";

export interface Premade {
  id: string;
  label: string;
  description: string;
  codeKey: string;
  make: () => LevelConfig;
  /** Mock-runtime program (?dev). */
  program: string;
  /** Example script name (key of EXAMPLE_SCRIPTS). */
  script: string;
}

/** Example drone scripts (JavaScript), by name. */
export const EXAMPLE_SCRIPTS: Record<string, string> = { gather: gatherJs, firefly: fireflyJs, infinite_loop: infiniteJs, memory_hog: memoryJs, walls: wallsJs };

export const MOCK_PROGRAM_NAMES = ["gather", "firefly", "chaos", "diagonal", "busy", "hog", "noop"];

export const PREMADES: readonly Premade[] = [
  { id: "gather-20", label: "Gather (20)", description: "Scattered drones gather into a cluster.", codeKey: "gather:js", make: () => gatherLevel(20), program: "gather", script: "gather" },
  { id: "gather-100", label: "Gather (100)", description: "The same, 100 drones.", codeKey: "gather:js", make: () => gatherLevel(100, { width: 60, height: 50 }), program: "gather", script: "gather" },
  { id: "gather-500", label: "Gather (500)", description: "The same, 500 drones.", codeKey: "gather:js", make: () => gatherLevel(500, { width: 120, height: 90 }), program: "gather", script: "gather" },
  { id: "firefly-20", label: "Firefly (20)", description: "Drones blink in sync.", codeKey: "firefly:js", make: () => fireflyLevel(20), program: "firefly", script: "firefly" },
  {
    id: "firefly-60",
    label: "Firefly (60)",
    description: "Firefly on a bigger field.",
    codeKey: "firefly:js",
    make: () => ({ ...fireflyLevel(60), width: 40, height: 28, spawn: { mode: "random_in_zone", zones: [{ x: 4, y: 4, w: 32, h: 20 }] } }),
    program: "firefly",
    script: "firefly",
  },
  {
    id: "walls",
    label: "Walls (20)",
    description: "Two groups split by a wall meet through the gap.",
    codeKey: "walls:js",
    make: () => withMapPlan(sandboxLevel(20)),
    program: "chaos",
    script: "walls",
  },
];

/** The level with plan() set to its map (width, height and walls), so drones know where the walls are. */
function withMapPlan(level: LevelConfig): LevelConfig {
  return { ...level, plan: { width: level.width, height: level.height, walls: (level.walls ?? []).map((r) => ({ ...r })) } };
}

export function premadeById(id: string | null | undefined): Premade | undefined {
  return PREMADES.find((p) => p.id === id);
}
