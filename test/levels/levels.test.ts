// Act 1 levels with the real Lua VM: reference solutions pass on every test
// seed, starters do not, naive solutions fail where intended, and verification
// is deterministic.

import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { keyframesOf } from "../../src/engine/goals";
import type { GoalPredicate, PictureCell } from "../../src/engine/types";
import { LEVELS, levelById, type Level } from "../../src/levels/index";
import { validateLevelFile } from "../../src/levels/schema";
import { verifySolution } from "../../src/verify/verify";
import { loadLuaRuntime } from "../../src/vm/index";
import type { LuaRuntime } from "../../src/vm/types";

const solution = (name: string) => readFileSync(new URL(`../../src/levels/solutions/${name}.lua`, import.meta.url), "utf8");
const solutionFor = (l: Level) => solution(l.starter.replace(/\.lua$/, ""));

let runtime: LuaRuntime;
beforeAll(async () => {
  runtime = await loadLuaRuntime();
});

const verify = (l: Level, source: string) => verifySolution({ level: l.config, source, seeds: l.testSeeds, runtime });

describe("level registry", () => {
  it("loads Act 1 in order, all marked as drafts, side view, with plan data", () => {
    expect(LEVELS.map((l) => l.id)).toEqual(["first-light", "crossing-paths", "on-the-beat"]);
    for (const l of LEVELS) {
      expect(l.meta.draft, l.id).toBe(true);
      expect(l.config.view).toBe("side");
      expect(l.config.plan).toBeDefined();
      expect(l.testSeeds.length).toBeGreaterThanOrEqual(5);
      expect(l.starterCode.length).toBeGreaterThan(0);
    }
  });

  it("launch pads are row 0 (y is altitude)", () => {
    for (const l of LEVELS) {
      const s = l.config.spawn;
      const ys = s.mode === "fixed" ? s.cells.map((c) => c.y) : s.zones.map((z) => z.y + z.h - 1);
      expect(Math.max(...ys), l.id).toBe(0);
    }
  });

  it("plan data agrees with the goal pictures", () => {
    const cellsOf = (p: GoalPredicate): PictureCell[] => (p.type === "picture" ? p.cells : []);
    const key = (c: { x: number; y: number }, rgb: number[]) => `${c.x},${c.y}:${rgb.join(",")}`;
    type Slot = { x: number; y: number; r: number; g: number; b: number };
    const slotKeys = (slots: Slot[]) => slots.filter((s) => s.r || s.g || s.b).map((s) => key(s, [s.r, s.g, s.b])).sort();
    for (const id of ["first-light", "crossing-paths"]) {
      const l = levelById(id)!;
      const goal = cellsOf(l.config.goal!.predicate).map((c) => key(c, c.color)).sort();
      expect(slotKeys(l.config.plan as unknown as Slot[]), id).toEqual(goal);
      expect((l.config.plan as unknown[]).length).toBe(l.config.droneCount);
    }
    const beat = levelById("on-the-beat")!;
    const frames = (beat.config.plan as unknown as { frames: Slot[][] }).frames;
    const kfs = keyframesOf(beat.config.goal!);
    expect(frames.length).toBe(kfs.length);
    kfs.forEach((k, i) => expect(slotKeys(frames[i]!)).toEqual(cellsOf(k.predicate).map((c) => key(c, c.color)).sort()));
  });

  it("validation names the file and the problem", () => {
    const good = JSON.parse(JSON.stringify(levelById("first-light")!));
    expect(() => validateLevelFile({ ...good, id: "Bad Id" }, "x.json")).toThrow(/x\.json: id/);
    expect(() => validateLevelFile({ ...good, testSeeds: [] }, "x.json")).toThrow(/testSeeds/);
    expect(() => validateLevelFile({ ...good, testSeeds: [1, 1] }, "x.json")).toThrow(/repeat/);
    expect(() => validateLevelFile({ ...good, meta: {} }, "x.json")).toThrow(/meta\.draft/);
    expect(() => validateLevelFile({ ...good, config: { ...good.config, goal: undefined } }, "x.json")).toThrow(/goal is required/);
    expect(() => validateLevelFile({ ...good, config: { ...good.config, droneCount: 9 } }, "x.json")).toThrow(/fixed spawn lists 8 cells for 9 drones/);
    expect(() => validateLevelFile({ ...good, config: { ...good.config, plan: { x: Infinity } } }, "x.json")).toThrow(/finite/);
  });
});

describe("Act 1 with real Lua", () => {
  it("every reference solution passes on every test seed", () => {
    for (const l of LEVELS) {
      const r = verify(l, solutionFor(l));
      expect(r.seeds.filter((s) => !s.passed).map((s) => `${s.seed}: ${s.reason}`), l.id).toEqual([]);
      expect(r.passed).toBe(true);
      console.log(`${l.id}: reference scores ${JSON.stringify(r.scores)}`);
    }
  });

  it("reference scores (update deliberately when a level changes)", () => {
    const scores = Object.fromEntries(LEVELS.map((l) => [l.id, verify(l, solutionFor(l)).scores]));
    expect(scores).toEqual({
      "first-light": { codeSize: 79, ticks: 18, drones: 8, energy: 204 },
      "crossing-paths": { codeSize: 127, ticks: 99, drones: 12, energy: 755 },
      "on-the-beat": { codeSize: 265, ticks: 67, drones: 10, energy: 626 },
    });
  });

  it("no starter code passes", () => {
    for (const l of LEVELS) {
      const r = verify(l, l.starterCode);
      expect(r.passed, l.id).toBe(false);
      expect(r.scores).toBeNull();
    }
    // First light's starter runs out of time with the outer pixels unfilled.
    expect(verify(levelById("first-light")!, levelById("first-light")!.starterCode).seeds[0]!.outcome?.kind).toBe("timeout");
    // On the beat's starter shows frame 1 and stops there.
    const beat = verify(levelById("on-the-beat")!, levelById("on-the-beat")!.starterCode).seeds[0]!;
    expect(beat).toMatchObject({ checkpoint: 1, checkpoints: 3 });
    expect(beat.reason).toMatch(/time limit .* reached checkpoint 1\/3 at tick \d+/);
  });

  it("Crossing paths: the climb-then-slide solution from level 1 crashes", () => {
    const l = levelById("crossing-paths")!;
    const r = verify(l, solution("first_light"));
    for (const s of r.seeds) {
      expect(s.outcome?.kind).toBe("crash");
      expect(s.outcome).toMatchObject({ kind: "crash", tick: 4, crashes: [{ reason: "contest", drones: [10, 11], cells: [{ x: 8, y: 3 }] }] });
      expect(s.reason).toBe("crash at tick 4: drones 10, 11 all moved into (8,3)");
    }
  });

  it("On the beat: hard-coding slots by id fails on random spawn orders", () => {
    const l = levelById("on-the-beat")!;
    const byId = `
frame = 1
t = 0
function step()
  t = t + 1
  local s = plan().frames[frame][id()]
  local x, y = pos()
  if y < s.y then move(0, 1) elseif x < s.x then move(1, 0) elseif x > s.x then move(-1, 0)
  else light(s.r, s.g, s.b) end
  if t % 40 == 0 and frame < 3 then frame = frame + 1 end
end`;
    const r = verify(l, byId);
    expect(r.passed).toBe(false);
    expect(r.seeds.every((s) => !s.passed)).toBe(true);
    expect(r.seeds.some((s) => s.outcome?.kind === "crash")).toBe(true);
  });

  it("verification is deterministic: identical reports across reruns", () => {
    for (const l of LEVELS) {
      const a = verify(l, solutionFor(l));
      const b = verify(l, solutionFor(l));
      expect(b).toEqual(a);
    }
    const beat = levelById("on-the-beat")!;
    const a = verify(beat, beat.starterCode);
    expect(verify(beat, beat.starterCode)).toEqual(a);
    // different spawn orders really differ between seeds
    expect(new Set(verify(beat, solutionFor(beat)).seeds.map((s) => s.hash)).size).toBe(beat.testSeeds.length);
  });

  it("reports a script that fails to load", () => {
    const l = levelById("first-light")!;
    const r = verify(l, "function step(");
    expect(r.passed).toBe(false);
    expect(r.seeds[0]!.reason).toMatch(/^script failed to load: drone:1:/);
    expect(r.seeds[0]!.ticks).toBe(0);
  });
});
