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
      patch(s, "function step() {\n", "function step() {\n  t += 1;\n  if (t > 20 && frame < plan().frames.length - 1) { frame += 1; t = 0; }\n"),
    );
    expect(r.passed).toBe(true);
  });

  it("Wake-up call: the streak from the nudges solves it; the starter stays on the first frame", () => {
    expect(run("wake-up-call", (s) => s).passed).toBe(false);
    const r = run("wake-up-call", (s) =>
      patch(
        patch(
          patch(s, "let frame = 0; // the frame being shown, counting from 0\n", "const NEED = plan().hold + frames[0].length + 2;\nlet frame = 0;\nlet streak = 0;\n"),
          "  // TODO: listen to your neighbours, and tell them how you are doing (broadcast)\n",
          `  if (placed) {
    let low = NEED;
    for (const n of neighbors()) {
      const nf = n.data.f ?? null;
      let v = n.data.s ?? 0;
      if (nf === null || nf < frame) { v = 0; } else if (nf > frame) { v = NEED; }
      if (v < low) low = v;
    }
    streak = Math.min(NEED, low + 1);
  } else {
    streak = 0;
  }
  broadcast("f", frame);
  broadcast("s", streak);
`,
        ),
        "    // TODO: once the whole swarm has held this frame, move on: frame += 1\n    // (but not past the last frame, frames.length - 1)\n",
        "    if (streak >= NEED && frame < frames.length - 1) frame += 1;\n",
      ),
    );
    expect(r.tests.filter((t) => !t.passed).map((t) => `${t.name}: ${t.reason}`)).toEqual([]);
  });

  it("1-7 Right of way: the starter crashes; the last nudge's line, in place of the starter's sidestep, solves it", () => {
    const l = levelById("right-of-way")!;
    expect(run("right-of-way", (s) => s).tests[0]!.outcome?.kind).toBe("crash");
    const last = l.nudges!.at(-1)!;
    const code = last.slice(last.lastIndexOf("`", last.length - 2) + 1, -1);
    expect(code).toBe("} else if (y === 1 && !taken(x + 1, y) && !taken(x + 1, y + 1)) {");
    const SIDESTEP = "  } else if (y === 1 && !taken(x + 1, y)) { // TODO: ...and nobody is directly above (x + 1, y)\n";
    const r = run("right-of-way", (s) => patch(s, SIDESTEP, `  ${code}\n`));
    expect(r.tests.filter((t) => !t.passed).map((t) => `${t.name}: ${t.reason}`)).toEqual([]);
  });

  it("1-8 Merge: the starter crashes; giving way looking west in both lanes still crashes; the last nudge's line, in place of the TODO, solves it", () => {
    const l = levelById("dibs")!;
    expect(run("dibs", (s) => s).tests[0]!.outcome?.kind).toBe("crash");
    const last = l.nudges!.at(-1)!;
    const code = last.slice(last.lastIndexOf("`", last.length - 2) + 1, -1);
    expect(code).toBe("if (c.x === x && ((c.y === 1 && taken(c.x - 1, 1)) || (c.y === 2 && taken(c.x + 1, 2)))) return;");
    const TODO = "  // TODO: coming down into a lane (c.x === x)? Wait if a lane drone could take c first\n";
    // the second nudge's warning: look the wrong way and the traffic hits you from the other side
    const west = run("dibs", (s) => patch(s, TODO, `  ${code.replace("taken(c.x + 1, 2)", "taken(c.x - 1, 2)")}\n`));
    expect(firstFailure(west)).toBe("crash");
    const r = run("dibs", (s) => patch(s, TODO, `  ${code}\n`));
    expect(r.tests.filter((t) => !t.passed).map((t) => `${t.name}: ${t.reason}`)).toEqual([]);
  });

  it("1-9 Centre stage: the starter counts from the left only; the last nudge's code, pasted into the starter, solves it", () => {
    const l = levelById("centre-stage")!;
    expect(run("centre-stage", (s) => s).passed).toBe(false);
    // the snippets below are the last nudge's own code
    const last = l.nudges!.at(-1)!;
    for (const code of [
      "let right = null;",
      "if (n.dx === 1) right = n;",
      "left === null || right === null",
      "const r = right.data.rank ?? null;",
      "if (l !== null) rank = l + 1; else if (r !== null) rank = r + 1;",
    ]) expect(last).toContain(code);
    // none of the nudges or hints packs two numbers into one
    for (const text of [...l.nudges!, ...l.hints!]) expect(text).not.toMatch(/pack|\* 16|% 16/i);
    const ends = (s: string) =>
      patch(
        patch(
          patch(s, "    let left = null;", "    let right = null;\n    let left = null;"),
          "      if (n.dx === -1) left = n;\n",
          "      if (n.dx === -1) left = n;\n      if (n.dx === 1) right = n;\n",
        ),
        "    if (left === null) {\n",
        "    if (left === null || right === null) {\n",
      );
    // both ends found, but the count still only comes from the left: the ramp runs out of colours with nine or more
    expect(firstFailure(run("centre-stage", ends))).toBe("crash");
    const r = run("centre-stage", (s) =>
      patch(ends(s), "      if (l !== null) rank = l + 1;\n", "      const r = right.data.rank ?? null;\n      if (l !== null) rank = l + 1; else if (r !== null) rank = r + 1;\n"),
    );
    expect(r.tests.filter((t) => !t.passed).map((t) => `${t.name}: ${t.reason}`)).toEqual([]);
  });

  it("The show must go on: the starter ignores the failures; the last nudge's code, pasted over the TODOs, solves it", () => {
    const l = levelById("the-show-must-go-on")!;
    const base = run("the-show-must-go-on", (s) => s);
    expect(base.tests.every((t) => t.outcome?.kind === "timeout" && t.checkpoint === 1)).toBe(true);
    const last = l.nudges!.at(-1)!;
    const code = last.match(/`(if \(t > 2[^`]*)`/)![1]!;
    const say = last.match(/`(broadcast\("slot", slot\);)`/)![1]!;
    const TODOS = `  // TODO: if I'm in place and there is a next slot (slot + 1 < chain.length),
  // but no neighbour says it owns slot + 1, its owner has gone: slot += 1
  // TODO: tell the neighbours which slot I own, every tick: broadcast("slot", slot)
`;
    const r = run("the-show-must-go-on", (s) => patch(s, TODOS, `  ${code}\n  ${say}\n`));
    expect(r.tests.filter((t) => !t.passed).map((t) => `${t.name}: ${t.reason}`)).toEqual([]);
    // the second nudge's warning: checking from tick 1 moves the whole line up at once
    const eager = run("the-show-must-go-on", (s) => patch(s, TODOS, `  ${code.replace("t > 2 && ", "")}\n  ${say}\n`));
    expect(firstFailure(eager)).toBe("crash");
  });

  it("1-12 Musical chairs: the starter (route() told to avoid nothing) gets stuck behind parked drones on Tests 2 and 5; the last nudge's avoid list solves it", () => {
    const l = levelById("musical-chairs")!;
    const starter = run("musical-chairs", (s) => s);
    // the header names Test 2: the last two drones never get round the parked ones
    expect(l.starterCode).toMatch(/^\/\/ Run Test 2: /m);
    expect(starter.tests.map((t) => (t.passed ? "ok" : t.outcome?.kind))).toEqual(["ok", "timeout", "ok", "ok", "timeout", "ok"]);
    expect(starter.tests[1]!.reason).toMatch(/10\/12 pixels right/);
    // the first nudge states the approach; the second the rule; the last gives the avoid list, pasted over the starter's []
    expect(l.nudges![0]).toMatch(/nearest pixel it hasn't seen filled/);
    expect(l.nudges![0]).toMatch(/route\(\)/);
    expect(l.nudges![1]).toMatch(/as good as a wall/);
    const avoid = l.nudges![2]!.match(/^In place of the `\[\]`: `(.*?)`\. /)![1]!;
    const r = run("musical-chairs", (s) => patch(s, "route(p.x, p.y, []); // TODO: the cells to avoid, in place of []", `route(p.x, p.y, ${avoid});`));
    expect(r.tests.filter((t) => !t.passed).map((t) => `${t.name}: ${t.reason}`)).toEqual([]);
  });

  // Encore: the nudges' code, phase by phase, on the real starter.
  const GOSSIP = `  for (const n of neighbors()) {
    const theirs = n.data.roster ?? null;
    if (theirs === null) continue;
    for (let i = 0; i < MAX; i++) {
      if (roster[i] === null) roster[i] = theirs[i];
    }
  }
  broadcast("roster", roster);
  if (t <= MAX) return;
`;
  const MATCH = `    const drones = [];
    roster.forEach((c, i) => {
      if (c !== null) drones.push({ id: i, x: c % 16, y: Math.floor(c / 16) });
    });
    drones.sort((a, b) => b.y - a.y || a.x - b.x);
    turn = drones.findIndex((d) => d.id === id());
    const pixels = plan().faces[drones.length].slice().sort((a, b) => b.y - a.y || a.x - b.x);
    if (turn < pixels.length) target = pixels[turn];
`;
  const STARTER_COUNT = `    // TODO: wait until every roster is complete; count and sort it
    const count = neighbors().length + 1; // only the drones I can hear
    turn = id();
    const pixels = plan().faces[count];
    if (turn < pixels.length) target = pixels[turn];
`;
  const STARTER_GOSSIP = '  // TODO: copy in what each neighbour\'s roster knows, then say yours:\n  // broadcast("roster", roster)\n';
  it("1-13 Encore: gossip, count and match, then everyone leaves at once and crashes; taking turns solves it", () => {
    const l = levelById("encore")!;
    expect(run("encore", (s) => s).passed).toBe(false);
    // the snippets below are the nudges' own code
    const said = l.nudges!.join("\n");
    for (const code of [
      "n.data.roster ?? null",
      "if (roster[i] === null) roster[i] = theirs[i];",
      'broadcast("roster", roster);',
      "if (t <= MAX) return;",
      "const drones = []; roster.forEach((c, i) => { if (c !== null) drones.push({ id: i, x: c % 16, y: Math.floor(c / 16) }); });",
      "drones.sort((a, b) => b.y - a.y || a.x - b.x);",
      "turn = drones.findIndex((d) => d.id === id());",
      "const pixels = plan().faces[drones.length].slice().sort((a, b) => b.y - a.y || a.x - b.x);",
      "if (turn < pixels.length) target = pixels[turn];",
      "if (t <= MAX + turn * 22) return;",
    ]) expect(said).toContain(code);
    const matched = (s: string) => patch(patch(s, STARTER_GOSSIP, GOSSIP), STARTER_COUNT, MATCH);
    // gossip alone (the starter's count still in place) still fails
    expect(run("encore", (s) => patch(s, STARTER_GOSSIP, GOSSIP)).passed).toBe(false);
    // everyone agrees on the count and has a different pixel, and they all leave at once: a crash in most tests
    const r1 = run("encore", matched);
    expect(r1.tests.filter((t) => t.outcome?.kind === "crash" && t.ticks <= 25).length).toBeGreaterThanOrEqual(4);
    const r2 = run("encore", (s) => patch(matched(s), "  // TODO: wait for your turn\n", "  if (t <= MAX + turn * 22) return;\n"));
    expect(r2.tests.filter((t) => !t.passed).map((t) => `${t.name}: ${t.reason}`)).toEqual([]);
  });
});
