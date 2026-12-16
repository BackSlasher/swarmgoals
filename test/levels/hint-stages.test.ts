// The "How to proceed" hints tell a story: follow them one at a time and the
// code fails the way the next hint says, then passes. Each case applies the
// hints' code to the real starter, so a hint can't drift from the level.

import { describe, expect, it } from "vitest";
import { levelById } from "../../src/levels/index";
import { verifySolution, type VerifyReport } from "../../src/verify/verify";
import { createJsRuntime } from "../../src/worker/jsRuntime";

function patch(src: string, from: string, to: string): string {
  expect(src, `starter no longer contains:\n${from}`).toContain(from);
  return src.replace(from, to);
}

function run(id: string, edit: (starter: string) => string): VerifyReport {
  const l = levelById(id)!;
  return verifySolution({ level: l.config, source: edit(l.starterCode), tests: l.tests, runtime: createJsRuntime() });
}

const firstFailure = (r: VerifyReport) => r.tests.find((t) => !t.passed)?.outcome?.kind;

describe("hint stages", () => {
  it("1-1 First light: the two else-if branches from hint 3 solve it", () => {
    const r = run("first-light", (s) =>
      patch(s, "    move(0, 1); // fly one cell forward\n  }", "    move(0, 1); // fly one cell forward\n  } else if (x < me.x) { move(1, 0); } else if (x > me.x) { move(-1, 0); }"),
    );
    expect(r.passed).toBe(true);
  });

  const WAIT = "  t += 1;\n  if (t <= id() * GAP) return;\n";
  it("1-2 Crossing paths: taking turns still crashes on the pixel row; the lane at y = 1 solves it", () => {
    const turns = (s: string) => patch(s, "  t += 1;\n  // TODO: wait for your turn. Drone 0 goes first, then drone 1, ...\n", WAIT);
    expect(firstFailure(run("crossing-paths", turns))).toBe("crash");
    const lane = run("crossing-paths", (s) =>
      patch(
        patch(turns(s), "  if (y < me.y) {\n    move(0, 1);\n  } else if", "  if (y === 0) {\n    move(0, 1);\n  } else if"),
        "    move(-1, 0);\n  }\n}",
        "    move(-1, 0);\n  } else if (y < me.y) {\n    move(0, 1);\n  }\n}",
      ),
    );
    expect(lane.passed).toBe(true);
  });

  it("1-3 Out of the van: plan()[x0 - 3], read once on the pad, solves it", () => {
    expect(run("out-of-the-van", (s) => s).passed).toBe(false);
    const r = run("out-of-the-van", (s) =>
      patch(s, "const me = plan()[id()]; // TODO: id() is a name, not a place on the pad", "const x0 = pos().x;\nconst me = plan()[x0 - 3];"),
    );
    expect(r.passed).toBe(true);
  });

  it("1-4 Head count: counting neighbours with dx < 0 solves it", () => {
    expect(run("head-count", (s) => s).passed).toBe(false);
    const r = run("head-count", (s) =>
      patch(s, "  // TODO: every drone to my left pushes me one place further down the line\n", "  if (n.dx < 0) rank += 1;\n"),
    );
    expect(r.passed).toBe(true);
  });

  const COUNT = `  if (rank === null) {
    let left = null;
    for (const n of neighbors()) {
      if (n.dx < 0 && (left === null || n.dx > left.dx)) left = n;
    }
    if (left === null) {
      rank = 0;
    } else if ("n" in left.data) {
      rank = left.data.n + 1;
    }
  }
  if (rank !== null) broadcast("n", rank);
`;
  const STARTER_RANK = `  if (rank === null) {
    rank = 0;
    for (const n of neighbors()) {
      if (n.dx < 0) rank += 1;
    }
  }
  // TODO: pass the count along the line, e.g. broadcast("n", rank)
`;
  it("1-5 Count off: counting off without waiting fails; waiting until tick plan().length solves it", () => {
    expect(run("count-off", (s) => s).passed).toBe(false);
    // hint 2 alone: drones without a number yet fly off with rank === null, or leave too early
    expect(run("count-off", (s) => patch(s, STARTER_RANK, COUNT)).passed).toBe(false);
    // leaving as soon as you have a number (not together) crashes: hint 1's reason for waiting
    expect(firstFailure(run("count-off", (s) => patch(s, STARTER_RANK, COUNT + "  if (rank === null) return;\n")))).toBe("crash");
    const r = run("count-off", (s) => patch(s, STARTER_RANK, COUNT + "  if (t <= plan().length) return;\n"));
    expect(r.passed).toBe(true);
  });

  it("1-6 On the beat: a shared clock, 20 ticks per frame, solves it", () => {
    expect(run("on-the-beat", (s) => s).passed).toBe(false);
    const r = run("on-the-beat", (s) =>
      patch(
        patch(s, "let frame = 0;\n", "let frame = 0;\nlet t = 0;\n"),
        "function step() {\n",
        "function step() {\n  t += 1;\n  if (t > 20 && frame < plan().frames.length - 1) { frame += 1; t = 0; }\n",
      ),
    );
    expect(r.passed).toBe(true);
  });
});
