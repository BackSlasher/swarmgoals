// The "How to proceed" hints tell a story: follow them one at a time and the
// code fails the way the next hint says, then passes. Each case applies the
// hints' code to the real starter, so a hint can't drift from the level.

import { beforeAll, describe, expect, it } from "vitest";
import { levelById } from "../../src/levels/index";
import { verifySolution, type VerifyReport } from "../../src/verify/verify";
import { loadLuaRuntime } from "../../src/vm/index";
import type { LuaRuntime } from "../../src/vm/types";

let runtime: LuaRuntime;
beforeAll(async () => {
  runtime = await loadLuaRuntime();
});

function patch(src: string, from: string, to: string): string {
  expect(src, `starter no longer contains:\n${from}`).toContain(from);
  return src.replace(from, to);
}

function run(id: string, edit: (starter: string) => string): VerifyReport {
  const l = levelById(id)!;
  return verifySolution({ level: l.config, source: edit(l.starterCode), tests: l.tests, runtime });
}

const firstFailure = (r: VerifyReport) => r.tests.find((t) => !t.passed)?.outcome?.kind;

describe("hint stages", () => {
  it("1-1 First light: the two elseif branches from hint 3 solve it", () => {
    const r = run("first-light", (s) =>
      patch(s, "    move(0, 1) -- fly one cell forward\n  end", "    move(0, 1) -- fly one cell forward\n  elseif x < me.x then move(1, 0) elseif x > me.x then move(-1, 0)\n  end"),
    );
    expect(r.passed).toBe(true);
  });

  const WAIT = "  t = t + 1\n  if t <= (id() - 1) * GAP then return end\n";
  it("1-2 Crossing paths: taking turns still crashes on the pixel row; the lane at y = 1 solves it", () => {
    const turns = (s: string) => patch(s, "  t = t + 1\n  -- TODO: wait for your turn. Drone 1 goes first, then drone 2, ...\n", WAIT);
    expect(firstFailure(run("crossing-paths", turns))).toBe("crash");
    const lane = run("crossing-paths", (s) =>
      patch(turns(s), "  if y < me.y then\n    move(0, 1)\n  elseif", "  if y == 0 then\n    move(0, 1)\n  elseif").replace(/    move\(-1, 0\)\n  end\nend/, "    move(-1, 0)\n  elseif y < me.y then\n    move(0, 1)\n  end\nend"),
    );
    expect(lane.passed).toBe(true);
  });

  it("1-3 Out of the van: plan()[x0 - 2], read once on the pad, solves it", () => {
    expect(run("out-of-the-van", (s) => s).passed).toBe(false);
    const r = run("out-of-the-van", (s) =>
      patch(s, "local me <const> = plan()[id()] -- TODO: id() is a name, not a place on the pad", "local x0 <const> = pos()\nlocal me <const> = plan()[x0 - 2]"),
    );
    expect(r.passed).toBe(true);
  });

  it("1-4 Head count: counting neighbours with dx < 0 solves it", () => {
    expect(run("head-count", (s) => s).passed).toBe(false);
    const r = run("head-count", (s) =>
      patch(s, "  -- TODO: every drone to my left pushes me one place further down the line\n", "  if n.dx < 0 then rank = rank + 1 end\n"),
    );
    expect(r.passed).toBe(true);
  });

  const COUNT = `  if not rank then
    local left
    for _, o in ipairs(neighbors()) do
      if o.dx < 0 and (not left or o.dx > left.dx) then left = o end
    end
    if not left then rank = 1 elseif left.data.n then rank = left.data.n + 1 end
  end
  broadcast("n", rank)
`;
  const STARTER_RANK = `  if not rank then
    rank = 1
    for _, n in ipairs(neighbors()) do
      if n.dx < 0 then rank = rank + 1 end
    end
  end
  -- TODO: pass the count along the line, e.g. broadcast("n", rank)
`;
  it("1-5 Count off: counting off without waiting fails; waiting until tick #plan() solves it", () => {
    expect(run("count-off", (s) => s).passed).toBe(false);
    // hint 2 alone: drones without a number yet fly off with rank = nil, or leave too early
    expect(run("count-off", (s) => patch(s, STARTER_RANK, COUNT + "  if not rank then return end\n")).passed).toBe(false);
    const r = run("count-off", (s) => patch(s, STARTER_RANK, COUNT + "  if t <= #plan() then return end\n"));
    expect(r.passed).toBe(true);
  });

  it("1-6 On the beat: a shared clock, 20 ticks per frame, solves it", () => {
    expect(run("on-the-beat", (s) => s).passed).toBe(false);
    const r = run("on-the-beat", (s) =>
      patch(
        patch(s, "frame = 1\n", "frame = 1\nlocal t = 0\n"),
        "function step()\n",
        "function step()\n  t = t + 1\n  if t > 20 * frame and frame < #plan().frames then frame = frame + 1 end\n",
      ),
    );
    expect(r.passed).toBe(true);
  });
});
