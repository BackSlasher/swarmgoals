import { describe, expect, it } from "vitest";
import { EXAMPLE_SCRIPTS } from "../sandbox/premades";
import { ScenePlayer } from "./player";
import { DEMO_FIREFLY_IDLE, DEMO_SCENES, fireflyWithIdle } from "./scenes";

describe("demo scenes", () => {
  it("have unique ids, a title and a one-line caption without vertical wording", () => {
    expect(new Set(DEMO_SCENES.map((s) => s.id)).size).toBe(DEMO_SCENES.length);
    for (const s of DEMO_SCENES) {
      expect(s.title).toBeTruthy();
      expect(s.caption.length).toBeLessThanOrEqual(70);
      expect(s.caption).not.toMatch(/\b(up|climb|rise|altitude|height)\b/i);
    }
  });

  it("have no goal: a demo never ends in 'solved'", () => {
    for (const s of DEMO_SCENES) expect(s.level().goal).toBeUndefined();
  });

  for (const s of DEMO_SCENES) {
    it(`${s.id}: a whole run without a crash or a load error`, () => {
      const p = new ScenePlayer(s);
      p.restart();
      let snap = p.restart();
      for (let i = 0; i < s.runTicks; i++) {
        snap = p.tick();
        expect(snap.outcome?.kind === "crash" ? snap.outcome : null, `tick ${snap.tick}`).toBeNull();
      }
      expect(snap.tick).toBe(s.runTicks);
      // Every drone has its light on by the end (the show is lights).
      expect(snap.drones.every((d) => d.led.some((c) => c > 0))).toBe(true);
      p.dispose();
    });
  }

  it("firefly: the demo's idle colour is visible and the flash stays brighter; the premade keeps its own", () => {
    const s = DEMO_SCENES.find((x) => x.id === "firefly")!;
    expect(s.source).toContain(`const IDLE = [${DEMO_FIREFLY_IDLE.join(", ")}];`);
    expect(EXAMPLE_SCRIPTS.firefly).toContain("const IDLE = [20, 20, 50];");
    const sum = (c: readonly number[]) => c[0]! + c[1]! + c[2]!;
    expect(sum(DEMO_FIREFLY_IDLE)).toBeGreaterThan(200);
    expect(sum(DEMO_FIREFLY_IDLE)).toBeLessThan(sum([255, 220, 60]) / 2);
    expect(() => fireflyWithIdle("light(1, 2, 3);", [1, 2, 3])).toThrow(/IDLE/);
    // in a run, idle drones show the demo colour
    const p = new ScenePlayer(s);
    let snap = p.restart();
    for (let i = 0; i < 5; i++) snap = p.tick();
    expect(snap.drones.some((d) => d.led.join() === DEMO_FIREFLY_IDLE.join())).toBe(true);
    p.dispose();
  });

  it("a scene starts over with the next seed once its run is up, after a short hold", () => {
    const s = { ...DEMO_SCENES.find((x) => x.id === "gather")!, runTicks: 5, tps: 3 };
    const p = new ScenePlayer(s, 7);
    expect(p.tick().tick).toBe(0); // the first call starts the first run
    for (let i = 1; i <= 5; i++) expect(p.tick().tick).toBe(i);
    expect(p.tick().tick).toBe(5); // held
    expect(p.tick().tick).toBe(5);
    expect(p.runs).toBe(1);
    expect(p.tick().tick).toBe(0); // the next run
    expect(p.runs).toBe(2);
    p.dispose();
  });
});
