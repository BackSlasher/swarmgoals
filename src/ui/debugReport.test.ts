import { describe, expect, it } from "vitest";
import { buildDebugReport, reportFileName } from "./debugReport";

describe("debug report", () => {
  const input = {
    app: "abc123",
    route: "#/crossing-paths",
    context: { kind: "level", id: "crossing-paths", title: "Crossing paths" },
    test: "Test 1",
    runState: "break",
    tick: 3,
    hash: "deadbeef",
    pause: { droneId: 10, line: 9 },
    selected: 10,
    inspect: { id: 10 },
    code: "function step() end",
    codeMatchesLoaded: true,
    breakpoints: [9, { line: 12, drone: 7 }],
    errors: [],
    lastSubmit: null,
    snapshot: { tick: 3 },
    viewport: { width: 1600, height: 900, dpr: 2 },
    userAgent: "test",
  };
  it("is JSON with a kind marker and all inputs", () => {
    const r = JSON.parse(buildDebugReport(input, "2026-12-15T00:00:00.000Z"));
    expect(r.kind).toBe("swarmgoals-debug-report");
    expect(r.code).toBe("function step() end");
    expect(r.pause).toEqual({ droneId: 10, line: 9 });
    expect(r.breakpoints).toEqual([9, { line: 12, drone: 7 }]); // a line for all drones, or { line, drone }
  });
  it("keeps NaN and the infinities (JSON alone would write null)", () => {
    const r = JSON.parse(buildDebugReport({ ...input, inspect: { id: 10, globals: { odd: [NaN, Infinity, -Infinity, 1, null] } } }, "2026-12-15T00:00:00.000Z"));
    expect(r.inspect.globals.odd).toEqual(["NaN", "Infinity", "-Infinity", 1, null]);
  });
  it("names the file after the context and tick", () => {
    expect(reportFileName(input)).toBe("swarmgoals-report-crossing-paths-t3.json");
  });
});
