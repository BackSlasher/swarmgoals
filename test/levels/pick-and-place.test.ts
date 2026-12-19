// 2-2 Pick and place: shelves, lift()/drop()/carrying(), the packing station
// and named orders. The decoys are run by decoys.test.ts; this file checks the
// map against the plan (every order at the back of a column, a drone parked
// under the front of each, one way into the station), the starter's visible
// failure (the under rule), the nudges' code, and how the decoys fail.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { normalizeLevel } from "../../src/engine/level";
import { applyTestCase } from "../../src/engine/testcase";
import type { Cell } from "../../src/engine/types";
import { levelById, LEVELS } from "../../src/levels/index";
import { verifySolution, type VerifyReport } from "../../src/verify/verify";
import { createJsRuntime } from "../../src/worker/jsRuntime";

const level = levelById("pick-and-place")!;
const read = (path: string) => readFileSync(new URL(`../../src/levels/${path}`, import.meta.url), "utf8");
const reference = read("solutions/pick_and_place.js");
const run = (source: string): VerifyReport => verifySolution({ level: level.config, source, tests: level.tests, runtime: createJsRuntime() });
const failures = (r: VerifyReport) => r.tests.filter((t) => !t.passed).map((t) => `${t.name}: ${t.reason}`);

interface Plan {
  station: Cell;
  orders: { shelf: string; home: Cell }[];
}

describe("2-2 Pick and place", () => {
  it("follows Night shift, and brings lift(), drop() and carrying(), which no earlier level has", () => {
    expect([level.act, level.order]).toEqual([2, 2]);
    expect(level.config.chassis).toBe("ground");
    for (const n of ["lift", "drop", "carrying"]) {
      expect(level.config.api).toContain(n);
      for (const l of LEVELS.filter((x) => x.act < 2 || (x.act === 2 && x.order < 2))) expect(l.config.api, `${l.id}: ${n}`).not.toContain(n);
    }
  });

  it("the map: one station with one way in, a drone under the front shelf of each column, every order at the back of a column", () => {
    const n = normalizeLevel(level.config);
    expect(n.stationCells).toEqual([{ x: 6, y: 0 }]);
    const free = (x: number, y: number) => n.grid.inBounds(x, y) && !n.blocked[n.grid.index(x, y)];
    const doors = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => free(6 + dx!, 0 + dy!));
    expect(doors).toEqual([[0, 1]]); // entered from (6, 1) only
    const starts = (level.config.spawn as { cells: Cell[] }).cells;
    const shelfAt = new Map(n.shelves.map((s) => [`${s.x},${s.y}`, s.name]));
    for (const t of level.tests) {
      const cfg = applyTestCase(level.config, t).level;
      const plan = cfg.plan as unknown as Plan;
      expect(plan.station).toEqual({ x: 6, y: 0 });
      expect(plan.orders).toHaveLength(starts.length);
      expect(new Set(plan.orders.map((o) => o.shelf)), t.name).toEqual(new Set(cfg.orders!.map((o) => o.shelf)));
      for (const [i, o] of plan.orders.entries()) {
        expect(shelfAt.get(`${o.home.x},${o.home.y}`), `${t.name}: drone ${i}'s order`).toBe(o.shelf);
        expect(o.home.y, `${t.name}: ${o.shelf} is in the back row`).toBe(5);
        expect(shelfAt.has(`${o.home.x},${o.home.y - 1}`), `${t.name}: ${o.shelf} has a shelf in front of it`).toBe(true);
      }
    }
    starts.forEach((s, i) => expect(shelfAt.has(`${s.x},${s.y}`), `drone ${i} starts under a shelf`).toBe(true));
    // the tests differ in who fetches which order; Test 1 is the floor plan (drone i, column i)
    expect(new Set(level.tests.map((t) => JSON.stringify(applyTestCase(level.config, t).level.plan))).size).toBe(level.tests.length);
    expect((level.config.plan as unknown as Plan).orders.map((o, i) => o.home.x - i)).toEqual([2, 2, 2, 2]);
  });

  it("the reference passes every test with over half the time limit to spare", () => {
    const r = run(reference);
    expect(failures(r)).toEqual([]);
    for (const t of r.tests) expect(t.outcome!.tick, t.name).toBeLessThanOrEqual(level.config.maxTicks / 2);
  });

  it("the starter backs its shelf into the one behind it: in Test 1 every drone, at tick 5", () => {
    const r = run(level.starterCode);
    expect(r.passed).toBe(false);
    const t1 = r.tests[0]!.outcome!;
    expect(t1.kind).toBe("crash");
    expect(t1.tick).toBe(5);
    const crashes = t1.kind === "crash" ? t1.crashes : [];
    expect(crashes.map((c) => [c.drones[0], c.reason, c.hit])).toEqual([0, 1, 2, 3].map((d) => [d, "obstacle", "shelf"]));
  });

  it("the nudges' lines, pasted over the starter's TODOs, solve it", () => {
    const code = (s: string) => [...s.matchAll(/`([^`]+)`/g)].map((m) => m[1]!).filter((c) => c.includes(";"));
    const [route, turns] = code(level.nudges![1]!);
    const [home] = code(level.nudges![2]!);
    const TURNS = "  // TODO: wait for your turn: drone 0 goes first, then drone 1, ...\n";
    const OUT = /    \/\/ TODO: carrying, the stack is in the way[^\n]*\n(?:    [^\n]*\n){3}/;
    const HOME = "    // TODO: take it home the same way round, and drop() it in its home cell\n";
    expect(level.starterCode).toContain(TURNS);
    expect(level.starterCode).toMatch(OUT);
    expect(level.starterCode).toContain(HOME);
    const fixed = level.starterCode.replace(TURNS, `  ${turns}\n`).replace(OUT, `    ${route}\n`).replace(HOME, `    ${home}\n`);
    expect(failures(run(fixed))).toEqual([]);
  });

  it("the starter's header is short: what it does, how it fails, the approach", () => {
    const header = level.starterCode.split("\n").filter((l, i, all) => l.startsWith("//") && all.slice(0, i).every((p) => p.startsWith("//")));
    expect(header.length).toBeLessThanOrEqual(6);
    expect(level.starterCode).toContain("TODO");
  });

  it("decoys fail for the reasons they give", () => {
    const decoy = (name: string) => run(read(`decoys/pick-and-place/${name}.js`));
    // retracing the way in, carrying: the under rule
    const back = decoy("crash-turns-by-id").tests[0]!.outcome!;
    expect(back.kind === "crash" && back.crashes[0]).toMatchObject({ reason: "obstacle", hit: "shelf", drones: [0] });
    // never bringing the shelf home: every order is picked, none is done, and time runs out
    const never = decoy("never-home").tests[0]!;
    expect(never.outcome!.kind).toBe("timeout");
    expect(never.reason).toContain("orders 0/4 done (A, B, C, D are picked but not back home)");
    // drop() on the station: a runtime error, which ends the run
    const station = decoy("crash-drop-at-station").tests[0]!.outcome!;
    expect(station.kind === "crash" && station.crashes[0]!.reason).toBe("error");
    expect(station.kind === "crash" && station.crashes[0]!.message).toContain("a shelf can't be left on it");
    // the right routes without turns: the queue meets itself at the station's door
    const queue = decoy("crash-no-turns").tests[0]!.outcome!;
    expect(queue.kind).toBe("crash");
  });
});
