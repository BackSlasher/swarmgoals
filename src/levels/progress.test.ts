import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type KeyValueBackend, KeyValueJsonStore, MemoryStore } from "../storage";
import type { VerifyReport } from "../verify/verify";
import { levelById } from "./index";
import { MIGRATIONS_KEY, migrateSavedLevels, PROGRESS_KEY, ProgressStore } from "./progress";
import { NUDGES_KEY } from "../ui/levelpanel";

const memStore = () => new MemoryStore();

/** A localStorage-like backend whose raw strings the test can corrupt. */
function rawBackend(): KeyValueBackend & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

const pass = (codeSize: number, ticks: number, energy: number): VerifyReport => ({
  passed: true,
  tests: [],
  scores: { codeSize, ticks, drones: 8, energy },
  codeSize,
});
const fail: VerifyReport = { passed: false, tests: [], scores: null, codeSize: 10 };

describe("ProgressStore", () => {
  it("records solved state and per-metric bests across submissions", () => {
    const s = new ProgressStore(memStore());
    expect(s.get("a")).toEqual({ solved: false, best: null, attempts: 0 });
    expect(s.record("a", fail).progress).toEqual({ solved: false, best: null, attempts: 1 });
    const r1 = s.record("a", pass(80, 20, 200));
    expect(r1.improved).toEqual(["codeSize", "ticks", "drones", "energy"]);
    const r2 = s.record("a", pass(60, 25, 190));
    expect(r2.improved).toEqual(["codeSize", "energy"]);
    expect(r2.progress).toEqual({ solved: true, best: { codeSize: 60, ticks: 20, drones: 8, energy: 190 }, attempts: 3 });
    // a later failure never un-solves
    expect(s.record("a", fail).progress.solved).toBe(true);
    expect(new ProgressStore(s["store"]).get("a").best?.ticks).toBe(20);
  });

  it("counts improvements only among the scores the level shows, but keeps every best", () => {
    const s = new ProgressStore(memStore());
    const keys = ["codeSize", "ticks", "energy"] as const;
    expect(s.record("a", pass(80, 20, 200), keys).improved).toEqual(["codeSize", "ticks", "energy"]);
    expect(s.record("a", pass(90, 20, 150), keys).improved).toEqual(["energy"]);
    expect(s.get("a").best).toEqual({ codeSize: 80, ticks: 20, drones: 8, energy: 150 });
  });

  it("stores code per level, through the shared CodeStore keys", () => {
    const s = new ProgressStore(memStore());
    expect(s.loadCode("a")).toBeNull();
    s.saveCode("a", "x = 1");
    expect(s.loadCode("a")).toBe("x = 1");
    expect(s["store"].get("swarmgoals:code:a")).toBe("x = 1");
    s.clearCode("a");
    expect(s.loadCode("a")).toBeNull();
  });

  it("survives corrupt or missing storage", () => {
    const m = rawBackend();
    m.data.set(PROGRESS_KEY, "{not json");
    expect(new ProgressStore(new KeyValueJsonStore(m)).all()).toEqual({});
    m.data.set(PROGRESS_KEY, JSON.stringify({ a: { solved: true, best: { codeSize: "x" } } }));
    expect(new ProgressStore(new KeyValueJsonStore(m)).get("a")).toEqual({ solved: true, best: null, attempts: 0 });
    const none = new ProgressStore(null);
    expect(none.record("a", pass(1, 1, 1)).progress.solved).toBe(true);
    const throwing: KeyValueBackend = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {},
    };
    const t = new ProgressStore(new KeyValueJsonStore(throwing));
    expect(() => t.record("a", pass(1, 1, 1))).not.toThrow();
    expect(t.loadCode("a")).toBeNull();
  });
});

describe("migrateSavedLevels", () => {
  it("moves what was saved under the old Dibs to Right of way, once; the new Dibs starts fresh", () => {
    const store = memStore();
    const old = new ProgressStore(store);
    old.record("dibs", pass(224, 42, 61));
    old.saveCode("dibs", "// my reservation");
    store.set("swarmgoals:breakpoints:dibs", [3]);
    store.set(NUDGES_KEY, { dibs: 3, "count-off": 2 });
    migrateSavedLevels(store);
    const now = new ProgressStore(store);
    expect(now.get("right-of-way")).toMatchObject({ solved: true, attempts: 1 });
    expect(now.get("dibs")).toEqual({ solved: false, best: null, attempts: 0 });
    expect(now.loadCode("right-of-way")).toBe("// my reservation");
    expect(now.loadCode("dibs")).toBeNull();
    expect(store.get("swarmgoals:breakpoints:right-of-way")).toEqual([3]);
    expect(store.get(NUDGES_KEY)).toEqual({ "count-off": 2, "right-of-way": 3 });
    expect(store.get(MIGRATIONS_KEY)).toEqual(["dibs-split-2026-12-18", "encore-split-2026-12-19"]);
    // Once only: what the player later saves under the new Dibs stays there.
    now.saveCode("dibs", "// new dibs");
    now.record("dibs", fail);
    migrateSavedLevels(store);
    expect(now.loadCode("dibs")).toBe("// new dibs");
    expect(now.get("dibs").attempts).toBe(1);
    expect(now.loadCode("right-of-way")).toBe("// my reservation");
  });

  it("with nothing saved, only marks the steps done", () => {
    const store = memStore();
    migrateSavedLevels(store);
    expect(store.get(PROGRESS_KEY)).toBeNull();
    expect(store.get(MIGRATIONS_KEY)).toEqual(["dibs-split-2026-12-18", "encore-split-2026-12-19"]);
  });

  it("moves what was saved under the old Encore to Musical chairs; the new Encore starts fresh; the Dibs step is not run again", () => {
    const store = memStore();
    // A browser that ran the Dibs split a day ago, and has since played the new Dibs (Merge) and the old Encore.
    store.set(MIGRATIONS_KEY, ["dibs-split-2026-12-18"]);
    const old = new ProgressStore(store);
    old.saveCode("dibs", "// my merge");
    old.record("dibs", pass(251, 24, 94));
    old.saveCode("right-of-way", "// my convention");
    old.record("encore", pass(367, 251, 1548));
    old.record("encore", fail);
    old.saveCode("encore", "// my gossip");
    store.set("swarmgoals:breakpoints:encore", [12, 30]);
    store.set(NUDGES_KEY, { encore: 4, dibs: 1 });
    migrateSavedLevels(store);
    const now = new ProgressStore(store);
    expect(now.get("musical-chairs")).toMatchObject({ solved: true, attempts: 2 });
    expect(now.get("musical-chairs").best).toMatchObject({ codeSize: 367, ticks: 251 });
    expect(now.get("encore")).toEqual({ solved: false, best: null, attempts: 0 });
    expect(now.loadCode("musical-chairs")).toBe("// my gossip");
    expect(now.loadCode("encore")).toBeNull();
    expect(store.get("swarmgoals:breakpoints:musical-chairs")).toEqual([12, 30]);
    expect(store.get("swarmgoals:breakpoints:encore")).toBeNull();
    expect(store.get(NUDGES_KEY)).toEqual({ dibs: 1, "musical-chairs": 4 });
    // the Dibs step did not run again: the new Dibs keeps its code and progress, Right of way keeps its own
    expect(now.loadCode("dibs")).toBe("// my merge");
    expect(now.get("dibs")).toMatchObject({ solved: true, attempts: 1 });
    expect(now.loadCode("right-of-way")).toBe("// my convention");
    expect(store.get(MIGRATIONS_KEY)).toEqual(["dibs-split-2026-12-18", "encore-split-2026-12-19"]);
    // once only: what the player saves under the new Encore stays there
    now.saveCode("encore", "// my count");
    migrateSavedLevels(store);
    expect(now.loadCode("encore")).toBe("// my count");
    expect(now.loadCode("musical-chairs")).toBe("// my gossip");
  });

  it("Musical chairs' old starters, saved unchanged, give way to today's (route()); edited code is kept", () => {
    const old = (f: string) => readFileSync(new URL(`../../test/levels/old-starters/${f}.js`, import.meta.url), "utf8");
    const starter = levelById("musical-chairs")!.starterCode;
    // run once with the old starter as it was: the run saved it, with a breakpoint
    const store = memStore();
    store.set(MIGRATIONS_KEY, ["dibs-split-2026-12-18", "encore-split-2026-12-19"]);
    const p = new ProgressStore(store);
    p.saveCode("musical-chairs", old("musical-chairs-2026-12-19").replace(/\n/g, "\r\n") + "\n\n");
    p.record("musical-chairs", fail);
    store.set("swarmgoals:breakpoints:musical-chairs", [40]);
    migrateSavedLevels(store);
    expect(p.loadCode("musical-chairs")).toBeNull(); // the level shows today's starter
    expect(store.get("swarmgoals:breakpoints:musical-chairs")).toBeNull();
    expect(p.get("musical-chairs").attempts).toBe(1); // progress is untouched
    // the old Encore's starters, moved here by the Encore split, go too
    for (const f of ["encore-2026-12-16", "encore-2026-12-18"]) {
      const s = memStore();
      s.set(MIGRATIONS_KEY, ["dibs-split-2026-12-18"]);
      new ProgressStore(s).saveCode("encore", old(f));
      migrateSavedLevels(s);
      expect(new ProgressStore(s).loadCode("musical-chairs"), f).toBeNull();
      expect(new ProgressStore(s).loadCode("encore"), f).toBeNull();
    }
    // a change of one character, the new starter, or other code: kept
    for (const code of [old("musical-chairs-2026-12-19").replace("let blocked = 0;", "let blocked = 1;"), starter, "// my gossip"]) {
      p.saveCode("musical-chairs", code);
      migrateSavedLevels(store);
      expect(p.loadCode("musical-chairs")).toBe(code);
    }
  });
});
