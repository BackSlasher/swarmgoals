// Content tests: reference solutions and decoy solutions, for every registered level.
//
// THE DECOY RULE (shared by everyone who authors levels):
//
// - A decoy is a wrong solution that must NOT solve its level: the naive answer,
//   the previous level's solution, a loophole that has been closed.
// - It lives at src/levels/decoys/<levelId>/<name>.lua, where <levelId> is the id
//   of a registered level. <name> is lower-case words joined by dashes.
// - Its first line is exactly `-- decoy: <one-line reason it must fail>`.
// - It must load (a syntax error proves nothing) and it is run like Submit: on
//   every named test case of the level.
// - Every decoy must FAIL AT LEAST ONE test case: the goal is not reached in
//   time, or the run ends early.
// - A decoy whose name starts with `crash-` must END THE RUN on at least one
//   test case: a collision, a Lua runtime error or a memory death (outcome kind
//   "crash"). Running out of time does not count.
// - Every level has at least one decoy, and its reference solution
//   (src/levels/solutions/<starter file name>) passes every test case.
//
// To stay fast, a decoy stops at the first test case that settles its rule.

import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { LEVELS, type Level } from "../../src/levels/index";
import { type TestResult, verifyTest } from "../../src/verify/verify";
import { loadLuaRuntime } from "../../src/vm/index";
import type { LuaRuntime } from "../../src/vm/types";

const decoyFiles = import.meta.glob<string>("../../src/levels/decoys/*/*.lua", { eager: true, query: "?raw", import: "default" });

interface Decoy {
  level: string;
  name: string;
  path: string;
  source: string;
}

const DECOYS: Decoy[] = Object.entries(decoyFiles)
  .map(([path, source]) => {
    const m = /decoys\/([^/]+)\/([^/]+)\.lua$/.exec(path)!;
    return { level: m[1]!, name: m[2]!, path: path.replace(/^(\.\.\/)+/, ""), source };
  })
  .sort((a, b) => a.path.localeCompare(b.path));

const HEADER = /^-- decoy: \S.*$/;

const solutionFor = (l: Level) => readFileSync(new URL(`../../src/levels/solutions/${l.starter}`, import.meta.url), "utf8");

let runtime: LuaRuntime;
beforeAll(async () => {
  runtime = await loadLuaRuntime();
});

const brief = (r: TestResult) => `${r.name}: ${r.passed ? "passed" : r.reason}`;

describe("decoy files follow the convention", () => {
  it("live under a registered level, with a name and a `-- decoy:` first line", () => {
    const ids = new Set(LEVELS.map((l) => l.id));
    for (const d of DECOYS) {
      expect(ids.has(d.level), `${d.path}: no level with id "${d.level}"`).toBe(true);
      expect(d.name, d.path).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(d.source.split("\n")[0], `${d.path}: first line must be "-- decoy: <reason>"`).toMatch(HEADER);
    }
  });

  it("every level has at least one decoy", () => {
    const withDecoys = new Set(DECOYS.map((d) => d.level));
    expect(LEVELS.filter((l) => !withDecoys.has(l.id)).map((l) => l.id)).toEqual([]);
  });

  it("every level ends the run on errors (onError absent or \"end\")", () => {
    for (const l of LEVELS) expect([undefined, "end"], l.id).toContain(l.config.onError);
  });
});

describe.each(LEVELS.map((l) => [l.id, l] as const))("%s", (_id, level) => {
  it("the reference solution passes every test case (as Submit does)", () => {
    const source = solutionFor(level);
    const results = level.tests.map((t) => verifyTest(level.config, source, t, runtime));
    expect(results.filter((r) => !r.passed).map(brief)).toEqual([]);
  });

  const decoys = DECOYS.filter((d) => d.level === level.id);
  it.each(decoys.map((d) => [d.name, d] as const))("decoy %s fails", (_name, d) => {
    const mustCrash = d.name.startsWith("crash-");
    const seen: TestResult[] = [];
    for (const t of level.tests) {
      const r = verifyTest(level.config, d.source, t, runtime);
      expect(r.loadError, `${d.path} must load`).toBeNull();
      seen.push(r);
      const settled = mustCrash ? r.outcome?.kind === "crash" : !r.passed;
      if (settled) return;
    }
    const want = mustCrash ? "end the run (collision, error or memory) on at least one test" : "fail at least one test";
    expect.fail(`${d.path} should ${want}, but: ${seen.map(brief).join("; ")}`);
  });
});
