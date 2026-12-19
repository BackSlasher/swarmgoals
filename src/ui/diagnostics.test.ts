import { describe, expect, it } from "vitest";
import type { DroneEvent, DroneSnapshot } from "../engine/types";
import { describeLoadError, describeOverride, groupErrors, isSilentStay, splitColumn, stripLocation } from "./diagnostics";

function drone(id: number, lastError: DroneEvent | null): DroneSnapshot {
  return { id, x: 0, y: 0, mdx: 0, mdy: 0, idx: 0, idy: 0, led: [0, 0, 0], status: "", alive: true, lastError };
}

describe("groupErrors", () => {
  it("groups the same error on the same line across drones", () => {
    const err = (tick: number, line: number, msg: string): DroneEvent => ({ tick, kind: "error", line, message: `drone:${line}: ${msg}` });
    const groups = groupErrors([
      drone(3, err(5, 12, "cannot read `x` of undefined (`o` is undefined)")),
      drone(1, err(7, 12, "cannot read `x` of undefined (`o` is undefined)")),
      drone(2, err(7, 4, "boom")),
      drone(4, null),
      drone(5, { tick: 2, kind: "suspended", line: 9, message: "thinking" }),
      drone(6, { tick: 2, kind: "budget", line: 20, message: "instruction budget exceeded; step() aborted" }),
    ]);
    expect(groups).toEqual([
      { line: 4, message: "boom", kind: "error", droneIds: [2], lastTick: 7 },
      { line: 12, message: "cannot read `x` of undefined (`o` is undefined)", kind: "error", droneIds: [1, 3], lastTick: 7 },
      { line: 20, message: "instruction budget exceeded; step() aborted", kind: "budget", droneIds: [6], lastTick: 2 },
    ]);
  });

  it("strips chunk:line prefixes only", () => {
    expect(stripLocation("drone:3: oops: x")).toBe("oops: x");
    expect(stripLocation("not enough memory")).toBe("not enough memory");
    expect(stripLocation("[string \"x\"]:3: y")).toBe("[string \"x\"]:3: y");
  });

  it("takes the column off JS load errors", () => {
    expect(splitColumn("`var` is not supported: use `let` (column 3)")).toEqual({ message: "`var` is not supported: use `let`", column: 3 });
    expect(splitColumn("boom")).toEqual({ message: "boom" });
    const groups = groupErrors([0, 1].map((id) => drone(id, { tick: 0, kind: "load", line: 2, message: "drone:2: `var` is not supported: use `let` (column 3)" })));
    expect(groups).toEqual([{ line: 2, column: 3, message: "`var` is not supported: use `let`", kind: "load", droneIds: [0, 1], lastTick: 0 }]);
    expect(describeLoadError("drone:2: `var` is not supported (column 3)")).toBe("line 2, column 3: `var` is not supported");
    expect(describeLoadError("drone:4: `mee` is not defined")).toBe("line 4: `mee` is not defined");
    expect(describeLoadError("drone: define `function step() { ... }`")).toBe("drone: define `function step() { ... }`");
  });
});

describe("overrides by lift() and drop()", () => {
  it("names the action that replaced the move, and is never a silent stay", () => {
    const o = { tick: 2, dx: 1, dy: 0, line: 4, byDx: 0, byDy: 0, byStop: false, byLine: 5, byAct: "lift" as const };
    expect(describeOverride(o)).toBe("move(1, 0) was replaced by lift() on line 5 in the same tick, so the drone did lift() instead. Only the last move() in a tick counts.");
    expect(isSilentStay(o)).toBe(false);
  });
});
