import { describe, expect, it } from "vitest";
import { evalPredicate, GoalError, GoalTracker, type GoalView, validateGoal, describeCheckpoints } from "./goals";
import type { GoalConfig, GoalPredicate, RGB } from "./types";
import { normalizeLevel, LevelError } from "./level";
import { gatherLevel } from "./levels";

interface FakeDrone {
  x: number;
  y: number;
  led: RGB;
  alive?: boolean;
}

function view(drones: FakeDrone[], width = 10, height = 10): GoalView {
  return {
    n: drones.length,
    width,
    height,
    xs: Int32Array.from(drones.map((d) => d.x)),
    ys: Int32Array.from(drones.map((d) => d.y)),
    alive: (i) => drones[i]!.alive !== false,
    led: (i) => drones[i]!.led,
    commConnected: () => true,
    orders: () => [],
  };
}

const RED: RGB = [255, 0, 0];
const BLUE: RGB = [0, 0, 255];
const OFF: RGB = [0, 0, 0];

const twoPixels: GoalPredicate = {
  type: "picture",
  cells: [
    { x: 1, y: 1, color: RED },
    { x: 2, y: 1, color: BLUE },
  ],
};

describe("picture predicate", () => {
  it("is met when every target holds a drone of the right colour, whichever drone it is", () => {
    expect(evalPredicate(twoPixels, view([{ x: 1, y: 1, led: RED }, { x: 2, y: 1, led: BLUE }]))).toBe(true);
    expect(evalPredicate(twoPixels, view([{ x: 2, y: 1, led: BLUE }, { x: 1, y: 1, led: RED }]))).toBe(true);
  });

  it("fails on an empty target or a wrong colour", () => {
    expect(evalPredicate(twoPixels, view([{ x: 1, y: 1, led: RED }, { x: 3, y: 1, led: OFF }]))).toBe(false);
    expect(evalPredicate(twoPixels, view([{ x: 1, y: 1, led: BLUE }, { x: 2, y: 1, led: BLUE }]))).toBe(false);
  });

  it("accepts colours within the per-channel tolerance (default 40)", () => {
    expect(evalPredicate(twoPixels, view([{ x: 1, y: 1, led: [215, 40, 0] }, { x: 2, y: 1, led: [0, 0, 255] }]))).toBe(true);
    expect(evalPredicate(twoPixels, view([{ x: 1, y: 1, led: [214, 0, 0] }, { x: 2, y: 1, led: [0, 0, 255] }]))).toBe(false);
    const strict: GoalPredicate = { ...twoPixels, tolerance: 0 } as GoalPredicate;
    expect(evalPredicate(strict, view([{ x: 1, y: 1, led: [254, 0, 0] }, { x: 2, y: 1, led: BLUE }]))).toBe(false);
  });

  it("requires extra drones to be dark (near black), unless outside the frame", () => {
    const base: FakeDrone[] = [{ x: 1, y: 1, led: RED }, { x: 2, y: 1, led: BLUE }];
    expect(evalPredicate(twoPixels, view([...base, { x: 5, y: 5, led: OFF }]))).toBe(true);
    expect(evalPredicate(twoPixels, view([...base, { x: 5, y: 5, led: [16, 16, 16] }]))).toBe(true);
    expect(evalPredicate(twoPixels, view([...base, { x: 5, y: 5, led: [17, 0, 0] }]))).toBe(false);
    const framed = { ...twoPixels, frame: { x: 0, y: 0, w: 4, h: 4 } } as GoalPredicate;
    expect(evalPredicate(framed, view([...base, { x: 5, y: 5, led: RED }]))).toBe(true); // outside the frame
    expect(evalPredicate(framed, view([...base, { x: 3, y: 3, led: RED }]))).toBe(false); // inside it
  });

  it("ignores fried drones: they neither fill targets nor need to be dark", () => {
    expect(evalPredicate(twoPixels, view([{ x: 1, y: 1, led: RED, alive: false }, { x: 2, y: 1, led: BLUE }]))).toBe(false);
    expect(evalPredicate(twoPixels, view([{ x: 1, y: 1, led: RED }, { x: 2, y: 1, led: BLUE }, { x: 5, y: 5, led: RED, alive: false }]))).toBe(true);
  });
});

describe("GoalTracker", () => {
  const atA: GoalPredicate = { type: "inZone", zone: { x: 0, y: 0, w: 1, h: 1 } };
  const atB: GoalPredicate = { type: "inZone", zone: { x: 1, y: 0, w: 1, h: 1 } };

  it("a plain goal is one checkpoint that must hold for holdTicks", () => {
    const t = new GoalTracker({ predicate: atA, holdTicks: 3 });
    const v = view([{ x: 0, y: 0, led: OFF }]);
    expect(t.update(v, 1)).toBe(false);
    expect(t.update(v, 2)).toBe(false);
    expect(t.state()).toMatchObject({ met: true, heldFor: 2, checkpoint: 0, checkpoints: 1 });
    expect(t.update(v, 3)).toBe(true);
    expect(t.state()).toMatchObject({ checkpoint: 1, checkpoints: 1, checkpointTicks: [3] });
    expect(t.done).toBe(true);
  });

  it("a sequence completes keyframes in order, each held, and records checkpoint ticks", () => {
    const goal: GoalConfig = {
      holdTicks: 2,
      predicate: { type: "sequence", keyframes: [{ label: "A", predicate: atA }, { label: "B", predicate: atB, holdTicks: 1 }] },
    };
    const t = new GoalTracker(goal);
    const a = view([{ x: 0, y: 0, led: OFF }]);
    const b = view([{ x: 1, y: 0, led: OFF }]);
    // B early does not count: keyframes are ordered.
    expect(t.update(b, 1)).toBe(false);
    expect(t.state()).toMatchObject({ keyframe: 0, label: "A", met: false, checkpoint: 0, checkpoints: 2 });
    t.update(a, 2);
    t.update(b, 3); // breaks the hold
    expect(t.state().heldFor).toBe(0);
    t.update(a, 4);
    t.update(a, 5); // A held for 2 -> checkpoint 1
    expect(t.state()).toMatchObject({ keyframe: 1, label: "B", checkpoint: 1, checkpointTicks: [5], holdTicks: 1 });
    expect(describeCheckpoints(t.state())).toBe("checkpoint 1/2 at tick 5");
    expect(t.update(b, 6)).toBe(true);
    expect(t.state()).toMatchObject({ checkpoint: 2, checkpointTicks: [5, 6] });
  });

  it("exposes the current keyframe's picture cells as targets", () => {
    const t = new GoalTracker({ holdTicks: 1, predicate: { type: "sequence", keyframes: [{ predicate: twoPixels }, { predicate: atA }] } });
    expect(t.state().targets).toHaveLength(2);
  });
});

describe("goal validation", () => {
  it("rejects malformed pictures and sequences", () => {
    const bad: [GoalPredicate, RegExp][] = [
      [{ type: "picture", cells: [] }, /at least one cell/],
      [{ type: "picture", cells: [{ x: 10, y: 0, color: RED }] }, /off the map/],
      [{ type: "picture", cells: [{ x: 1, y: 1, color: RED }, { x: 1, y: 1, color: BLUE }] }, /twice/],
      [{ type: "picture", cells: [{ x: 1, y: 1, color: [256, 0, 0] }] }, /colour/],
      [{ type: "sequence", keyframes: [] }, /at least one keyframe/],
      [{ type: "sequence", keyframes: [{ predicate: { type: "sequence", keyframes: [{ predicate: atAny() }] } }] }, /nested/],
      [{ type: "nope" } as unknown as GoalPredicate, /unknown goal predicate/],
    ];
    for (const [p, re] of bad) expect(() => validateGoal({ predicate: p, holdTicks: 1 }, 10, 10)).toThrow(re);
    expect(() => validateGoal({ predicate: twoPixels, holdTicks: 0 }, 10, 10)).toThrow(GoalError);
  });

  it("normalizeLevel reports goal problems as LevelError", () => {
    expect(() => normalizeLevel({ ...gatherLevel(4), goal: { predicate: { type: "picture", cells: [] }, holdTicks: 1 } })).toThrow(LevelError);
  });
});

function atAny(): GoalPredicate {
  return { type: "connected" };
}

describe("assigned picture cells (binding assignment)", () => {
  const assigned: GoalPredicate = {
    type: "picture",
    cells: [
      { x: 1, y: 1, color: RED, drone: 0 },
      { x: 2, y: 1, color: BLUE, drone: 1 },
    ],
  };
  const right = [{ x: 1, y: 1, led: RED }, { x: 2, y: 1, led: BLUE }];
  const swapped = [{ x: 2, y: 1, led: BLUE }, { x: 1, y: 1, led: RED }]; // drone 0 on drone 1's cell

  it("counts a cell only when its own drone fills it", () => {
    expect(evalPredicate(assigned, view(right))).toBe(true);
    expect(evalPredicate(assigned, view(swapped))).toBe(false);
    expect(evalPredicate(twoPixels, view(swapped))).toBe(true); // free assignment still accepts it
  });

  it("mixes assigned and free cells", () => {
    const mixed: GoalPredicate = { type: "picture", cells: [{ x: 1, y: 1, color: RED, drone: 1 }, { x: 2, y: 1, color: BLUE }] };
    expect(evalPredicate(mixed, view([{ x: 2, y: 1, led: BLUE }, { x: 1, y: 1, led: RED }]))).toBe(true);
    expect(evalPredicate(mixed, view(right))).toBe(false);
  });

  it("reports progress: cells filled correctly and wrong drones", () => {
    const t = new GoalTracker({ predicate: assigned, holdTicks: 1 });
    t.update(view(swapped), 1);
    expect(t.state()).toMatchObject({ met: false, filled: 0, wrongDrone: [{ x: 1, y: 1, want: 0, have: 1 }, { x: 2, y: 1, want: 1, have: 0 }] });
    const t2 = new GoalTracker({ predicate: assigned, holdTicks: 5 });
    t2.update(view([{ x: 1, y: 1, led: RED }, { x: 4, y: 4, led: OFF }]), 1);
    expect(t2.state()).toMatchObject({ filled: 1, wrongDrone: [] });
  });

  it("validates drone ids", () => {
    const bad = (cells: unknown) => validateGoal({ predicate: { type: "picture", cells } as GoalPredicate, holdTicks: 1 }, 10, 10);
    expect(() => bad([{ x: 1, y: 1, color: RED, drone: -1 }])).toThrow(/drone id/);
    expect(() => bad([{ x: 1, y: 1, color: RED, drone: 0 }])).not.toThrow(); // ids count from 0
    expect(() => bad([{ x: 1, y: 1, color: RED, drone: 1.5 }])).toThrow(/drone id/);
    expect(() => bad([{ x: 1, y: 1, color: RED, drone: 1 }, { x: 2, y: 1, color: RED, drone: 1 }])).toThrow(/drone 1 is assigned to two/);
    const lvl = { ...gatherLevel(2), goal: { predicate: { type: "picture", cells: [{ x: 1, y: 1, color: RED, drone: 2 }] } as GoalPredicate, holdTicks: 1 } };
    expect(() => normalizeLevel(lvl)).toThrow(/assigned to drone 2, but there are only 2 drones \(ids 0-1\)/);
  });
});

describe("colourless picture cells (no color)", () => {
  const colourless: GoalPredicate = {
    type: "picture",
    cells: [
      { x: 1, y: 1, drone: 0 },
      { x: 2, y: 1, drone: 1 },
    ],
  };

  it("are met by the right drone with any LED, dark included", () => {
    expect(evalPredicate(colourless, view([{ x: 1, y: 1, led: OFF }, { x: 2, y: 1, led: OFF }]))).toBe(true);
    expect(evalPredicate(colourless, view([{ x: 1, y: 1, led: RED }, { x: 2, y: 1, led: [12, 200, 77] }]))).toBe(true);
    const free: GoalPredicate = { type: "picture", cells: [{ x: 1, y: 1 }] };
    expect(evalPredicate(free, view([{ x: 1, y: 1, led: BLUE }]))).toBe(true);
    expect(evalPredicate(free, view([{ x: 1, y: 2, led: BLUE }]))).toBe(false); // empty cell
  });

  it("still require every other drone to be dark", () => {
    const base: FakeDrone[] = [{ x: 1, y: 1, led: RED }, { x: 2, y: 1, led: BLUE }];
    expect(evalPredicate(colourless, view([...base, { x: 5, y: 5, led: OFF }]))).toBe(true);
    expect(evalPredicate(colourless, view([...base, { x: 5, y: 5, led: RED }]))).toBe(false);
  });

  it("an assigned colourless cell held by the wrong drone is not met", () => {
    const swapped: FakeDrone[] = [{ x: 2, y: 1, led: OFF }, { x: 1, y: 1, led: OFF }];
    expect(evalPredicate(colourless, view(swapped))).toBe(false);
    const t = new GoalTracker({ predicate: colourless, holdTicks: 1 });
    t.update(view(swapped), 1);
    expect(t.state()).toMatchObject({ met: false, filled: 0, wrongDrone: [{ x: 1, y: 1, want: 0, have: 1 }, { x: 2, y: 1, want: 1, have: 0 }] });
  });

  it("mix with coloured cells, which still check the LED", () => {
    const mixed: GoalPredicate = { type: "picture", cells: [{ x: 1, y: 1 }, { x: 2, y: 1, color: BLUE }] };
    expect(evalPredicate(mixed, view([{ x: 1, y: 1, led: RED }, { x: 2, y: 1, led: BLUE }]))).toBe(true);
    expect(evalPredicate(mixed, view([{ x: 1, y: 1, led: RED }, { x: 2, y: 1, led: RED }]))).toBe(false);
  });

  it("validation accepts a missing colour but still rejects a bad one", () => {
    const check = (cells: unknown) => validateGoal({ predicate: { type: "picture", cells } as GoalPredicate, holdTicks: 1 }, 10, 10);
    expect(() => check([{ x: 1, y: 1 }, { x: 2, y: 1, drone: 1 }])).not.toThrow();
    expect(() => check([{ x: 1, y: 1, color: [256, 0, 0] }])).toThrow(/colour/);
    expect(() => check([{ x: 1, y: 1, color: [255, 0] }])).toThrow(/colour/);
    expect(() => check([{ x: 1, y: 1, color: "red" }])).toThrow(/colour/);
    expect(() => check([{ x: 1, y: 1, color: null }])).toThrow(/colour/);
  });
});
