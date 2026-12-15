import { describe, expect, it } from "vitest";
import { PROGRESS_KEY, ProgressStore, type KeyValueStore } from "./progress";
import type { VerifyReport } from "../verify/verify";

function memStore(): KeyValueStore & { data: Map<string, string> } {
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
  seeds: [],
  scores: { codeSize, ticks, drones: 8, energy },
  codeSize,
});
const fail: VerifyReport = { passed: false, seeds: [], scores: null, codeSize: 10 };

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

  it("stores code per level", () => {
    const s = new ProgressStore(memStore());
    expect(s.loadCode("a")).toBeNull();
    s.saveCode("a", "x = 1");
    expect(s.loadCode("a")).toBe("x = 1");
    s.clearCode("a");
    expect(s.loadCode("a")).toBeNull();
  });

  it("survives corrupt or missing storage", () => {
    const m = memStore();
    m.data.set(PROGRESS_KEY, "{not json");
    expect(new ProgressStore(m).all()).toEqual({});
    m.data.set(PROGRESS_KEY, JSON.stringify({ a: { solved: true, best: { codeSize: "x" } } }));
    expect(new ProgressStore(m).get("a")).toEqual({ solved: true, best: null, attempts: 0 });
    const none = new ProgressStore(null);
    expect(none.record("a", pass(1, 1, 1)).progress.solved).toBe(true);
    const throwing: KeyValueStore = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {},
    };
    const t = new ProgressStore(throwing);
    expect(() => t.record("a", pass(1, 1, 1))).not.toThrow();
    expect(t.loadCode("a")).toBeNull();
  });
});
