import { describe, expect, it } from "vitest";
import { HostError } from "./vm";
import { commConnected, LevelError, normalizeLevel, placeSpawns } from "./level";
import { DEFAULT_VM_LIMITS, fireflyLevel, gatherLevel } from "./levels";
import { MOCK_PROGRAMS } from "./mockprograms";
import { MockBudgetExceeded, MockRuntime, MockOutOfMemory, type MockApi, type MockProgram } from "./mockvm";
import { Xoshiro128ss } from "./prng";
import type { Cell, LevelConfig } from "./types";
import { World } from "./world";

function level(cells: Cell[], extra: Partial<LevelConfig> = {}): LevelConfig {
  return {
    width: 12,
    height: 10,
    droneCount: cells.length,
    spawn: { mode: "fixed", cells },
    comm: { range: 2, latency: 1 },
    moveMode: "4way",
    vm: DEFAULT_VM_LIMITS,
    onError: "skip",
    maxTicks: 10_000,
    ...extra,
  };
}

/** A world whose drones all run `step`, with a per-test program. */
function world(cells: Cell[], step: MockProgram["step"], extra: Partial<LevelConfig> = {}, seed = 1): World {
  const runtime = new MockRuntime({ test: { step } });
  return new World({ level: level(cells, extra), seed, runtime, source: "mock:test" });
}

describe("level validation", () => {
  it("rejects comm range < 2 and non-integers", () => {
    expect(() => normalizeLevel(level([], { comm: { range: 1, latency: 1 } }))).toThrow(LevelError);
    expect(() => normalizeLevel(level([], { comm: { range: 2.5, latency: 1 } }))).toThrow(LevelError);
    expect(() => normalizeLevel(level([], { comm: { range: 2, latency: 1 } }))).not.toThrow();
  });
  it("rejects latency other than 1", () => {
    expect(() => normalizeLevel(level([], { comm: { range: 2, latency: 0 } }))).toThrow(/latency/);
  });
  it("rejects 8-way mode with a clear error", () => {
    expect(() => normalizeLevel(level([], { moveMode: "8way" }))).toThrow(/8way.*not implemented/);
  });
  it("rejects bad fixed spawns", () => {
    const rng = Xoshiro128ss.fromSeed(1);
    expect(() => placeSpawns(normalizeLevel(level([{ x: 0, y: 0 }, { x: 0, y: 0 }])), rng)).toThrow(/twice/);
    expect(() => placeSpawns(normalizeLevel(level([{ x: 20, y: 0 }])), rng)).toThrow(/off the map/);
    expect(() => placeSpawns(normalizeLevel(level([{ x: 1, y: 1 }], { obstacles: [{ x: 1, y: 1 }] })), rng)).toThrow(/obstacle/);
  });
});

describe("spawn placement", () => {
  it("connected: true only yields comm-connected swarms, deterministically", () => {
    const sparse = (seed: number, connected: boolean): Cell[] =>
      placeSpawns(
        normalizeLevel({
          ...level([]),
          droneCount: 8,
          comm: { range: 2, latency: 1 },
          spawn: { mode: "random_in_zone", zones: [{ x: 0, y: 0, w: 14, h: 14 }], connected },
        }),
        Xoshiro128ss.fromSeed(seed),
      );
    let unconnectedSeen = 0;
    for (let seed = 0; seed < 40; seed++) {
      if (!commConnected(sparse(seed, false), 2)) unconnectedSeen++;
      const cells = sparse(seed, true);
      expect(commConnected(cells, 2)).toBe(true);
      expect(cells).toEqual(sparse(seed, true));
    }
    expect(unconnectedSeen).toBeGreaterThan(0); // the option actually matters here
  });
  it("commConnected uses Chebyshev hops", () => {
    expect(commConnected([{ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 4, y: 0 }], 2)).toBe(true);
    expect(commConnected([{ x: 0, y: 0 }, { x: 3, y: 0 }], 2)).toBe(false);
  });

  const zoned = (seed: number, n = 30): Cell[] => {
    const cfg: LevelConfig = {
      ...level([]),
      droneCount: n,
      walls: [{ x: 3, y: 3, w: 2, h: 2 }],
      spawn: { mode: "random_in_zone", zones: [{ x: 0, y: 0, w: 6, h: 6 }, { x: 4, y: 4, w: 4, h: 4 }] },
    };
    return placeSpawns(normalizeLevel(cfg), Xoshiro128ss.fromSeed(seed));
  };
  it("is deterministic per seed and differs between seeds", () => {
    expect(zoned(5)).toEqual(zoned(5));
    expect(zoned(5)).not.toEqual(zoned(6));
  });
  it("places inside zones, never on obstacles, never overlapping", () => {
    for (let seed = 0; seed < 50; seed++) {
      const cells = zoned(seed);
      const keys = new Set(cells.map((c) => `${c.x},${c.y}`));
      expect(keys.size).toBe(cells.length);
      for (const c of cells) {
        const inA = c.x < 6 && c.y < 6;
        const inB = c.x >= 4 && c.x < 8 && c.y >= 4 && c.y < 8;
        expect(inA || inB).toBe(true);
        expect(c.x >= 3 && c.x < 5 && c.y >= 3 && c.y < 5).toBe(false);
      }
    }
  });
  it("can fill every free cell exactly, and errors when there are too few", () => {
    // 36 + 16 - 4 overlap - 4 wall = 44 free cells
    expect(zoned(1, 44)).toHaveLength(44);
    expect(() => zoned(1, 45)).toThrow(/free cells/);
  });
  it("fixed spawns keep their order (drone index i -> cells[i])", () => {
    const w = world([{ x: 5, y: 5 }, { x: 1, y: 2 }], () => {});
    expect(w.pos(0)).toEqual([5, 5]);
    expect(w.pos(1)).toEqual([1, 2]);
    expect(w.id(0)).toBe(0); // ids are 0-based: drone index i has id i
  });
});

describe("neighbours", () => {
  it("returns drones within Chebyshev range, excluding self, sorted by id, with offsets", () => {
    const cells = [
      { x: 5, y: 5 }, // 0: asker
      { x: 7, y: 3 }, // 1: dist 2 (corner)
      { x: 8, y: 5 }, // 2: dist 3, out
      { x: 4, y: 5 }, // 3: dist 1
      { x: 5, y: 7 }, // 4: dist 2
      { x: 3, y: 2 }, // 5: dy -3, out
    ];
    const w = world(cells, () => {});
    const nb = w.neighbors(0);
    expect(nb.map((o) => o.id)).toEqual([1, 3, 4]);
    expect(nb[0]).toEqual({ id: 1, dx: 2, dy: -2, dist: 2, data: {}, carrying: false }); // no api list: every built-in, carrying() too
    expect(nb[1]).toMatchObject({ id: 3, dx: -1, dy: 0, dist: 1 });
    expect(nb[2]).toMatchObject({ id: 4, dx: 0, dy: 2, dist: 2 });
  });
  it("uses comm range from the level and tracks moves (spatial hash rebuilt)", () => {
    const w = world([{ x: 0, y: 0 }, { x: 4, y: 0 }], (api) => {
      if (api.id() === 1) api.move(-1, 0);
    }, { comm: { range: 3, latency: 1 } });
    expect(w.neighbors(0)).toEqual([]);
    w.step();
    expect(w.neighbors(0).map((o) => o.id)).toEqual([1]);
    expect(w.neighbors(1).map((o) => [o.id, o.dx, o.dy, o.dist])).toEqual([[0, -3, 0, 3]]);
  });
  it("sorting holds with many drones across buckets", () => {
    const cells: Cell[] = [];
    for (let y = 0; y < 10; y++) for (let x = 0; x < 12; x++) if ((x * 7 + y * 3) % 4 === 0) cells.push({ x, y });
    cells.reverse(); // ids not in spatial order
    const w = world(cells, () => {}, { comm: { range: 3, latency: 1 } });
    for (let i = 0; i < cells.length; i++) {
      const nb = w.neighbors(i);
      const ids = nb.map((o) => o.id);
      expect(ids).toEqual([...ids].sort((a, b) => a - b));
      const expected = cells.flatMap((c, j) => (j !== i && Math.max(Math.abs(c.x - cells[i]!.x), Math.abs(c.y - cells[i]!.y)) <= 3 ? [j] : []));
      expect(ids).toEqual(expected);
    }
  });
});

describe("broadcast", () => {
  it("is delivered next tick, not the same tick; last write per key wins; then expires", () => {
    const seen: { tick: number; data: unknown }[] = [];
    let t = 0;
    const w = world([{ x: 0, y: 0 }, { x: 1, y: 0 }], (api) => {
      if (api.id() === 0) {
        t++;
        if (t === 1) {
          api.broadcast("k", 1);
          api.broadcast("k", 2);
          api.broadcast("z", { a: [1, "x"] });
        }
      } else {
        seen.push({ tick: t, data: api.neighbors()[0]!.data });
      }
    });
    w.step();
    w.step();
    w.step();
    // drone 0 runs before drone 1 within a tick, yet 1 must not see tick-1 data in tick 1.
    expect(seen[0]).toEqual({ tick: 1, data: {} });
    expect(seen[1]).toEqual({ tick: 2, data: { k: 2, z: { a: [1, "x"] } } });
    expect(seen[2]).toEqual({ tick: 3, data: {} });
  });
  it("delivered data is a frozen copy", () => {
    const obj = { a: 1 };
    let got: Record<string, unknown> | null = null;
    const w = world([{ x: 0, y: 0 }, { x: 1, y: 0 }], (api) => {
      if (api.id() === 0) api.broadcast("o", obj);
      else got = api.neighbors()[0]!.data;
    });
    w.step();
    obj.a = 99;
    w.step();
    expect(got).toEqual({ o: { a: 1 } });
    expect(Object.isFrozen((got as unknown as { o: object }).o)).toBe(true);
  });
  it("enforces key and value size limits with HostError", () => {
    const errs: unknown[] = [];
    const w = world([{ x: 0, y: 0 }], (api) => {
      const tryIt = (f: () => void) => {
        try {
          f();
          errs.push(null);
        } catch (e) {
          errs.push(e);
        }
      };
      tryIt(() => api.broadcast("x".repeat(32), 1)); // ok
      tryIt(() => api.broadcast("x".repeat(33), 1));
      tryIt(() => api.broadcast("", 1));
      tryIt(() => api.broadcast("v", "a".repeat(254))); // JSON "..." = 256 bytes: ok
      tryIt(() => api.broadcast("v", "a".repeat(255)));
      tryIt(() => api.broadcast("u", "é".repeat(127))); // 254 + 2 quotes = 256 bytes: ok
      tryIt(() => api.broadcast("u", "é".repeat(128)));
    });
    w.step();
    expect(errs.map((e) => (e === null ? "ok" : e instanceof HostError ? "HostError" : "other"))).toEqual([
      "ok", "HostError", "HostError", "ok", "HostError", "ok", "HostError",
    ]);
  });
  it("refuses NaN and the infinities anywhere in the value (JSON would send null)", () => {
    const msgs: string[] = [];
    const w = world([{ x: 0, y: 0 }], (api) => {
      for (const v of [NaN, { best: [1, Infinity] }, [{ "a b": -Infinity }], { ok: [1, null, "NaN"] }]) {
        try {
          api.broadcast("rank", v as never);
          msgs.push("ok");
        } catch (e) {
          msgs.push(e instanceof HostError ? e.message : "other");
        }
      }
    });
    w.step();
    expect(msgs).toEqual([
      "can't broadcast NaN: the value for `rank` is NaN, and JSON would send it as null. Check the arithmetic that produced it",
      "can't broadcast Infinity: the value for `rank` has Infinity at `.best[1]`, and JSON would send it as null. Check the arithmetic that produced it",
      'can\'t broadcast -Infinity: the value for `rank` has -Infinity at `[0]["a b"]`, and JSON would send it as null. Check the arithmetic that produced it',
      "ok",
    ]);
  });
  it("limits the number of keys per tick", () => {
    const w = world([{ x: 0, y: 0 }], (api) => {
      for (let k = 0; k < 17; k++) api.broadcast(`k${k}`, k);
    });
    w.step();
    expect(w.inspect(0)!.lastError?.message).toMatch(/too many broadcast keys/);
  });
  it("takes its limits from the level, and the messages name them", () => {
    const msgs: string[] = [];
    const tryIt = (f: () => void) => {
      try {
        f();
        msgs.push("ok");
      } catch (e) {
        msgs.push(e instanceof HostError ? e.message : "other");
      }
    };
    const w = world(
      [{ x: 0, y: 0 }],
      (api) => {
        tryIt(() => api.broadcast("v", 999));
        tryIt(() => api.broadcast("v", -99));
        tryIt(() => api.broadcast("v", 1000));
        tryIt(() => api.broadcast("v", [1, 2]));
        tryIt(() => api.broadcast("v", null));
        tryIt(() => api.broadcast("v", 17)); // the same key again replaces it
        tryIt(() => api.broadcast("r", 3));
      },
      { comm: { range: 2, latency: 1, maxKeys: 1, maxValueBytes: 3 } },
    );
    w.step();
    expect(msgs).toEqual([
      "ok",
      "ok",
      "broadcast value too large: `v` is 1000, 4 bytes as JSON, but this level's radios carry at most 3 bytes per value: a whole number up to 999, or down to -99",
      "broadcast value too large: `v` is [1,2], 5 bytes as JSON, but this level's radios carry at most 3 bytes per value: a whole number up to 999, or down to -99",
      "broadcast value too large: `v` is null, 4 bytes as JSON, but this level's radios carry at most 3 bytes per value: a whole number up to 999, or down to -99",
      "ok",
      "too many broadcast keys this tick: this level's radios carry 1 key per tick, and `v` was already sent, so `r` can't go too. Broadcasting the same key again replaces its value",
    ]);
    expect(w.inspect(0)!.broadcasts).toEqual({ v: 17 });
  });
  it("keeps today's defaults for levels that set no limits (16 keys, 256 bytes)", () => {
    const n = normalizeLevel(level([]));
    expect([n.maxKeys, n.maxValueBytes, n.maxKeyLength]).toEqual([16, 256, 32]);
    expect(() => normalizeLevel(level([], { comm: { range: 2, latency: 1, maxKeys: 0 } }))).toThrow(/comm\.maxKeys must be a positive integer/);
    expect(() => normalizeLevel(level([], { comm: { range: 2, latency: 1, maxValueBytes: 2.5 } }))).toThrow(/comm\.maxValueBytes/);
    const big = "x".repeat(300);
    const w = world([{ x: 0, y: 0 }], (api) => api.broadcast("s", big));
    w.step();
    expect(w.inspect(0)!.lastError?.message).toMatch(/broadcast value too large: `s` is "x{36}\.\.\., 302 bytes as JSON, but this level's radios carry at most 256 bytes per value$/);
  });
});

describe("movement API", () => {
  it("diagonal move throws HostError with the documented message", () => {
    const w = world([{ x: 5, y: 5 }], () => {});
    expect(() => w.move(0, 1, 1)).toThrow(HostError);
    expect(() => w.move(0, -1, 1)).toThrow("diagonal moves are not allowed in this level");
    expect(() => w.move(0, 3, 0)).not.toThrow(); // clamps to (1, 0)
  });
  it("rejects fractions instead of truncating them to a stand-still", () => {
    const w = world([{ x: 5, y: 5 }], () => {});
    expect(() => w.move(0, 0.5, 0)).toThrow(HostError);
    expect(() => w.move(0, 0, -1.5)).toThrow("move(dx, dy) takes whole numbers; got move(0, -1.5)");
    expect(() => w.move(0, 3, -0.5)).toThrow(/whole numbers/);
  });
  it("clamps components to -1..1 and the intent lasts one tick", () => {
    let t = 0;
    const w = world([{ x: 5, y: 5 }], (api) => {
      t++;
      if (t === 1) api.move(7, 0);
      if (t === 3) api.move(0, -4);
      if (t === 4) {
        api.move(1, 0);
        api.stop();
      }
    });
    w.step();
    expect(w.pos(0)).toEqual([6, 5]);
    w.step();
    expect(w.pos(0)).toEqual([6, 5]);
    w.step();
    expect(w.pos(0)).toEqual([6, 4]);
    w.step();
    expect(w.pos(0)).toEqual([6, 4]);
  });
  it("a diagonal attempt is a runtime error: skip mode leaves the drone in place", () => {
    const w = world([{ x: 5, y: 5 }], (api) => api.move(1, 1));
    w.step();
    expect(w.pos(0)).toEqual([5, 5]);
    const ins = w.inspect(0)!;
    expect(ins.lastError).toMatchObject({ tick: 1, kind: "error" });
    expect(ins.lastError!.message).toMatch(/diagonal/);
    expect(ins.alive).toBe(true);
  });
  it("light clamps to integer bytes; status and log are recorded", () => {
    const w = world([{ x: 5, y: 5 }], (api) => {
      api.light(300, -5, 12.9);
      api.status("searching");
      api.log("hello", 3);
    });
    w.step();
    const ins = w.inspect(0)!;
    expect(ins.led).toEqual([255, 0, 12]);
    expect(ins.status).toBe("searching");
    expect(ins.log).toEqual([{ tick: 1, text: "hello\t3" }]);
  });
  it("log is a ring buffer", () => {
    const runtime = new MockRuntime({ t: { step: (api) => api.log("x") } });
    const w = new World({ level: level([{ x: 0, y: 0 }]), seed: 1, runtime, source: "mock:t", logLines: 5 });
    w.run(12);
    expect(w.inspect(0)!.log.map((l) => l.tick)).toEqual([8, 9, 10, 11, 12]);
  });
});

describe("crashes end the run", () => {
  it("two drones heading into the same cell crash with a report", () => {
    const w = world([{ x: 1, y: 1 }, { x: 3, y: 1 }], (api) => api.move(api.id() === 0 ? 1 : -1, 0));
    const out = w.step();
    expect(out).toEqual({ kind: "crash", tick: 1, crashes: [{ tick: 1, drones: [0, 1], cells: [{ x: 2, y: 1 }], reason: "contest" }] });
    expect(w.snapshot().crash).toHaveLength(1);
    expect(w.step()).toBe(out); // no further ticks
    expect(w.tick).toBe(1);
  });
  it("fried drones are obstacles", () => {
    const w = world([{ x: 1, y: 1 }, { x: 2, y: 1 }], (api) => {
      if (api.id() === 1) throw new Error("boom");
      api.move(1, 0);
    }, { onError: "fry" });
    const out = w.step();
    expect(out?.kind).toBe("crash");
    expect(w.snapshot().drones[1]!.alive).toBe(false);
    expect(w.snapshot().crash![0]).toMatchObject({ drones: [0, 1], reason: "blocked" });
  });
});

describe("VM results", () => {
  it("records budget events, errors and memory deaths", () => {
    const w = new World({ level: level([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 4, y: 0 }]), seed: 1, runtime: new MockRuntime(MOCK_PROGRAMS), source: "mock:hog" });
    w.run(12);
    const snap = w.snapshot();
    expect(snap.stats.memoryDeaths).toBe(2); // ids 0 (tick 5) and 1 (tick 10)
    expect(snap.drones.map((d) => d.alive)).toEqual([false, false, true]);
    expect(snap.drones[0]!.lastError).toMatchObject({ tick: 5, kind: "memory" });
  });
  it("budget in yield mode keeps the pending intent until step() completes", () => {
    let t = 0;
    const prog: MockProgram = {
      step(api: MockApi) {
        t++;
        if (t === 1) api.move(1, 0);
        if (t === 1) throw new MockBudgetExceeded();
      },
    };
    const runtime = new MockRuntime({ p: prog });
    const w = new World({ level: level([{ x: 0, y: 0 }], { vm: { ...DEFAULT_VM_LIMITS, budgetMode: "yield" } }), seed: 1, runtime, source: "mock:p" });
    w.step();
    expect(w.pos(0)).toEqual([0, 0]);
    expect(w.inspect(0)!.vmState).toBe("suspended");
    w.step(); // mock "resumes" (re-runs) and returns ok: the intent from tick 1 applies now
    expect(w.pos(0)).toEqual([1, 0]);
    expect(w.snapshot().stats.budgetEvents).toBe(1);
  });
  it("budget in abort mode with onError=fry fries the drone", () => {
    const runtime = new MockRuntime({ p: { step() { throw new MockBudgetExceeded(); } } });
    const w = new World({ level: level([{ x: 0, y: 0 }], { onError: "fry" }), seed: 1, runtime, source: "mock:p" });
    w.step();
    expect(w.inspect(0)).toMatchObject({ vmState: "fried", alive: false, lastError: { kind: "budget" } });
  });
  it("memory death is recognised via MockOutOfMemory", () => {
    const runtime = new MockRuntime({ p: { step() { throw new MockOutOfMemory(); } } });
    const w = new World({ level: level([{ x: 0, y: 0 }]), seed: 1, runtime, source: "mock:p" });
    w.step();
    expect(w.inspect(0)!.vmState).toBe("dead");
  });
  it("load errors fry the drone and are reported", () => {
    const w = new World({ level: level([{ x: 0, y: 0 }]), seed: 1, runtime: new MockRuntime({}), source: "mock:nope" });
    expect(w.loadErrors()).toHaveLength(1);
    expect(w.snapshot().drones[0]!.alive).toBe(false);
  });
  it("each drone gets a distinct seed derived from the world seed", () => {
    const seeds: number[] = [];
    const runtime = { createDroneVM: (o: { seed: number }) => (seeds.push(o.seed), new MockRuntime({ n: { step() {} } }).createDroneVM(o as never)) };
    new World({ level: level([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }]), seed: 77, runtime, source: "mock:n" });
    expect(new Set(seeds).size).toBe(3);
    const again: number[] = [];
    new World({ level: level([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }]), seed: 77, runtime: { createDroneVM: (o) => (again.push(o.seed), runtime.createDroneVM(o)) }, source: "mock:n" });
    expect(again).toEqual(seeds.concat([]).slice(0, 3));
  });
});

describe("goals and time limit", () => {
  it("goal must hold for holdTicks consecutive ticks", () => {
    const w = world([{ x: 0, y: 0 }], () => {}, { goal: { predicate: { type: "inZone", zone: { x: 0, y: 0, w: 1, h: 1 } }, holdTicks: 3 } });
    expect(w.step()).toBeNull();
    expect(w.step()).toBeNull();
    expect(w.step()).toEqual({ kind: "goal", tick: 3 });
  });
  it("times out at maxTicks", () => {
    const w = world([{ x: 0, y: 0 }], () => {}, { maxTicks: 5 });
    expect(w.run(100)).toEqual({ kind: "timeout", tick: 5 });
    expect(w.tick).toBe(5);
  });
});

describe("demo programs", () => {
  const runtime = new MockRuntime(MOCK_PROGRAMS);
  /** Is the comm graph connected at spawn? (A split swarm cannot gather or sync.) */
  const connectedAtSpawn = (lvl: LevelConfig, seed: number) =>
    new World({ level: { ...lvl, goal: { predicate: { type: "connected" }, holdTicks: 1 } }, seed, runtime, source: "mock:noop" }).step()?.kind === "goal";

  it("gather: 20 drones gather into a cluster without crashing (20 seeds)", () => {
    let goals = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const lvl = gatherLevel(20);
      const out = new World({ level: lvl, seed, runtime, source: "mock:gather" }).run(2000);
      expect(out?.kind, `seed ${seed}`).not.toBe("crash");
      if (connectedAtSpawn(lvl, seed)) {
        expect(out?.kind, `seed ${seed}`).toBe("goal");
        goals++;
      }
    }
    expect(goals).toBeGreaterThan(10);
  });
  it("gather: 100 drones on a 60x50 map gather without crashing", () => {
    for (const seed of [1, 2, 4]) {
      const lvl = gatherLevel(100, { width: 60, height: 50 });
      const out = new World({ level: lvl, seed, runtime, source: "mock:gather" }).run(2000);
      expect(out?.kind, `seed ${seed}`).not.toBe("crash");
      if (connectedAtSpawn(lvl, seed)) expect(out?.kind, `seed ${seed}`).toBe("goal");
    }
  });
  it("firefly: blinking synchronises when the swarm is connected", () => {
    let synced = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const lvl = fireflyLevel(20);
      const out = new World({ level: lvl, seed, runtime, source: "mock:firefly" }).run(3000);
      if (connectedAtSpawn(lvl, seed)) {
        expect(out?.kind, `seed ${seed}`).toBe("goal");
        synced++;
      }
    }
    expect(synced).toBeGreaterThan(5);
  });
  it("snapshot links are deduped pairs in range", () => {
    const w = world([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 4, y: 0 }, { x: 9, y: 9 }], () => {});
    expect(w.snapshot().links).toEqual([0, 1, 1, 2]);
  });
  it("snapshot carries the level's comm range", () => {
    const w = world([{ x: 0, y: 0 }], () => {});
    expect(w.snapshot().commRange).toBe(w.level.config.comm.range);
  });
});

describe("determinism", () => {
  const runtime = new MockRuntime(MOCK_PROGRAMS);
  const runHash = (program: string, seed: number, lvl: LevelConfig) => {
    const w = new World({ level: { ...lvl, goal: undefined, maxTicks: 100_000 }, seed, runtime, source: `mock:${program}` });
    w.run(1000);
    return { hash: w.hashState(), tick: w.tick, outcome: w.outcome };
  };
  it("same seed -> same hash after 1000 ticks; different seeds differ (gather)", () => {
    const a = runHash("gather", 42, gatherLevel(50));
    const b = runHash("gather", 42, gatherLevel(50));
    const c = runHash("gather", 43, gatherLevel(50));
    expect(a.tick).toBe(1000);
    expect(a.outcome).toBeNull();
    expect(a.hash).toBe(b.hash);
    expect(c.hash).not.toBe(a.hash);
  });
  it("same seed -> same hash after 1000 ticks; different seeds differ (firefly)", () => {
    const a = runHash("firefly", 7, fireflyLevel(30));
    const b = runHash("firefly", 7, fireflyLevel(30));
    const c = runHash("firefly", 8, fireflyLevel(30));
    expect(a.hash).toBe(b.hash);
    expect(c.hash).not.toBe(a.hash);
  });
  it("same seed -> same crash for chaos", () => {
    const a = new World({ level: gatherLevel(40), seed: 3, runtime, source: "mock:chaos" });
    const b = new World({ level: gatherLevel(40), seed: 3, runtime, source: "mock:chaos" });
    expect(a.run(1000)).toEqual(b.run(1000));
    expect(a.outcome?.kind).toBe("crash");
    expect(a.hashState()).toBe(b.hashState());
  });
});

describe("errors end the run (onError: end, the default)", () => {
  const end = { onError: undefined } as Partial<LevelConfig>;
  it("defaults to end", () => {
    expect(normalizeLevel(level([], end)).onError).toBe("end");
    expect(() => normalizeLevel(level([], { onError: "explode" as never }))).toThrow(/onError must be "end", "skip" or "fry"/);
  });
  it("a runtime error ends the run as a crash naming the drone, its cell and the error; its move is dropped", () => {
    const w = world([{ x: 1, y: 1 }, { x: 5, y: 5 }], (api) => {
      api.move(1, 0);
      if (api.id() === 1) throw new Error("boom");
    }, end);
    const out = w.step();
    expect(out).toMatchObject({ kind: "crash", tick: 1, crashes: [{ tick: 1, drones: [1], cells: [{ x: 5, y: 5 }], reason: "error" }] });
    if (out?.kind !== "crash") return;
    expect(out.crashes[0]!.message).toMatch(/boom/);
    expect(w.pos(1)).toEqual([5, 5]); // the errored drone stayed put
    expect(w.pos(0)).toEqual([2, 1]); // the others' moves still apply this tick
    expect(w.step()).toBe(out);
    expect(w.tick).toBe(1);
    expect(w.snapshot().crash).toHaveLength(1);
  });
  it("errors are listed before collisions in the same tick", () => {
    const w = world([{ x: 1, y: 1 }, { x: 3, y: 1 }, { x: 8, y: 8 }], (api) => {
      if (api.id() === 2) throw new Error("bad");
      api.move(api.id() === 0 ? 1 : -1, 0);
    }, end);
    const out = w.step();
    expect(out?.kind === "crash" && out.crashes.map((c) => c.reason)).toEqual(["error", "contest"]);
  });
  it("a memory death ends the run", () => {
    const runtime = new MockRuntime({ p: { step() { throw new MockOutOfMemory(); } } });
    const w = new World({ level: level([{ x: 0, y: 0 }], end), seed: 1, runtime, source: "mock:p" });
    expect(w.step()).toMatchObject({ kind: "crash", crashes: [{ reason: "memory", drones: [0] }] });
    expect(w.inspect(0)!.vmState).toBe("dead");
  });
  it("going over the CPU budget is not a death: the run goes on", () => {
    const runtime = new MockRuntime({ p: { step() { throw new MockBudgetExceeded(); } } });
    const w = new World({ level: level([{ x: 0, y: 0 }], { ...end, maxTicks: 5 }), seed: 1, runtime, source: "mock:p" });
    expect(w.run(5)).toMatchObject({ kind: "timeout", tick: 5 });
    expect(w.inspect(0)!.alive).toBe(true);
  });
  it("legacy skip keeps running after an error", () => {
    const w = world([{ x: 1, y: 1 }], () => {
      throw new Error("boom");
    }, { maxTicks: 3 });
    expect(w.run(3)).toMatchObject({ kind: "timeout" });
  });
});
