// route(x, y, avoid): the autopilot's path planner (src/engine/route.ts,
// World.route, the VM builtin in src/jsvm/builtins.ts). Shortest-way first
// steps round walls (the floor plan) and the cells the
// player lists; its cost; its errors; its gating.

import { describe, expect, it } from "vitest";
import { apiMissingMessage } from "../../src/engine/api";
import { routeSteps } from "../../src/engine/route";
import type { LevelConfig } from "../../src/engine/types";
import { World } from "../../src/engine/world";
import { CompileError, compileProgram } from "../../src/jsvm/compile";
import { makeVM, testHost } from "../../src/jsvm/testutil";
import { levelById } from "../../src/levels/index";
import { createJsRuntime } from "../../src/worker/jsRuntime";

/** A width x height grid with the listed cells solid. */
function grid(width: number, height: number, solid: [number, number][] = []): Uint8Array {
  const g = new Uint8Array(width * height);
  for (const [x, y] of solid) g[y * width + x] = 1;
  return g;
}

describe("routeSteps (the search)", () => {
  it("open floor: the steps that close a gap, the bigger gap first; [] when already there", () => {
    expect(routeSteps(8, 8, 1, 1, 5, 3, grid(8, 8))).toEqual({ steps: [[1, 0], [0, 1]], explored: expect.any(Number) });
    expect(routeSteps(8, 8, 5, 1, 4, 6, grid(8, 8)).steps).toEqual([[0, 1], [-1, 0]]);
    expect(routeSteps(8, 8, 3, 3, 3, 0, grid(8, 8)).steps).toEqual([[0, -1]]);
    expect(routeSteps(8, 8, 3, 3, 3, 3, grid(8, 8))).toEqual({ steps: [], explored: 0 });
  });

  it("goes round a wall; both ways round, when they are equally short, nearest the target first and then right, left, forward, back", () => {
    //   3 . . . . .
    //   2 . # # # .     target (2, 3), drone (2, 1): round either end of the wall, 6 moves
    //   1 . . d . .
    //   0 . . . . .
    const wall = grid(5, 4, [[1, 2], [2, 2], [3, 2]]);
    expect(routeSteps(5, 4, 2, 1, 2, 3, wall).steps).toEqual([[1, 0], [-1, 0]]);
    // from (3, 1) only right is on a shortest way (round the right end: 4 moves; the left end: 6)
    expect(routeSteps(5, 4, 3, 1, 2, 3, wall).steps).toEqual([[1, 0]]);
  });

  it("no way (walled in, or the target cut off): []", () => {
    const pen = grid(5, 5, [[1, 2], [3, 2], [2, 1], [2, 3]]);
    expect(routeSteps(5, 5, 2, 2, 0, 0, pen).steps).toEqual([]);
    expect(routeSteps(5, 5, 0, 0, 2, 2, pen).steps).toEqual([]);
  });

  it("the drone's own cell and the target are never solid", () => {
    const g = grid(5, 1, [[0, 0], [4, 0]]);
    expect(routeSteps(5, 1, 0, 0, 4, 0, g).steps).toEqual([[1, 0]]);
  });

  it("stops when it reaches the drone: a near target explores a few cells, a far one most of the map", () => {
    const near = routeSteps(16, 12, 7, 5, 7, 6, grid(16, 12));
    const far = routeSteps(16, 12, 0, 0, 15, 11, grid(16, 12));
    expect(near.explored).toBe(1);
    expect(far.explored).toBeGreaterThan(150);
    expect(far.explored).toBeLessThanOrEqual(16 * 12);
  });

  it("deterministic: the same answer every time, whatever was searched before", () => {
    const g = grid(16, 12, [[5, 5], [6, 5], [7, 5]]);
    const a = routeSteps(16, 12, 6, 2, 6, 9, g);
    routeSteps(40, 30, 0, 0, 39, 29, new Uint8Array(1200));
    expect(routeSteps(16, 12, 6, 2, 6, 9, g)).toEqual(a);
    expect(a.steps).toEqual([[0, 1], [1, 0], [-1, 0]]); // up to the wall first is as short as going round at once
  });
});

// 6 x 4, ground robots. Walls at (2, 0) and (2, 1); a pallet at (4, 2); shelves A at (1, 2) and B at (1, 3).
//   3 . B . . . .
//   2 . A . . p .
//   1 . . # . . .
//   0 d . # . . .
//     0 1 2 3 4 5
function level(extra: Partial<LevelConfig> = {}): LevelConfig {
  return {
    width: 6,
    height: 4,
    chassis: "ground",
    obstacles: [{ x: 2, y: 0 }, { x: 2, y: 1 }],
    pallets: [{ x: 4, y: 2 }],
    shelves: [{ name: "A", x: 1, y: 2 }, { name: "B", x: 1, y: 3 }],
    droneCount: 2,
    spawn: { mode: "fixed", cells: [{ x: 0, y: 0 }, { x: 5, y: 3 }] },
    comm: { range: 3, latency: 1 },
    moveMode: "4way",
    vm: { instructionBudget: 50_000, budgetMode: "abort", memoryCap: 512 * 1024 },
    maxTicks: 60,
    ...extra,
  };
}

const world = (source = "function step() {}", lv = level()) => new World({ level: lv, seed: 1, runtime: createJsRuntime(), source, chunkName: "drone" });

describe("World.route: what is solid", () => {
  it("goes round walls; other robots are not avoided unless listed", () => {
    const w = world();
    // (0, 0) to (3, 0): round the top of the wall through (2, 2), 7 moves; right first or forward first
    expect(w.route(0, 3, 0, []).steps).toEqual([[1, 0], [0, 1]]);
    // drone 1 sits at (5, 3): not in the way unless listed
    expect(w.route(1, 5, 1, []).steps).toEqual([[0, -1]]);
    expect(w.route(1, 5, 1, [5, 2]).steps).toEqual([[-1, 0]]);
  });

  it("pallets and shelves are not on the floor plan: not avoided unless listed; a wall target has no way", () => {
    const w = world();
    // (5, 3) to (4, 1): straight through the pallet at (4, 2) unless the robot lists it
    expect(w.route(1, 4, 1, []).steps).toEqual([[0, -1], [-1, 0]]);
    expect(w.route(1, 4, 1, [4, 2]).steps).toEqual([[0, -1]]);
    expect(w.route(0, 2, 0, [])).toEqual({ steps: [], explored: 0 });
    expect(w.route(0, 4, 2, []).steps.length).toBeGreaterThan(0);
    // shelves too, laden or not: the robot says which to go round
    expect(w.route(0, 1, 3, []).steps.length).toBeGreaterThan(0);
  });

  it("avoid: listed cells are solid (off-map ones ignored); the target and the robot's own cell never are", () => {
    const w = world();
    expect(w.route(1, 3, 3, [4, 3]).steps).toEqual([[0, -1]]);
    expect(w.route(1, 3, 3, [3, 3, 5, 3, 99, 99, -1, 0]).steps).toEqual([[-1, 0]]);
  });

  it("an off-map target is an error at the call", () => {
    expect(() => world().route(0, 6, 0, [])).toThrow("route(x, y): (6, 0) is off the map, which is 6 x 4 (x 0 to 5, y 0 to 3)");
  });
});

describe("route() in drone code", () => {
  /** Run `body` in step() on a test host whose route() records its arguments and answers `steps`. */
  function call(body: string, steps: [number, number][] = [[1, 0]], explored = 0) {
    const seen: { x: number; y: number; avoid: readonly number[] }[] = [];
    const host = testHost({
      route: (_d, x, y, avoid) => {
        seen.push({ x, y, avoid: [...avoid] });
        return { steps, explored };
      },
    });
    const { vm, load } = makeVM(`let out = null;\nfunction step() {\n${body}\n}`, {}, host);
    expect(load.ok, load.error?.message).toBe(true);
    const r = vm.step();
    return { r, seen, out: vm.inspectGlobals().out, vm };
  }

  it("takes {x, y} or [x, y] cells (plan() entries and pos() will do); avoid may be omitted", () => {
    const a = call("out = route(3, 4, [{ x: 1, y: 2 }, [5, 6], pos()]);");
    expect(a.r.status).toBe("ok");
    expect(a.seen).toEqual([{ x: 3, y: 4, avoid: [1, 2, 5, 6, 3, 4] }]);
    expect(a.out).toEqual([[1, 0]]);
    expect(call("out = route(3, 4);").seen).toEqual([{ x: 3, y: 4, avoid: [] }]);
  });

  it("returns a fresh array the drone may change", () => {
    const a = call("out = route(0, 0, []); out.push([9, 9]); out[0][0] = 7;", [[0, 1], [1, 0]]);
    expect(a.r.status).toBe("ok");
    expect(a.out).toEqual([[7, 1], [1, 0], [9, 9]]);
  });

  it("player errors, in the game's words", () => {
    const err = (body: string) => {
      const { r } = call(body);
      expect(r.status).toBe("error");
      return (r as { error: { message: string } }).error.message;
    };
    expect(err('route("3", 4, []);')).toContain("route(x, y, avoid) expects two numbers for the cell to go to, got a string and a number");
    expect(err("route(2.5, 4, []);")).toContain("route(x, y, avoid) takes a whole-number cell; got route(2.5, 4)");
    expect(err("route(1, 2, { x: 1, y: 2 });")).toContain("route(x, y, avoid): avoid is a list of cells, such as [{x: 3, y: 4}] or [[3, 4]], but got an object");
    expect(err("route(1, 2, [[1, 2, 3]]);")).toContain("avoid[0] is an array of 3; a cell is [x, y] or {x, y}");
    expect(err("route(1, 2, [{ x: 1 }]);")).toContain("avoid[0] is an object without y");
    expect(err("route(1, 2, [[0, 0], 5]);")).toContain("avoid[1] is a number; a cell is {x, y} or [x, y]");
    expect(err("route(1, 2, [{ x: 1.5, y: 2 }]);")).toContain("avoid[0] is (1.5, 2); a cell's x and y are whole numbers");
    expect(err("route(1, 2, [{ id: 3, dx: 1, dy: 0 }]);")).toContain("avoid[0] has dx and dy but no x and y: avoid takes map cells, not offsets. For a neighbour n, use {x: me.x + n.dx, y: me.y + n.dy}");
  });

  it("costs 1, plus 1 per cell in avoid, plus 1 per cell the search explores", () => {
    const cost = (body: string, explored: number) => {
      const { r } = call(body, [[1, 0]], explored);
      return (r as { instructions: number }).instructions;
    };
    expect(cost("route(1, 2);", 40) - cost("route(1, 2);", 0)).toBe(40);
    // the same call with three cells in avoid and with none: 3 more
    const three = "const a = [[0, 0], [1, 1], [2, 2]]; const b = [[0, 0], [1, 1], [2, 2]].slice(3);";
    expect(cost(`${three} route(1, 2, a);`, 0) - cost(`${three} route(1, 2, b);`, 0)).toBe(3);
  });

  it("on the real 1-12 map: twelve drones can call it every tick well inside the budget", () => {
    const l = levelById("musical-chairs")!;
    // the worst case: a far target round a wall of avoided cells, from every drone, every tick
    const src = `const far = [];\nfor (let x = 0; x < 15; x++) far.push({ x, y: 6 });\nfunction step() { const s = route(15, 11, far); if (s.length > 0) status(String(s.length)); }`;
    const w = new World({ level: l.config, seed: 1, runtime: createJsRuntime(), source: src, chunkName: "drone" });
    w.run(3);
    expect(w.outcome).toBeNull();
    const used = w.snapshot().drones.map((d) => w.inspect(d.id)!.instructionsLastTick);
    expect(Math.max(...used)).toBeLessThan(400);
    expect(Math.max(...used)).toBeGreaterThan(100);
  });

  it("works in top-level code (a read)", () => {
    const l = levelById("musical-chairs")!;
    const src = "const first = route(8, 10, []);\nlog(first.length);\nfunction step() {}";
    const w = new World({ level: l.config, seed: 1, runtime: createJsRuntime(), source: src, chunkName: "drone" });
    expect(w.loadErrors()).toEqual([]);
    w.run(1);
    expect(w.outcome).toBeNull();
    expect(w.inspect(0)!.log.map((l) => l.text)).toEqual(["2"]);
  });
});

describe("gating", () => {
  it("before 1-12 it doesn't load, and says where it arrives; the name stays reserved", () => {
    const before = levelById("the-show-must-go-on")!.config.api!;
    expect(before).not.toContain("route");
    const err = (src: string) => {
      try {
        compileProgram(src, { api: before });
      } catch (e) {
        if (e instanceof CompileError) return e.message;
        throw e;
      }
      throw new Error("expected a compile error");
    };
    expect(apiMissingMessage("route")).toBe("`route()` isn't available yet: it arrives in 1-12 Musical chairs");
    expect(err("function step() { const s = route(1, 2, []); }")).toBe("`route()` isn't available yet: it arrives in 1-12 Musical chairs");
    expect(err("function step() { const route = 3; }")).toContain("`route` is the name of a drone built-in (it arrives in 1-12 Musical chairs); pick another name, like `steps` or `way`");
    for (const id of ["musical-chairs", "encore", "night-shift", "pick-and-place"]) expect(levelById(id)!.config.api, id).toContain("route");
    expect(() => compileProgram("function step() { route(1, 2); }")).not.toThrow(); // the sandbox: no list, every built-in
  });
});
