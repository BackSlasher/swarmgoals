// sense(), pallets (the object layer) and the ground chassis: what a robot
// senses around it (walls, pallets, the map edge) in a fixed order, what it
// costs, that it is gated per level, and how levels with pallets are validated.

import { describe, expect, it } from "vitest";
import { LevelError, normalizeLevel } from "../../src/engine/level";
import { applyTestCase } from "../../src/engine/testcase";
import type { LevelConfig } from "../../src/engine/types";
import { World } from "../../src/engine/world";
import { compileProgram } from "../../src/jsvm/compile";
import { createJsRuntime } from "../../src/worker/jsRuntime";

// 7 x 5 field: a wall at (3, 2), pallets at (1, 3) and (5, 1).
//   4 . . . . . . .
//   3 . x . . . . .
//   2 . . . # . . .
//   1 . . . . . x .
//   0 . . . . . . .
//     0 1 2 3 4 5 6
function level(extra: Partial<LevelConfig> = {}): LevelConfig {
  return {
    width: 7,
    height: 5,
    obstacles: [{ x: 3, y: 2 }],
    pallets: [{ x: 1, y: 3 }, { x: 5, y: 1 }],
    chassis: "ground",
    droneCount: 2,
    spawn: { mode: "fixed", cells: [{ x: 2, y: 2 }, { x: 0, y: 0 }] },
    comm: { range: 2, latency: 1 },
    moveMode: "4way",
    vm: { instructionBudget: 50_000, budgetMode: "abort", memoryCap: 512 * 1024 },
    maxTicks: 60,
    ...extra,
  };
}

const world = (lv: LevelConfig, source: string, seed = 1) => new World({ level: lv, seed, runtime: createJsRuntime(), source, chunkName: "drone" });

const LOG_SENSE = 'function step() { log(sense().map((s) => `${s.kind} ${s.dx},${s.dy}`).join("; ")); }';
const logged = (w: World, id: number) => w.inspect(id)!.log.at(-1)?.text;

describe("sense()", () => {
  it("lists walls, pallets and edge cells within range 2, own cell included, sorted by dy then dx", () => {
    const w = world(level(), LOG_SENSE);
    // Robot 0 at (2, 2) sees the whole 5 x 5 square from (0, 0) to (4, 4): the wall and the pallet at (1, 3).
    expect(w.sense(0)).toEqual([
      { kind: "wall", dx: 1, dy: 0 },
      { kind: "pallet", dx: -1, dy: 1 },
    ]);
    // Robot 1 in the corner (0, 0): every cell beyond the map, row by row, from (-2, -2).
    const edges = w.sense(1);
    expect(edges.every((e) => e.kind === "edge")).toBe(true);
    expect(edges.map((e) => [e.dx, e.dy])).toEqual([
      [-2, -2], [-1, -2], [0, -2], [1, -2], [2, -2],
      [-2, -1], [-1, -1], [0, -1], [1, -1], [2, -1],
      [-2, 0], [-1, 0],
      [-2, 1], [-1, 1],
      [-2, 2], [-1, 2],
    ]);
    w.run(1);
    expect(logged(w, 0)).toBe("wall 1,0; pallet -1,1");
    expect(w.inspect(0)!.sensed).toEqual(w.sense(0)); // the Drone tab shows it
  });

  it("follows a level's sensorRange", () => {
    const w = world(level({ sensorRange: 3 }), LOG_SENSE);
    const seen = w.sense(0); // (2, 2): the square from (-1, -1) to (5, 5)
    expect(seen.filter((e) => e.kind !== "edge")).toEqual([
      { kind: "pallet", dx: 3, dy: -1 },
      { kind: "wall", dx: 1, dy: 0 },
      { kind: "pallet", dx: -1, dy: 1 },
    ]);
    expect(seen.filter((e) => e.kind === "edge")).toHaveLength(49 - 6 * 5); // in the map: x 0-5, y 0-4
    expect(seen.every((e) => Math.max(Math.abs(e.dx), Math.abs(e.dy)) <= 3)).toBe(true);
    expect(seen.map((e) => e.dy * 100 + e.dx)).toEqual(seen.map((e) => e.dy * 100 + e.dx).sort((a, b) => a - b));
  });

  it("never lists robots", () => {
    const w = world(level({ spawn: { mode: "fixed", cells: [{ x: 2, y: 2 }, { x: 2, y: 1 }] } }), LOG_SENSE);
    expect(w.sense(0).some((e) => e.dx === 0 && e.dy === -1)).toBe(false);
  });

  it("works in top-level code (a read), and its entries are read-only", () => {
    const w = world(level(), 'const first = sense();\nlog(first.length);\nfunction step() { first[0].kind = "x"; }');
    expect(w.loadErrors()).toEqual([]);
    expect(w.inspect(0)!.log[0]!.text).toBe("2");
    const out = w.step();
    expect(out?.kind).toBe("crash");
    expect(w.snapshot().crash![0]!.message).toMatch(/read-only: it comes from plan\(\), pos\(\), sense\(\)/);
  });

  it("returns the robot's own array: it can be sorted and pushed to", () => {
    const w = world(level(), 'function step() { const s = sense(); s.push(1); s.reverse(); log(s.length); }');
    w.run(1);
    expect(logged(w, 0)).toBe("3");
  });

  it("costs 1 instruction per entry, on top of the call", () => {
    const w = world(level(), "function step() { sense(); }");
    w.run(1);
    const near = w.inspect(0)!.instructionsLastTick; // 2 entries
    const corner = w.inspect(1)!.instructionsLastTick; // 16 entries
    expect(corner - near).toBe(14);
  });

  it("is gated: a level whose api lacks it doesn't load a script that names it", () => {
    expect(() => compileProgram("function step() { sense(); }", { api: ["id", "pos", "move"] })).toThrow("`sense()` isn't available yet: it arrives in 2-1 Night shift");
    const w = world(level({ pallets: [], api: ["id", "pos", "move", "log"] }), LOG_SENSE);
    expect(w.loadErrors()[0]?.message).toContain("arrives in 2-1 Night shift");
    expect(w.snapshot()).not.toHaveProperty("sensorRange");
    expect(w.inspect(0)).not.toHaveProperty("sensed");
    expect(world(level(), LOG_SENSE).snapshot().sensorRange).toBe(2);
  });

  it("is deterministic: the same entries on a rerun and after a rewind", () => {
    const src = "let t = 0;\nfunction step() { t++; const s = sense(); if (!s.some((e) => e.dx === 1 && e.dy === 0)) move(1, 0); log(s.length); }";
    const lv = level({ spawn: { mode: "fixed", cells: [{ x: 0, y: 4 }, { x: 0, y: 0 }] }, pallets: [] });
    const a = world(lv, src);
    const cp = a.checkpoint()!;
    a.run(5);
    const logs = a.inspect(0)!.log.map((l) => l.text);
    const hash = a.hashState();
    a.restore(cp);
    a.run(5);
    expect(a.inspect(0)!.log.map((l) => l.text).slice(-5)).toEqual(logs.slice(-5));
    expect(a.hashState()).toBe(hash);
  });
});

describe("pallets", () => {
  it("are obstacles: driving into one is an obstacle crash that names the pallet", () => {
    const lv = level({ spawn: { mode: "fixed", cells: [{ x: 1, y: 2 }, { x: 0, y: 0 }] } });
    const v = world(lv, "function step() { if (id() === 0) move(0, 1); }");
    const out = v.step();
    expect(out?.kind).toBe("crash");
    expect(v.snapshot().crash).toEqual([{ tick: 1, drones: [0], cells: [{ x: 1, y: 3 }], reason: "obstacle", hit: "pallet" }]);
    const u = world(level(), "function step() { if (id() === 0) move(1, 0); }");
    u.step();
    expect(u.snapshot().crash).toEqual([{ tick: 1, drones: [0], cells: [{ x: 3, y: 2 }], reason: "obstacle" }]);
  });

  it("are in the snapshot apart from the walls, with the chassis", () => {
    const s = world(level(), LOG_SENSE).snapshot();
    expect(s.obstacles).toEqual([3, 2]);
    expect(s.pallets).toEqual([5, 1, 1, 3]);
    expect(s.chassis).toBe("ground");
    const air = world(level({ chassis: undefined, pallets: undefined }), LOG_SENSE).snapshot();
    expect(air).not.toHaveProperty("pallets");
    expect(air).not.toHaveProperty("chassis");
  });

  it("are replaced per test", () => {
    const run = applyTestCase(level(), { name: "Test 2", pallets: [{ x: 6, y: 0 }] });
    const w = world(run.level, LOG_SENSE);
    expect(w.snapshot().pallets).toEqual([6, 0]);
    expect(w.sense(0)).toEqual([{ kind: "wall", dx: 1, dy: 0 }]);
  });
});

describe("validation", () => {
  const err = (extra: Partial<LevelConfig>) => {
    try {
      normalizeLevel(level(extra));
    } catch (e) {
      expect(e).toBeInstanceOf(LevelError);
      return (e as Error).message;
    }
    return null;
  };

  it("names the field", () => {
    expect(err({ chassis: "boat" as never })).toBe('chassis must be "air" or "ground", not "boat"');
    expect(err({ sensorRange: 1 })).toMatch(/^sensorRange must be an integer >= 2/);
    expect(err({ sensorRange: 2.5 })).toMatch(/^sensorRange must be an integer >= 2/);
    expect(err({ pallets: {} as never })).toMatch(/^pallets must be an array/);
    expect(err({ pallets: [{ x: 1, y: 3 }, { x: 9, y: 0 }] })).toBe("pallets[1]: (9, 0) is off the map");
    expect(err({ pallets: [{ x: 3, y: 2 }] })).toBe("pallets[0]: (3, 2) is a wall");
    expect(err({ pallets: [{ x: 1, y: 3 }, { x: 1, y: 3 }] })).toBe("pallets[1]: (1, 3) already has a pallet");
    expect(err({ pallets: [{ x: 1.5, y: 3 }] })).toBe("pallets[0] must be a cell {x, y} with integer coordinates");
    expect(err({ spawn: { mode: "fixed", cells: [{ x: 1, y: 3 }, { x: 0, y: 0 }] } })).toBe(null); // checked when placing
  });

  it("the avoidability rule: robots without sense() can't have pallets", () => {
    expect(err({ api: ["id", "pos", "move"] })).toMatch(/^pallets: these robots have no sense\(\), so they can't see the pallets; add "sense" to api/);
    expect(err({ api: ["id", "pos", "move", "sense"] })).toBe(null);
    expect(err({ api: ["id", "pos", "move"], pallets: [] })).toBe(null);
  });

  it("a spawn on a pallet says so", () => {
    expect(() => world(level({ spawn: { mode: "fixed", cells: [{ x: 1, y: 3 }, { x: 0, y: 0 }] } }), LOG_SENSE)).toThrow("spawn (1, 3) is a pallet");
  });

  it("ground robots can't have failures until wrecks exist (the hook for roadmap item 8)", () => {
    expect(err({ failures: [{ tick: 2, drones: [0] }] })).toMatch(/^failures: ground robots leave wrecks/);
    expect(err({ chassis: "air", failures: [{ tick: 2, drones: [0] }] })).toBe(null);
  });
});
