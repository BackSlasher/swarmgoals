import { describe, expect, it } from "vitest";
import { type KeyValueBackend, KeyValueJsonStore, MemoryStore } from "../storage";
import type { VerifyReport } from "../verify/verify";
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
    expect(store.get(MIGRATIONS_KEY)).toEqual(["dibs-split-2026-12-18"]);
    // Once only: what the player later saves under the new Dibs stays there.
    now.saveCode("dibs", "// new dibs");
    now.record("dibs", fail);
    migrateSavedLevels(store);
    expect(now.loadCode("dibs")).toBe("// new dibs");
    expect(now.get("dibs").attempts).toBe(1);
    expect(now.loadCode("right-of-way")).toBe("// my reservation");
  });

  it("with nothing saved, only marks the step done", () => {
    const store = memStore();
    migrateSavedLevels(store);
    expect(store.get(PROGRESS_KEY)).toBeNull();
    expect(store.get(MIGRATIONS_KEY)).toEqual(["dibs-split-2026-12-18"]);
  });
});
