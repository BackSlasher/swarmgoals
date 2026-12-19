import { describe, expect, it } from "vitest";
import type { DroneSnapshot, WorldSnapshot } from "../../engine/types";
import { paletteFromTheme, NEON_NIGHT, rgb01 } from "./palette";
import { ease, heldTargets, LOST_FX_MS, neighboursOf, padCells, padFor, padFromSpawn, SnapshotTimeline } from "./timeline";

function drone(id: number, x: number, y: number, led: [number, number, number] = [0, 0, 0]): DroneSnapshot {
  return { id, x, y, mdx: 0, mdy: 0, idx: 0, idy: 0, led, status: "", alive: true, lastError: null };
}

function snap(tick: number, drones: DroneSnapshot[], extra: Partial<WorldSnapshot> = {}): WorldSnapshot {
  return {
    tick,
    width: 8,
    height: 6,
    obstacles: [],
    drones,
    links: [],
    linksTruncated: false,
    commRange: 3,
    crash: null,
    outcome: null,
    goal: { defined: false, met: false, heldFor: 0, holdTicks: 1, checkpoint: 0, checkpoints: 1, checkpointTicks: [], keyframe: 0, label: null, targets: null, frame: null },
    stats: {} as WorldSnapshot["stats"],
    ...extra,
  };
}

describe("lost drones (level-caused failures)", () => {
  const lost = (d: DroneSnapshot, tick: number): DroneSnapshot => ({ ...d, alive: false, lost: { tick, cause: "battery failure" } });

  it("a drone lost since the last snapshot fades out where it was drawn, in its last LED colour", () => {
    const tl = new SnapshotTimeline();
    tl.push(snap(4, [drone(0, 2, 1, [255, 0, 0]), drone(1, 3, 1)]), 0, 100);
    tl.push(snap(5, [lost(drone(0, 2, 1, [255, 0, 0]), 5), drone(1, 3, 2)]), 1000, 100);
    expect(tl.lostFx).toEqual([{ id: 0, start: 1000, at: { x: 2, y: 1 }, led: [255, 0, 0] }]);
    expect(tl.fading(1000 + LOST_FX_MS - 1)).toBe(true);
    expect(tl.fading(1000 + LOST_FX_MS)).toBe(false);
    // still lost in the next snapshot: no second fade
    tl.push(snap(6, [lost(drone(0, 2, 1, [255, 0, 0]), 5), drone(1, 3, 3)]), 1100, 100);
    expect(tl.lostFx.length).toBe(1);
  });

  it("a drone already lost when the view arrives (a reload or a rewind) is simply gone", () => {
    const tl = new SnapshotTimeline();
    tl.push(snap(9, [lost(drone(0, 2, 1), 5)]), 0, 100);
    expect(tl.lostFx).toEqual([]);
    tl.push(snap(12, [drone(0, 2, 1)]), 10, 100);
    tl.push(snap(3, [lost(drone(0, 2, 1), 2)]), 20, 100); // backwards: not the same run going on
    expect(tl.lostFx).toEqual([]);
  });
});

describe("interpolation", () => {
  it("eases with smoothstep, clamped", () => {
    expect(ease(-1)).toBe(0);
    expect(ease(0.5)).toBe(0.5);
    expect(ease(2)).toBe(1);
    expect(ease(0.25)).toBeLessThan(0.25);
  });

  it("glides from the previous position over glideMs, then rests", () => {
    const tl = new SnapshotTimeline();
    tl.push(snap(0, [drone(1, 2, 0)]), 0, 100);
    expect(tl.gliding(10)).toBe(false); // nothing to glide from
    tl.push(snap(1, [drone(1, 2, 1)]), 1000, 100);
    const d = tl.cur!.drones[0]!;
    expect(tl.pos(d, 1000)).toEqual({ x: 2, y: 0 });
    expect(tl.pos(d, 1050).y).toBeCloseTo(0.5, 9);
    expect(tl.pos(d, 1100)).toEqual({ x: 2, y: 1 });
    expect(tl.gliding(1050)).toBe(true);
    expect(tl.gliding(1100)).toBe(false);
  });

  it("chains a snapshot arriving mid-glide from where the drone is drawn", () => {
    const tl = new SnapshotTimeline();
    tl.push(snap(0, [drone(1, 0, 0)]), 0, 100);
    tl.push(snap(1, [drone(1, 0, 1)]), 0, 100);
    tl.push(snap(2, [drone(1, 0, 2)]), 50, 100); // half-way through the first glide
    expect(tl.pos(tl.cur!.drones[0]!, 50).y).toBeCloseTo(0.5, 9);
  });

  it("snaps when the tick does not advance (reset, rewind)", () => {
    const tl = new SnapshotTimeline();
    tl.push(snap(5, [drone(1, 3, 3)]), 0, 100);
    tl.push(snap(0, [drone(1, 3, 0)]), 10, 100);
    expect(tl.pos(tl.cur!.drones[0]!, 10)).toEqual({ x: 3, y: 0 });
  });

  it("starts the crash and solved effects once per outcome", () => {
    const tl = new SnapshotTimeline();
    const crash = { kind: "crash" as const, tick: 4, crashes: [{ tick: 4, drones: [1, 2], cells: [{ x: 1, y: 1 }], reason: "contest" as const }] };
    tl.push(snap(4, [drone(1, 1, 1), drone(2, 1, 1)], { outcome: crash }), 100, 50);
    tl.push(snap(4, [drone(1, 1, 1), drone(2, 1, 1)], { outcome: crash }), 900, 50);
    expect(tl.crashFx?.start).toBe(100);
    expect([...tl.crashFx!.drones]).toEqual([1, 2]);
    tl.push(snap(0, [drone(1, 1, 0)]), 1000, 50);
    expect(tl.crashFx).toBeNull();
    tl.push(snap(9, [drone(1, 1, 0)], { outcome: { kind: "goal", tick: 9 } }), 2000, 50);
    expect(tl.solvedFx?.start).toBe(2000);
  });
});

describe("launch pad", () => {
  it("is the row the drones start on, from the leftmost to the rightmost", () => {
    expect(padCells([drone(1, 4, 0), drone(2, 2, 0), drone(3, 3, 0)])).toEqual([
      { x: 2, y: 0 },
      { x: 3, y: 0 },
      { x: 4, y: 0 },
    ]);
  });

  it("is absent for scattered starts", () => {
    expect(padCells([drone(1, 0, 0), drone(2, 3, 2)])).toEqual([]);
    expect(padCells([drone(1, 0, 0), drone(2, 30, 0)])).toEqual([]);
    expect(padCells([])).toEqual([]);
  });

  it("comes from fixed spawn cells only", () => {
    expect(padFromSpawn({ mode: "fixed", cells: [{ x: 1, y: 0 }, { x: 2, y: 0 }] })).toHaveLength(2);
    expect(padFromSpawn({ mode: "random_in_zone", zones: [{ x: 0, y: 0, w: 4, h: 1 }] })).toEqual([]);
    expect(padFromSpawn(undefined)).toEqual([]);
  });

  it("a scattered start that lands on one row (Right of way's pier) draws that row as the pad", () => {
    const scattered = { mode: "random_in_zone" as const, zones: [{ x: 0, y: 2, w: 8, h: 7 }] };
    const pier = { predicate: { type: "inZone" as const, zone: { x: 0, y: 0, w: 3, h: 1 } }, holdTicks: 5 };
    expect(padFor(scattered, pier)).toEqual([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }]);
    // a launch pad wins; a zone more than one row high, or no zone goal, draws nothing
    expect(padFor({ mode: "fixed", cells: [{ x: 1, y: 0 }, { x: 2, y: 0 }] }, pier)).toHaveLength(2);
    expect(padFor(scattered, { ...pier, predicate: { ...pier.predicate, zone: { x: 0, y: 0, w: 3, h: 2 } } })).toEqual([]);
    expect(padFor(scattered, undefined)).toEqual([]);
  });

  it("a scattered start with a berth each on one row (Merge) draws the rest of that row as the pier", () => {
    const scattered = { mode: "random_in_zone" as const, zones: [{ x: 0, y: 2, w: 8, h: 7 }] };
    const berths = { predicate: { type: "picture" as const, cells: [{ x: 1, y: 0, drone: 0 }, { x: 3, y: 0, drone: 1 }] }, holdTicks: 5 };
    expect(padFor(scattered, berths, 5)).toEqual([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 4, y: 0 }]);
    expect(padFor(scattered, berths)).toEqual([]); // no width, no pier
    const twoRows = { ...berths, predicate: { ...berths.predicate, cells: [...berths.predicate.cells, { x: 2, y: 1, drone: 2 }] } };
    expect(padFor(scattered, twoRows, 5)).toEqual([]);
    expect(padFor({ mode: "fixed", cells: [{ x: 1, y: 0 }, { x: 2, y: 0 }] }, berths, 5)).toHaveLength(2); // a launch pad wins
  });
});

describe("targets and neighbours", () => {
  it("a target is held by a live drone on it showing its colour", () => {
    const targets = [
      { x: 1, y: 1, color: [255, 0, 0] as [number, number, number] },
      { x: 2, y: 1, color: [0, 255, 0] as [number, number, number] },
      { x: 3, y: 1, color: [0, 0, 255] as [number, number, number] },
    ];
    const s = snap(3, [drone(1, 1, 1, [240, 20, 10]), drone(2, 2, 1, [255, 0, 0]), drone(3, 4, 4, [0, 0, 255])]);
    s.goal = { ...s.goal, targets };
    expect([...heldTargets(s)]).toEqual([0]);
  });

  it("a colourless target is held by its drone whatever the LED, but not by another drone", () => {
    const targets = [{ x: 1, y: 1, drone: 1 }, { x: 2, y: 1, drone: 3 }, { x: 4, y: 4 }];
    const s = snap(3, [drone(1, 1, 1, [0, 0, 0]), drone(2, 2, 1, [255, 0, 0]), drone(3, 4, 4, [9, 99, 199])]);
    s.goal = { ...s.goal, targets };
    expect([...heldTargets(s)]).toEqual([0, 2]);
  });

  it("lists the selected drone's comm neighbours", () => {
    expect(neighboursOf([1, 2, 2, 3, 4, 5, 2, 9], 2)).toEqual([1, 3, 9]);
    expect(neighboursOf([1, 2], 7)).toEqual([]);
  });
});

describe("palette adapter", () => {
  it("takes a theme's hex colours over the neon defaults and ignores the rest", () => {
    const p = paletteFromTheme({ field: "#101010", shadow: "nope", link: "#ABCDEF", fieldEdge: "#FF6AD5", glow: false });
    expect(p.field).toBe("#101010");
    expect(p.link).toBe("#abcdef");
    expect(paletteFromTheme({ commRange: "#123456" }).commRange).toBe("#123456");
    expect(p.fieldEdge).toBe("#ff6ad5");
    expect(p.shadow).toBe(NEON_NIGHT.shadow);
    expect(p.skyTop).toBe(NEON_NIGHT.skyTop);
    expect(p.glow).toBe(false);
    expect(paletteFromTheme(null)).toEqual(NEON_NIGHT);
  });

  it("flattens a translucent colour (grid lines over the field)", () => {
    const p = paletteFromTheme({ field: "#000000", gridLine: "#ffffff80" });
    expect(p.gridLine).toBe("#808080");
  });

  it("converts hex to 0..1 rgb", () => {
    expect(rgb01("#ff8000")).toEqual([1, 128 / 255, 0]);
  });
});
