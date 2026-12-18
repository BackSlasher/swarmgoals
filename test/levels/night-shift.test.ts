// 2-1 Night shift, the first Act 2 level: ground robots, pallets that differ
// per test (randomness step 3), and sense(). The decoys are run by
// decoys.test.ts; this file checks the map against the plan's rules, the
// starter's visible failure, and the hints' story.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { normalizeLevel } from "../../src/engine/level";
import { applyTestCase } from "../../src/engine/testcase";
import type { Cell } from "../../src/engine/types";
import { levelById, LEVELS } from "../../src/levels/index";
import { verifySolution, type VerifyReport } from "../../src/verify/verify";
import { createJsRuntime } from "../../src/worker/jsRuntime";

const level = levelById("night-shift")!;
const reference = readFileSync(new URL("../../src/levels/solutions/night_shift.js", import.meta.url), "utf8");
const run = (source: string): VerifyReport => verifySolution({ level: level.config, source, tests: level.tests, runtime: createJsRuntime() });

/** The four aisles: two lanes each, between the walls at x = 0, 3, 6, 9, 12. */
const AISLES = [[1, 2], [4, 5], [7, 8], [10, 11]];

describe("2-1 Night shift", () => {
  it("is the first level of Act 2: ground robots with sense(), which no Act 1 level has", () => {
    expect([level.act, level.order]).toEqual([2, 1]);
    expect(level.config.chassis).toBe("ground");
    expect(level.config.api).toContain("sense");
    for (const l of LEVELS.filter((x) => x.act === 1)) expect(l.config.api, l.id).not.toContain("sense");
    expect(level.client).toMatch(/^Brickyard Fulfilment/);
  });

  it("each robot's bay is at the far end of its own aisle, and plan()[id()] is it", () => {
    const spawn = level.config.spawn;
    expect(spawn.mode).toBe("fixed");
    const starts = (spawn as { cells: Cell[] }).cells;
    const bays = level.config.plan as unknown as Cell[];
    const goal = level.config.goal!.predicate;
    expect(goal.type).toBe("picture");
    starts.forEach((s, i) => {
      const aisle = AISLES.findIndex((a) => a.includes(s.x));
      expect(s.y, `robot ${i} starts at the dock`).toBe(1);
      expect(AISLES[aisle], `robot ${i}'s bay`).toContain(bays[i]!.x);
      expect(bays[i]!.y).toBe(6);
      expect(goal.type === "picture" && goal.cells[i]).toEqual({ ...bays[i], drone: i });
    });
  });

  it("pallets differ in every test and always leave a way round: rows 2 to 5, in the aisles, at least two rows apart within an aisle", () => {
    const layouts = new Set<string>();
    for (const t of level.tests) {
      const run = applyTestCase(level.config, t).level;
      const pallets = run.pallets ?? [];
      expect(t.pallets, `${t.name} has its own pallets`).toBeDefined();
      layouts.add(JSON.stringify([...pallets].sort((a, b) => a.x - b.x || a.y - b.y)));
      normalizeLevel(run); // on the floor, not on a wall
      for (const p of pallets) {
        expect(p.y, `${t.name}: (${p.x}, ${p.y})`).toBeGreaterThanOrEqual(2);
        expect(p.y, `${t.name}: (${p.x}, ${p.y})`).toBeLessThanOrEqual(5);
        expect(AISLES.flat(), `${t.name}: (${p.x}, ${p.y}) in an aisle`).toContain(p.x);
      }
      for (const a of AISLES) {
        const rows = pallets.filter((p) => a.includes(p.x)).map((p) => p.y).sort((m, n) => m - n);
        for (let i = 1; i < rows.length; i++) expect(rows[i]! - rows[i - 1]!, `${t.name}: aisle ${a}`).toBeGreaterThanOrEqual(2);
      }
    }
    expect(layouts.size).toBe(level.tests.length);
    expect(level.tests[0]!.pallets).toEqual(level.config.pallets); // Test 1 is the floor plan in the briefing
  });

  it("the reference passes every test with well over half the time limit to spare", () => {
    const r = run(reference);
    expect(r.tests.filter((t) => !t.passed).map((t) => `${t.name}: ${t.reason}`)).toEqual([]);
    for (const t of r.tests) expect(t.outcome!.tick, t.name).toBeLessThanOrEqual(level.config.maxTicks / 2);
  });

  it("the starter drives straight into a pallet: a visible crash on every test, by tick 4", () => {
    const r = run(level.starterCode);
    for (const t of r.tests) {
      expect(t.outcome?.kind, t.name).toBe("crash");
      expect(t.outcome!.tick, t.name).toBeLessThanOrEqual(4);
      const crashes = t.outcome!.kind === "crash" ? t.outcome!.crashes : [];
      expect(crashes.every((c) => c.reason === "obstacle" && c.hit === "pallet"), t.name).toBe(true);
    }
  });

  it("the nudges' helper and the last nudge's line, pasted over the starter's move, solve it", () => {
    const helper = /`(const blocked = [^`]+)`/.exec(level.nudges![1]!)![1]!;
    const last = level.nudges!.at(-1)!;
    const line = last.slice(last.lastIndexOf("`", last.length - 2) + 1, -1);
    expect(line).toBe("if (!blocked(0, 1)) move(0, 1); else if (!blocked(1, 0)) move(1, 0); else move(-1, 0);");
    const FORWARD = "  move(0, 1); // forward\n";
    expect(level.starterCode).toContain(FORWARD);
    const r = run(level.starterCode.replace(FORWARD, `  ${helper}\n  ${line}\n`));
    expect(r.tests.filter((t) => !t.passed).map((t) => `${t.name}: ${t.reason}`)).toEqual([]);
  });

  it("the starter's header is short: what it does, how it fails, the approach", () => {
    const header = level.starterCode.split("\n").filter((l, i, all) => l.startsWith("//") && all.slice(0, i).every((p) => p.startsWith("//")));
    expect(header.length).toBeLessThanOrEqual(6);
    expect(level.starterCode).toContain("TODO");
  });
});
