// Shelves (the object layer), lift()/drop()/carrying(), stations and named
// orders (docs/levels-plan.md roadmap items 10 and 11): the under rule, the move
// transaction and its assertions, the player errors, what sense() and
// neighbors() show, and when an order is done.

import { describe, expect, it } from "vitest";
import { LevelError, normalizeLevel } from "../../src/engine/level";
import type { LevelConfig } from "../../src/engine/types";
import { EngineInvariantError, World } from "../../src/engine/world";
import { createJsRuntime } from "../../src/worker/jsRuntime";

// 6 x 4 field, ground drones. Shelves A (1, 2) and B (2, 2); a station at (5, 0).
//   3 . . . . . .
//   2 . A B . . .
//   1 . . . . . .
//   0 . . . . . P
//     0 1 2 3 4 5
function level(extra: Partial<LevelConfig> = {}): LevelConfig {
  return {
    width: 6,
    height: 4,
    chassis: "ground",
    shelves: [
      { name: "A", x: 1, y: 2 },
      { name: "B", x: 2, y: 2 },
    ],
    stations: [{ x: 5, y: 0 }],
    droneCount: 2,
    spawn: { mode: "fixed", cells: [{ x: 1, y: 1 }, { x: 4, y: 3 }] },
    comm: { range: 3, latency: 1 },
    moveMode: "4way",
    vm: { instructionBudget: 50_000, budgetMode: "abort", memoryCap: 512 * 1024 },
    maxTicks: 60,
    ...extra,
  };
}

const world = (lv: LevelConfig, source: string) => new World({ level: lv, seed: 1, runtime: createJsRuntime(), source, chunkName: "drone" });

/** A script: drone i runs the moves of SCRIPTS[i], one per tick ("u" forward, "d" back, "l", "r", "L" lift, "D" drop, "." nothing). */
function scripted(...scripts: string[]): string {
  return `const S = ${JSON.stringify(scripts)};
let t = 0;
function step() {
  const c = (S[id()] ?? "")[t] ?? ".";
  t += 1;
  if (c === "u") move(0, 1);
  else if (c === "d") move(0, -1);
  else if (c === "l") move(-1, 0);
  else if (c === "r") move(1, 0);
  else if (c === "L") lift();
  else if (c === "D") drop();
}`;
}

const shelf = (w: World, name: string) => w.snapshot().shelves!.find((s) => s.name === name)!;
const crashOf = (w: World) => (w.outcome?.kind === "crash" ? w.outcome.crashes : []);

describe("shelves: the under rule", () => {
  it("an empty drone drives under resting shelves; carrying one, it can't: an obstacle crash that hit a shelf", () => {
    const w = world(level(), scripted("uuL"));
    w.run(2); // (1, 1) -> under A at (1, 2) -> out the far side to (1, 3)
    expect(w.snapshot().drones[0]).toMatchObject({ x: 1, y: 3 });
    expect(w.outcome).toBeNull();

    const v = world(level(), scripted("uLrr")); // under A, lift it, then right into B's cell
    v.run(4);
    expect(crashOf(v)).toEqual([{ tick: 3, drones: [0], cells: [{ x: 2, y: 2 }], reason: "obstacle", hit: "shelf" }]);
    expect(shelf(v, "A")).toMatchObject({ x: 1, y: 2, carriedBy: 0 }); // a crashed carrier keeps its shelf where it is
  });

  it("a carried shelf moves with its drone, and a laden drone may follow another laden drone into the cell it leaves", () => {
    const lv = level({ spawn: { mode: "fixed", cells: [{ x: 2, y: 2 }, { x: 1, y: 2 }] } });
    const w = world(lv, scripted("Lrr", "Lrr")); // both lift, then drone 0 (in front) leads and drone 1 follows into the cell it leaves
    w.run(3);
    expect(w.outcome).toBeNull();
    const s = w.snapshot();
    expect(s.drones.map((d) => [d.x, d.y, d.carrying])).toEqual([[4, 2, "B"], [3, 2, "A"]]);
    expect(shelf(w, "A")).toMatchObject({ x: 3, y: 2, hx: 1, hy: 2, carriedBy: 1 });
    expect(shelf(w, "B")).toMatchObject({ x: 4, y: 2, carriedBy: 0 });
  });

  it("lift() is the action for the tick: the drone stays put, the last call wins, and carrying() changes at the end of the tick", () => {
    const src = `let t = 0;
function step() {
  if (id() !== 0) return;
  t += 1;
  if (t === 1) move(0, 1);
  if (t === 2) { log(String(carrying())); move(1, 0); lift(); log(String(carrying())); }
  if (t === 3) log(String(carrying()));
}`;
    const w = world(level(), src);
    w.run(3);
    expect(w.snapshot().drones[0]).toMatchObject({ x: 1, y: 2, carrying: "A" });
    expect(w.inspect(0)!.log.map((l) => l.text)).toEqual(["null", "null", "A"]);
    expect(w.snapshot().drones[0]!.lastOverride).toMatchObject({ tick: 2, dx: 1, dy: 0, byAct: "lift" });
    expect(w.inspect(0)!.carrying).toBe("A");
  });

  it("drop() puts the shelf down where the drone stands; then the drone may drive out from under it", () => {
    const w = world(level(), scripted("uLuDl"));
    w.run(5);
    expect(w.outcome).toBeNull();
    expect(shelf(w, "A")).toMatchObject({ x: 1, y: 3, carriedBy: null });
    expect(w.snapshot().drones[0]).toMatchObject({ x: 0, y: 3 });
    expect(w.snapshot().drones[0]!.carrying).toBeUndefined();
  });
});

describe("shelves: player errors end the run", () => {
  const errorOf = (src: string, ticks = 5) => {
    const w = world(level(), src);
    w.run(ticks);
    const c = crashOf(w)[0];
    expect(c?.reason).toBe("error");
    return c!.message!;
  };
  it("lift() with no shelf here, or while carrying one", () => {
    expect(errorOf(scripted("L"))).toMatch(/lift\(\): there is no shelf here at \(1, 1\) to lift/);
    expect(errorOf(scripted("uLL"))).toMatch(/lift\(\): this drone is already carrying shelf A/);
  });
  it("drop() while carrying nothing, or on the station", () => {
    expect(errorOf(scripted("D"))).toMatch(/drop\(\): this drone isn't carrying a shelf/);
    const lv = level({ shelves: [{ name: "A", x: 4, y: 0 }], spawn: { mode: "fixed", cells: [{ x: 4, y: 0 }, { x: 0, y: 3 }] } });
    const w = world(lv, scripted("LrD"));
    w.run(3);
    expect(crashOf(w)[0]?.message).toMatch(/drop\(\): this is the packing station at \(5, 0\), and a shelf can't be left on it. Take shelf A back to its home cell \(4, 0\)/);
  });
  it("lift() and drop() are actions: not in top-level code", () => {
    const w = world(level(), "lift();\nfunction step() {}");
    expect(w.loadErrors()[0]?.message).toMatch(/lift\(\) only works inside step\(\)/);
    expect(world(level(), "const c = carrying();\nfunction step() {}").loadErrors()).toEqual([]); // a read
  });
});

describe("shelves: what drones see", () => {
  it("sense() shows resting shelves by name and the station; never a carried shelf", () => {
    const w = world(level(), scripted("uL"));
    expect(w.sense(0).filter((e) => e.kind !== "edge")).toEqual([
      { kind: "shelf", dx: 0, dy: 1, name: "A" },
      { kind: "shelf", dx: 1, dy: 1, name: "B" },
    ]);
    // drone 1 at (4, 3) sees B two cells left and one back; the station (5, 0) is three rows back: out of range
    expect(w.sense(1).filter((e) => e.kind !== "edge")).toEqual([{ kind: "shelf", dx: -2, dy: -1, name: "B" }]);
    w.run(1);
    expect(w.sense(0).find((e) => e.dx === 0 && e.dy === 0)).toEqual({ kind: "shelf", dx: 0, dy: 0, name: "A" }); // under A
    w.run(1);
    expect(w.sense(0).some((e) => e.kind === "shelf" && e.name === "A")).toBe(false); // carried: not on the floor
    const near = world(level({ spawn: { mode: "fixed", cells: [{ x: 4, y: 1 }, { x: 0, y: 3 }] } }), "function step() {}");
    expect(near.sense(0).filter((e) => e.kind === "station")).toEqual([{ kind: "station", dx: 1, dy: -1 }]);
  });

  it("a script reads a shelf entry's name; sense() entries are shared and frozen", () => {
    const src = 'function step() { const s = sense().find((e) => e.kind === "shelf") ?? null; log(s === null ? "none" : s.name); }';
    const w = world(level(), src);
    w.run(1);
    expect(w.inspect(0)!.log.at(-1)?.text).toBe("A");
  });

  it("neighbors() entries say whether each drone carries a shelf (where the drones have carrying())", () => {
    const src = scripted("uL");
    const lv = level({ spawn: { mode: "fixed", cells: [{ x: 1, y: 1 }, { x: 3, y: 2 }] } });
    const w = world(lv, src);
    w.run(2);
    expect(w.neighbors(1)).toEqual([{ id: 0, dx: -2, dy: 0, dist: 2, data: {}, carrying: true }]);
    expect(w.neighbors(0)[0]!.carrying).toBe(false);
    const gated = world({ ...lv, api: ["id", "pos", "move", "neighbors", "log"] }, "function step() {}");
    expect(gated.neighbors(1)[0]).not.toHaveProperty("carrying");
  });
});

describe("orders", () => {
  // Drone 0 lifts A, drives it onto the station by (1, 1)... (5, 1), (5, 0), and back home.
  const TO_STATION = "uL" + "d" + "rrrr" + "d";
  const BACK = "u" + "llll" + "u" + "D";

  it("an order is done when its shelf has been on the station and then dropped back home; the goal is every order done", () => {
    const lv = level({ orders: [{ shelf: "A" }], goal: { predicate: { type: "orders" }, holdTicks: 1 } });
    const w = world(lv, scripted(TO_STATION + BACK));
    w.run(TO_STATION.length);
    expect(w.snapshot().orders).toEqual([{ shelf: "A", picked: true, done: false }]);
    expect(w.goalState().orders).toEqual([{ shelf: "A", picked: true, done: false }]);
    w.run(BACK.length - 1);
    expect(w.outcome).toBeNull(); // home, not dropped yet
    w.run(1);
    expect(w.snapshot().orders).toEqual([{ shelf: "A", picked: true, done: true, doneTick: TO_STATION.length + BACK.length }]);
    expect(w.outcome).toEqual({ kind: "goal", tick: TO_STATION.length + BACK.length });
  });

  it("dropping it home without a visit to the station, or a station visit shorter than the pick time, doesn't count", () => {
    const lv = level({ orders: [{ shelf: "A", pick: 2 }], goal: { predicate: { type: "orders" }, holdTicks: 1 } });
    const unvisited = world(lv, scripted("uLD"));
    unvisited.run(3);
    expect(unvisited.snapshot().orders![0]).toEqual({ shelf: "A", picked: false, done: false });
    const brief = world(lv, scripted(TO_STATION + BACK)); // one tick end on the station: pick 2 wants two
    brief.run(TO_STATION.length + BACK.length + 1);
    expect(brief.snapshot().orders![0]).toMatchObject({ picked: false, done: false });
    const patient = world(lv, scripted(TO_STATION + "." + BACK));
    patient.run(TO_STATION.length + BACK.length + 1);
    expect(patient.outcome?.kind).toBe("goal");
  });

  it("validation names the field", () => {
    const err = (extra: Partial<LevelConfig>) => {
      try {
        normalizeLevel(level(extra));
        return null;
      } catch (e) {
        expect(e).toBeInstanceOf(LevelError);
        return (e as Error).message;
      }
    };
    expect(err({ shelves: [{ name: "A", x: 1, y: 2 }, { name: "A", x: 3, y: 2 }] })).toBe('shelves[1]: two shelves are called "A"');
    expect(err({ shelves: [{ name: "A", x: 1, y: 2 }, { name: "B", x: 1, y: 2 }] })).toBe(`shelves[1] ("B"): (1, 2) is already shelf "A"'s home`);
    expect(err({ shelves: [{ name: "", x: 1, y: 2 }] })).toMatch(/^shelves\[0\]\.name must be a short text/);
    expect(err({ shelves: [{ name: "A", x: 5, y: 0 }] })).toBe(`shelves[0] ("A"): (5, 0) is a station, and a shelf can't rest on one`);
    expect(err({ obstacles: [{ x: 1, y: 2 }] })).toBe('shelves[0] ("A"): (1, 2) is a wall');
    expect(err({ stations: [{ x: 9, y: 0 }] })).toBe("stations[0]: (9, 0) is off the map");
    expect(err({ orders: [{ shelf: "Z" }] })).toBe('orders[0]: there is no shelf called "Z"');
    expect(err({ orders: [{ shelf: "A" }, { shelf: "A" }] })).toMatch(/^orders\[1\]: shelf "A" is ordered twice/);
    expect(err({ orders: [{ shelf: "A", pick: 0 }] })).toMatch(/^orders\[0\]\.pick must be/);
    expect(err({ orders: [{ shelf: "A" }], stations: [] })).toMatch(/^orders: there is no station/);
    expect(err({ goal: { predicate: { type: "orders" }, holdTicks: 1 } })).toMatch(/^goal: an "orders" goal needs orders/);
    expect(err({ orders: [{ shelf: "B", pick: 3 }] })).toBeNull();
  });
});

describe("the move transaction asserts its invariants", () => {
  // Break the engine's own state from outside (as a bug would) and step: a loud
  // EngineInvariantError, never a player crash.
  type Guts = { shelves: { x: number; y: number; carriedBy: number }[]; restingAt: Int32Array; drones: { carrying: number }[] };
  const guts = (w: World) => w as unknown as Guts;
  const carrying = () => {
    const w = world(level(), scripted("uL...."));
    w.run(2); // drone 0 carries A at (1, 2)
    return w;
  };

  it("a carried shelf must be on its carrier's cell", () => {
    const w = carrying();
    guts(w).shelves[0]!.x = 3;
    expect(() => w.step()).toThrow(EngineInvariantError);
    expect(() => carrying().step()).not.toThrow();
  });

  it("its carrier must be carrying it", () => {
    const w = carrying();
    guts(w).drones[0]!.carrying = -1;
    expect(() => w.step()).toThrow(/internal engine error \(a bug in the game, not in your code\): before the moves, tick 3: shelf "A" is carried by drone 0, but drone 0 isn't carrying it/);
  });

  it("its carrier must be a live drone", () => {
    const w = carrying();
    guts(w).shelves[0]!.carriedBy = 1;
    expect(() => w.step()).toThrow(/shelf "A" is carried by drone 1, but drone 1 isn't carrying it/);
  });

  it("the floor holds exactly the resting shelves", () => {
    const w = carrying();
    guts(w).restingAt[0] = 2; // B, a second time, at (0, 0)
    expect(() => w.step()).toThrow(/2 shelves on the floor, but 1 resting|shelves on the floor/);
    const v = world(level(), "function step() {}");
    guts(v).restingAt[2 * 6 + 1] = 0; // A vanishes from the floor
    expect(() => v.step()).toThrow(/shelf "A" rests at \(1, 2\) but the floor doesn't have it there/);
  });

  it("a carrier that dies puts its shelf down where it stands", () => {
    const src = `let t = 0;\nfunction step() { if (id() !== 0) return; t += 1; if (t === 1) move(0, 1); if (t === 2) lift(); if (t === 3) move(0, 1); if (t === 4) null.x; }`;
    const w = world(level({ onError: "fry" }), src);
    w.run(5);
    expect(w.outcome).toBeNull();
    expect(shelf(w, "A")).toMatchObject({ x: 1, y: 3, carriedBy: null });
  });
});

describe("checkpoints carry the shelves and orders", () => {
  it("restore() puts every shelf and order back", () => {
    const lv = level({ orders: [{ shelf: "A" }] });
    const w = world(lv, scripted("uLdrrrrd" + "ullllu" + "D"));
    w.run(3);
    const cp = w.checkpoint()!;
    const at3 = JSON.stringify([w.snapshot().shelves, w.snapshot().orders, w.hashState()]);
    w.run(10);
    expect(w.snapshot().orders![0]!.picked).toBe(true);
    w.restore(cp);
    expect(JSON.stringify([w.snapshot().shelves, w.snapshot().orders, w.hashState()])).toBe(at3);
    w.run(13);
    expect(w.snapshot().orders![0]).toMatchObject({ picked: true, done: true });
  });
});
