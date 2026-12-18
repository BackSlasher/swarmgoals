// Content tests for per-level API gating (LevelConfig.api, src/engine/api.ts):
// every script a level ships (reference solution, starter, decoys) loads with
// the built-ins that level's robots have, and Act 1 brings each API where
// docs/levels-plan.md section 1.4 says. Decoys may still fail at run time, as
// designed (test/levels/decoys.test.ts).

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { API_ARRIVES, GAME_API } from "../../src/engine/api";
import { compileProgram } from "../../src/jsvm/compile";
import { LEVELS } from "../../src/levels/index";

const decoyFiles = import.meta.glob<string>("../../src/levels/decoys/*/*.js", { eager: true, query: "?raw", import: "default" });
const solution = (file: string) => readFileSync(new URL(`../../src/levels/solutions/${file}`, import.meta.url), "utf8");

describe.each(LEVELS.map((l) => [l.id, l] as const))("%s", (_id, level) => {
  const api = level.config.api;
  const scripts: [string, string][] = [
    [`solutions/${level.starter}`, solution(level.starter)],
    [`starter/${level.starter}`, level.starterCode],
    ...Object.entries(decoyFiles)
      .filter(([p]) => p.includes(`/decoys/${level.id}/`))
      .map(([p, src]): [string, string] => [p.replace(/^.*\/levels\//, ""), src]),
  ];

  it.each(scripts.map(([name, src]) => [name, src] as const))("%s loads with the level's api", (name, src) => {
    expect(() => compileProgram(src, { api }), name).not.toThrow();
  });

  if (level.act === 1) {
    it("lists its API as the plan says (section 1.4)", () => {
      expect(api, "Act 1 levels list their api explicitly").toBeDefined();
      const want = GAME_API.filter((n) => {
        const at = API_ARRIVES[n];
        return !at || Number(/^1-(\d+) /.exec(at)![1]) <= level.order;
      });
      expect([...api!].sort()).toEqual([...want].sort());
    });
  }
});

describe("API_ARRIVES names real Act 1 levels", () => {
  it.each(Object.entries(API_ARRIVES))("%s: %s", (_name, at) => {
    const [, order, title] = /^1-(\d+) (.+)$/.exec(at!)!;
    const l = LEVELS.find((x) => x.act === 1 && x.order === Number(order));
    expect(l?.title).toBe(title);
  });
});
