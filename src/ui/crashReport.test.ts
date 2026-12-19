import { describe, expect, it } from "vitest";
import type { DroneSnapshot, RunOutcome } from "../engine/types";
import { crashDoing, crashDrones, crashSentence, crashSummary } from "./crashReport";

describe("crash summary", () => {
  it("words each crash reason", () => {
    const o = (reason: string, drones: number[], cells: { x: number; y: number }[], more: unknown[] = []): RunOutcome =>
      ({ kind: "crash", tick: 42, crashes: [{ tick: 42, reason, drones, cells }, ...more] }) as RunOutcome;
    expect(crashSummary(o("contest", [3, 7], [{ x: 5, y: 4 }]))).toBe("Crash at tick 42: drones 3 and 7 both moved into (5, 4)");
    expect(crashSummary(o("contest", [1, 2, 3], [{ x: 0, y: 0 }]))).toBe("Crash at tick 42: drones 1, 2 and 3 all moved into (0, 0)");
    expect(crashSummary(o("swap", [1, 2], [{ x: 0, y: 0 }, { x: 1, y: 0 }]))).toBe("Crash at tick 42: drones 1 and 2 swapped cells (0, 0) and (1, 0)");
    expect(crashSummary(o("blocked", [4, 5], [{ x: 2, y: 2 }]))).toBe("Crash at tick 42: drone 4 moved into (2, 2), but drone 5 stayed there");
    expect(crashSummary(o("edge", [9], [{ x: -1, y: 3 }]))).toBe("Crash at tick 42: drone 9 flew off the map at (-1, 3)");
    const two = o("obstacle", [2], [{ x: 1, y: 1 }], [{ tick: 42, reason: "edge", drones: [8], cells: [{ x: 0, y: -1 }] }]);
    expect(crashSummary(two)).toBe("Crash at tick 42: drone 2 hit an obstacle at (1, 1) (and 1 more crash)");
    expect(crashDrones(two)).toEqual([2, 8]);
    const chain = o("blocked", [7], [{ x: 14, y: 0 }], [{ tick: 42, reason: "edge", drones: [8], cells: [{ x: 16, y: 0 }] }]);
    expect(crashSummary(chain)).toBe("Crash at tick 42: drone 8 flew off the map at (16, 0) (and 1 more crash)");
    expect(crashSummary({ kind: "goal", tick: 3 } as RunOutcome)).toBeNull();
    const err = o("error", [3], [{ x: 4, y: 0 }]);
    Object.assign((err as { crashes: object[] }).crashes[0]!, { message: "drone:12: cannot read `x` of undefined (`me` is undefined)", line: 12 });
    expect(crashSummary(err)).toBe("Crash at tick 42: drone 3's code failed at line 12: cannot read `x` of undefined (`me` is undefined)");
    const d = {} as DroneSnapshot;
    expect(crashDoing(d, err.kind === "crash" ? err.crashes[0]! : (null as never))).toBe("stopped: its step() raised an error");
    // the player's own assert(): marked as such
    const asserted = o("error", [3], [{ x: 4, y: 0 }]);
    Object.assign((asserted as { crashes: object[] }).crashes[0]!, { message: "drone:6: assert failed: lost my berth", line: 6 });
    expect(crashSummary(asserted)).toBe("Crash at tick 42: drone 3's code failed at line 6: assert failed: lost my berth");
    expect(crashDoing(d, asserted.kind === "crash" ? asserted.crashes[0]! : (null as never))).toBe("stopped: its own assert() failed");
    const oom = o("memory", [5], [{ x: 1, y: 0 }]);
    Object.assign((oom as { crashes: object[] }).crashes[0]!, { message: "not enough memory", line: 4 });
    expect(crashSummary(oom)).toBe("Crash at tick 42: drone 5 ran out of memory at line 4");
  });
});

describe("crash sentence: shelves", () => {
  it("a laden drone driving into a resting shelf says so", () => {
    expect(crashSentence({ tick: 5, drones: [2], cells: [{ x: 3, y: 4 }], reason: "obstacle", hit: "shelf" })).toBe("drone 2 drove the shelf it carries into a resting shelf at (3, 4)");
  });
});
