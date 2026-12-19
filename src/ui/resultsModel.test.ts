import { describe, expect, it } from "vitest";
import type { GoalState, RunOutcome } from "../engine/types";
import type { TestResult } from "../verify/verify";
import { chipLabel, goalPill, ordersProgress, goalProgress, liveReason, resultsBadge, shortReason, testStatus } from "./resultsModel";

const goal = (g: Partial<GoalState>): GoalState =>
  ({ defined: true, met: false, heldFor: 0, holdTicks: 10, checkpoint: 0, checkpoints: 1, checkpointTicks: [], keyframe: 0, label: null, targets: null, frame: null, ...g }) as GoalState;
const cells = (n: number) => Array.from({ length: n }, (_, i) => ({ x: i, y: 0, r: 0, g: 0, b: 0 }));

describe("goal progress", () => {
  it("words pictures, plain goals and sequences", () => {
    expect(goalProgress(goal({ targets: cells(12) as never, filled: 2 }))).toBe("pixels 2/12 · hold 0/10");
    expect(goalProgress(goal({}))).toBe("checkpoint 0/1 · hold 0/10");
    expect(goalProgress(goal({ checkpoints: 3, checkpoint: 1, label: "beat", heldFor: 4 }))).toBe("beat: checkpoint 1/3 · hold 4/10");
    expect(goalProgress(goal({ checkpoint: 1 }))).toBe("");
    expect(goalProgress(null)).toBe("");
  });

  it("the status pill: pixels, checkpoints, or goal reached", () => {
    expect(goalPill(goal({ targets: cells(12) as never, filled: 5 }))).toEqual({ text: "pixels 5/12", done: false });
    expect(goalPill(goal({ checkpoints: 3, checkpoint: 2 }))).toEqual({ text: "checkpoint 2/3", done: false });
    expect(goalPill(goal({ checkpoint: 1 }))).toEqual({ text: "goal reached", done: true });
    expect(goalPill(goal({ defined: false }))).toBeNull();
  });
});

describe("test results", () => {
  const res = (passed: boolean, reason = passed ? "goal at tick 28" : "crash at tick 9: drones 1 and 2 swapped"): TestResult => ({ name: "Test", passed, reason }) as TestResult;
  const crash: RunOutcome = { kind: "crash", tick: 8, crashes: [] };

  it("short reasons", () => {
    expect(shortReason("crash at tick 9: drones 1 and 2 swapped")).toBe("crash at tick 9");
    expect(shortReason("goal at tick 28")).toBe("goal at tick 28");
    expect(liveReason(crash)).toEqual({ text: "crash at tick 8", passed: false });
    expect(liveReason({ kind: "goal", tick: 3 })).toEqual({ text: "goal at tick 3", passed: true });
    expect(liveReason(null)).toBeNull();
  });

  it("a test's status: the last check first, else the live run for the active test", () => {
    expect(testStatus(0, 0, [], crash)).toBe("failed");
    expect(testStatus(1, 0, [], crash)).toBeNull();
    expect(testStatus(0, 0, [res(true)], crash)).toBe("passed");
    expect(testStatus(1, 0, [res(true), res(false)], null)).toBe("failed");
  });

  it("chip labels: the active chip is named, the others are numbers", () => {
    const t = { name: "Test 1", label: "gappy", seed: 1 };
    expect(chipLabel(t, 0, true, 5)).toBe("1 gappy");
    expect(chipLabel(t, 0, false, 5)).toBe("1");
    expect(chipLabel({ name: "Test 1", seed: 1 }, 0, true, 1)).toBe("Test 1");
    expect(chipLabel({ name: "Test 2", seed: 1 }, 1, true, 3)).toBe("2");
  });

  it("the Results badge: crash, then the verdict, then problems", () => {
    const none = { crashed: false, loadError: false, verdict: null, problems: 0 };
    expect(resultsBadge(none)).toBeNull();
    expect(resultsBadge({ ...none, crashed: true, problems: 2 })?.text).toBe("✕");
    expect(resultsBadge({ ...none, verdict: { kind: "done", passed: 5, total: 5 } })).toMatchObject({ text: "✓ 5/5", tone: "ok" });
    expect(resultsBadge({ ...none, verdict: { kind: "done", passed: 3, total: 5 } })).toMatchObject({ text: "✕ 3/5", tone: "bad" });
    expect(resultsBadge({ ...none, problems: 2 })).toMatchObject({ text: "▲ 2", tone: "warn" });
  });
});

describe("orders progress", () => {
  const orders = goal({ checkpoint: 0, checkpoints: 1, holdTicks: 1, orders: [
    { shelf: "A", picked: true, done: true, doneTick: 40 },
    { shelf: "B", picked: true, done: false },
    { shelf: "C", picked: false, done: false },
  ] });
  it("counts done orders and the ones on the way home", () => {
    expect(ordersProgress(orders)).toBe("orders 1/3 done (1 picked, on the way home)");
    expect(goalProgress(orders)).toBe("orders 1/3 done (1 picked, on the way home)");
    expect(goalPill(orders)).toEqual({ text: "orders 1/3", done: false });
    expect(ordersProgress(goal({}))).toBeNull();
  });
});
