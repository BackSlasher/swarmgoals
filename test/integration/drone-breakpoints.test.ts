// Per-drone breakpoints: `{ line, drone }` pauses only that drone, in the setup
// phase (top-level code) and in step(). Each drone's VM gets just its own lines,
// so a filtered breakpoint changes nothing for the others, and a debugged run
// ends where a straight one does.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { breakpointLinesFor, normalizeBreakpoints } from "../../src/engine/breakpoints";
import { applyTestCase } from "../../src/engine/testcase";
import { World } from "../../src/engine/world";
import { levelById } from "../../src/levels/index";
import { createJsRuntime } from "../../src/worker/jsRuntime";

const headCount = levelById("head-count")!;
const hc = applyTestCase(headCount.config, headCount.tests[0]!);
const solution = readFileSync(new URL("../../src/levels/solutions/head_count.js", import.meta.url), "utf8");
const lineOf = (text: string) => solution.split("\n").findIndex((l) => l.includes(text)) + 1;
const ME = lineOf("const me = plan()[rank];"); // top level: runs in setup
const STEP_FIRST = lineOf("const { x, y } = pos();"); // first line of step()

const world = () => new World({ level: hc.level, seed: hc.seed, runtime: createJsRuntime(), source: solution, chunkName: "drone", deferSetup: true });

/** Run `ticks` ticks, continuing past every pause; the (tick, drone, line) of each pause. */
function pauses(w: World, ticks: number): string[] {
  const seen: string[] = [];
  for (let t = 0; t < ticks; ) {
    const r = seen.length === 0 || !w.midTick ? w.advance() : w.resume("none");
    if (r.kind === "paused") seen.push(`${r.pause.tick}:${r.pause.droneId}@${r.pause.line}`);
    else {
      t++;
      if (r.outcome) break;
    }
  }
  return seen;
}

describe("drone-filtered breakpoints", () => {
  it("normalise: plain lines are all-drones, one breakpoint per line, the last wins", () => {
    expect(normalizeBreakpoints([9, { line: 3, drone: 2 }, 3, { line: 9, drone: 0 }, 0, -1, { line: 4 }, { line: 5, drone: null }])).toEqual([3, 4, 5, { line: 9, drone: 0 }]);
    expect(normalizeBreakpoints("nope")).toEqual([]);
    expect(breakpointLinesFor([2, { line: 5, drone: 1 }, { line: 7, drone: 3 }], 1)).toEqual([2, 5]);
    expect(breakpointLinesFor([2, { line: 5, drone: 1 }, { line: 7, drone: 3 }], 3)).toEqual([2, 7]);
  });

  it("pause only the chosen drone in setup", () => {
    expect(hc.level.droneCount).toBeGreaterThan(2);
    const w = world();
    w.setBreakpoints([{ line: ME, drone: 2 }]);
    expect(w.breakpoints).toEqual([{ line: ME, drone: 2 }]);
    expect(pauses(w, 1)).toEqual([`0:2@${ME}`]);
    w.dispose();

    const all = world();
    all.setBreakpoints([ME]);
    expect(pauses(all, 1)).toEqual(Array.from({ length: hc.level.droneCount }, (_, i) => `0:${i}@${ME}`));
    all.dispose();
  });

  it("pause only the chosen drone in step(), every tick, and end where a straight run does", () => {
    const w = world();
    w.setBreakpoints([{ line: STEP_FIRST, drone: 1 }]);
    const seen = pauses(w, 3);
    expect(seen).toEqual([`1:1@${STEP_FIRST}`, `2:1@${STEP_FIRST}`, `3:1@${STEP_FIRST}`]);

    const straight = world();
    pauses(straight, 3);
    expect(w.hashState()).toBe(straight.hashState());
    expect(w.tick).toBe(straight.tick);
    w.dispose();
    straight.dispose();
  });

  it("a drone id that doesn't exist never pauses; mixing filtered and all-drones breakpoints works", () => {
    const w = world();
    w.setBreakpoints([{ line: STEP_FIRST, drone: 99 }]);
    expect(pauses(w, 2)).toEqual([]);
    w.setBreakpoints([{ line: ME, drone: 0 }, { line: STEP_FIRST, drone: 2 }]);
    expect(pauses(w, 1)).toEqual([`3:2@${STEP_FIRST}`]);
    w.dispose();
  });
});
