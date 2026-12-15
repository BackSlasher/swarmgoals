// The "solved" update path behind Submit (and the auto-Submit after a live
// goal): a passing report marks the level solved in ProgressStore, the level
// list shows it at once, and the campaign's start level moves on.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LEVELS, levelById } from "../../src/levels/index";
import { ProgressStore } from "../../src/levels/progress";
import { MemoryStore } from "../../src/storage";
import { firstUnsolved, levelListModel } from "../../src/ui/levelpanel";
import { verifySolution } from "../../src/verify/verify";
import { loadLuaRuntime } from "../../src/vm/index";

const solution = (name: string) => readFileSync(new URL(`../../src/levels/solutions/${name}.lua`, import.meta.url), "utf8");

describe("solved-state update", () => {
  it("a passing Submit of level 1 marks it solved in the store and the list", async () => {
    const l = levelById("first-light")!;
    const store = new ProgressStore(new MemoryStore());
    expect(firstUnsolved(LEVELS, store.all())).toBe(LEVELS[0]);
    expect(levelListModel(LEVELS, store.all(), l.id)[0]).toMatchObject({ id: l.id, solved: false, active: true });

    const failing = verifySolution({ level: l.config, source: l.starterCode, tests: l.tests, runtime: await loadLuaRuntime() });
    expect(failing.passed).toBe(false);
    store.record(l.id, failing);
    expect(levelListModel(LEVELS, store.all(), l.id)[0]!.solved).toBe(false);

    const report = verifySolution({ level: l.config, source: solution("first_light"), tests: l.tests, runtime: await loadLuaRuntime() });
    expect(report.passed).toBe(true);
    const rec = store.record(l.id, report);
    expect(rec.progress.solved).toBe(true);
    const item = levelListModel(LEVELS, store.all(), l.id)[0]!;
    expect(item.solved).toBe(true);
    expect(item.best).toMatch(/^best: \d+ tok/);
    expect(firstUnsolved(LEVELS, store.all())).toBe(LEVELS[1]);

    // a later failing submission never un-solves it
    store.record(l.id, failing);
    expect(store.get(l.id)).toMatchObject({ solved: true, attempts: 3 });
  });
});
