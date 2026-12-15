import { describe, expect, it } from "vitest";
import type { DroneEvent, DroneSnapshot } from "../engine/types";
import { groupErrors, stripLocation } from "./diagnostics";

function drone(id: number, lastError: DroneEvent | null): DroneSnapshot {
  return { id, x: 0, y: 0, mdx: 0, mdy: 0, idx: 0, idy: 0, led: [0, 0, 0], status: "", alive: true, lastError };
}

describe("groupErrors", () => {
  it("groups the same error on the same line across drones", () => {
    const err = (tick: number, line: number, msg: string): DroneEvent => ({ tick, kind: "error", line, message: `drone:${line}: ${msg}` });
    const groups = groupErrors([
      drone(3, err(5, 12, "attempt to index a nil value (local 'o')")),
      drone(1, err(7, 12, "attempt to index a nil value (local 'o')")),
      drone(2, err(7, 4, "boom")),
      drone(4, null),
      drone(5, { tick: 2, kind: "suspended", line: 9, message: "thinking" }),
      drone(6, { tick: 2, kind: "budget", line: 20, message: "instruction budget exceeded; step() aborted" }),
    ]);
    expect(groups).toEqual([
      { line: 4, message: "boom", kind: "error", droneIds: [2], lastTick: 7 },
      { line: 12, message: "attempt to index a nil value (local 'o')", kind: "error", droneIds: [1, 3], lastTick: 7 },
      { line: 20, message: "instruction budget exceeded; step() aborted", kind: "budget", droneIds: [6], lastTick: 2 },
    ]);
  });

  it("strips chunk:line prefixes only", () => {
    expect(stripLocation("drone:3: oops: x")).toBe("oops: x");
    expect(stripLocation("not enough memory")).toBe("not enough memory");
    expect(stripLocation("[string \"x\"]:3: y")).toBe("[string \"x\"]:3: y");
  });
});
