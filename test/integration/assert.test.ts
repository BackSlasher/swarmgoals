// A failed assert() in a real level (docs/jsvm.md, "Assertions"): it ends the
// run like any runtime error, and Submit's reason names the drone, tick, line
// and the player's own message.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { levelById } from "../../src/levels/index";
import { verifySolution, verifyTest } from "../../src/verify/verify";
import { createJsRuntime } from "../../src/worker/jsRuntime";
import { crashSummary } from "../../src/ui/crashReport";

const level = levelById("first-light")!;
const solution = readFileSync(new URL("../../src/levels/solutions/first_light.js", import.meta.url), "utf8");
const runtime = createJsRuntime();

// The reference solution with a tick counter and an assert that drone 3 trips on tick 4.
const withAssert = (check: string) =>
  solution.replace("function step() {", `let t = 0;\nfunction step() {\n  t++;\n  ${check}`);

describe("assert() in a level", () => {
  it("a passing assert changes nothing: the reference solution still solves every test", () => {
    const r = verifySolution({ level: level.config, source: withAssert(`assert(t > 0, "ticks count up");`), tests: level.tests, runtime });
    expect(r.tests.map((t) => t.reason).filter((x) => !x.startsWith("goal"))).toEqual([]);
    expect(r.passed).toBe(true);
  });

  it("a failing assert fails the test with the drone, tick, line and message", () => {
    const src = withAssert(`assert(id() !== 3 || t < 4, "lost my berth");`);
    const line = src.split("\n").findIndex((l) => l.includes("assert(")) + 1;
    const r = verifyTest(level.config, src, level.tests[0]!, runtime);
    expect(r.passed).toBe(false);
    expect(r.outcome?.kind).toBe("crash");
    expect(r.reason).toBe(`crash at tick 4: drone 3's code failed at line ${line}: assert failed: lost my berth`);
    // the toast's wording
    expect(crashSummary(r.outcome)).toBe(`Crash at tick 4: drone 3's code failed at line ${line}: assert failed: lost my berth`);
  });

  it("without a message; never gated (the level's api list does not name it)", () => {
    expect(level.config.api).not.toContain("assert");
    const src = withAssert(`assert(t < 2);`);
    const r = verifyTest(level.config, src, level.tests[0]!, runtime);
    expect(r.reason).toMatch(/^crash at tick 2: drone 0's code failed at line \d+: assert failed; drone 1/);
  });
});
