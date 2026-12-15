// SimHost debugger and rewind commands (M2), with the mock and the real Lua runtime.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hex32 } from "../engine/hash";
import { gatherLevel } from "../engine/levels";
import { MOCK_PROGRAMS } from "../engine/mockprograms";
import { MockLuaRuntime } from "../engine/mockvm";
import { World } from "../engine/world";
import { levelById } from "../levels/index";
import { loadLuaRuntime } from "../vm/index";
import type { LuaRuntime } from "../vm/types";
import { applyTestCase } from "../engine/testcase";
import { SimHost } from "./host";
import { type FromWorker, type RuntimeKind, toWorker } from "./protocol";

const gather = readFileSync(new URL("../../scripts/gather.lua", import.meta.url), "utf8");

function env(kind: RuntimeKind) {
  let t = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let nextId = 1;
  const out: FromWorker[] = [];
  let lua: Promise<LuaRuntime> | null = null;
  const e = {
    post: (m: FromWorker) => out.push(m),
    now: () => t,
    setTimer: (fn: () => void, ms: number) => {
      const id = nextId++;
      timers.push({ at: t + ms, fn, id });
      return id;
    },
    clearTimer: (h: unknown) => {
      const i = timers.findIndex((x) => x.id === h);
      if (i >= 0) timers.splice(i, 1);
    },
    createRuntime: async () => (kind === "mock" ? new MockLuaRuntime(MOCK_PROGRAMS) : (lua ??= loadLuaRuntime())),
  };
  const advance = (ms: number) => {
    const end = t + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at || a.id - b.id);
      const next = timers[0];
      if (!next || next.at > end) break;
      timers.shift();
      t = Math.max(t, next.at);
      next.fn();
    }
    t = end;
  };
  return { env: e, out, advance };
}

type Snap = Extract<FromWorker, { type: "snapshot" }>;
const level = () => ({ ...gatherLevel(20), goal: undefined });
const lastSnap = (out: FromWorker[]) => out.filter((m): m is Snap => m.type === "snapshot").at(-1)!;
const last = <T extends FromWorker["type"]>(out: FromWorker[], type: T) => out.filter((m) => m.type === type).at(-1) as Extract<FromWorker, { type: T }> | undefined;

async function freshHash(kind: RuntimeKind, source: string, ticks: number): Promise<string> {
  const runtime = kind === "mock" ? new MockLuaRuntime(MOCK_PROGRAMS) : await loadLuaRuntime();
  const w = new World({ level: level(), seed: 4, runtime, source });
  w.run(ticks);
  const h = hex32(w.hashState());
  w.dispose();
  return h;
}

describe("SimHost debugger", () => {
  it("breaks mid-tick at a breakpoint, steps, continues, and ends where a straight run does", async () => {
    const { env: e, out, advance } = env("lua");
    const host = new SimHost(e);
    await host.handle(toWorker({ type: "setBreakpoints", lines: [131] })); // gather.lua: move(...)
    await host.handle(toWorker({ type: "load", level: level(), source: gather, test: { name: "Test 1", seed: 4 }, runtime: "lua" }));
    await host.handle(toWorker({ type: "setSpeed", ticksPerSecond: 1000 }));
    await host.handle(toWorker({ type: "run" }));
    advance(2000);
    const p = last(out, "debugPaused")!;
    expect(p.pause).toMatchObject({ line: 131, reason: "breakpoint", depth: 1 });
    expect(lastSnap(out).state).toBe("break");
    expect(lastSnap(out).snapshot.tick).toBe(p.pause.tick - 1);
    // the inspector follows the paused drone and shows its locals
    const ins = last(out, "inspectResult")!.drone!;
    expect(ins.id).toBe(p.pause.droneId);
    expect(ins.locals!.map((l) => l.name)).toEqual(expect.arrayContaining(["x", "y", "me", "nb", "w"]));
    // no ticks run while in break
    advance(1000);
    expect(lastSnap(out).state).toBe("break");

    // a breakpoint hit by another drone would cancel a step (as in Visual Studio); clear it
    await host.handle(toWorker({ type: "setBreakpoints", lines: [] }));
    await host.handle(toWorker({ type: "debug", action: "stepOver" }));
    expect(last(out, "debugPaused")!.pause).toMatchObject({ line: 132, droneId: p.pause.droneId, reason: "step" });
    await host.handle(toWorker({ type: "debug", action: "stepInto" }));
    expect(last(out, "debugPaused")!.pause.line).toBe(135);
    await host.handle(toWorker({ type: "debug", action: "stepOut" })); // leaves step(): next tick, same drone
    expect(last(out, "debugPaused")!.pause).toMatchObject({ line: 34, droneId: p.pause.droneId, tick: p.pause.tick + 1 });

    await host.handle(toWorker({ type: "debug", action: "continue" }));
    expect(lastSnap(out).state).toBe("running");
    advance(50);
    await host.handle(toWorker({ type: "pause" }));
    const s = lastSnap(out);
    expect(s.state).toBe("paused");
    expect(s.hash).toBe(await freshHash("lua", gather, s.snapshot.tick));
  });

  it("step into from a tick boundary pauses the chosen drone at its first line", async () => {
    const { env: e, out } = env("lua");
    const host = new SimHost(e);
    await host.handle(toWorker({ type: "load", level: level(), source: gather, test: { name: "Test 1", seed: 4 }, runtime: "lua" }));
    await host.handle(toWorker({ type: "debug", action: "stepInto", droneId: 7 }));
    expect(last(out, "debugPaused")!.pause).toMatchObject({ tick: 1, droneId: 7, line: 34 });
    await host.handle(toWorker({ type: "step" })); // Step 1 tick finishes the paused tick
    expect(lastSnap(out)).toMatchObject({ state: "paused", snapshot: { tick: 1 } });
  });
});

describe("SimHost rewind", () => {
  for (const kind of ["mock", "lua"] as const) {
    it(`rewinding to tick T gives the same state as a fresh run to T (${kind})`, async () => {
      const source = kind === "mock" ? "mock:gather" : gather;
      const { env: e, out } = env(kind);
      const host = new SimHost(e);
      await host.handle(toWorker({ type: "load", level: level(), source, test: { name: "Test 1", seed: 4 }, runtime: kind }));
      for (let k = 0; k < 40; k++) await host.handle(toWorker({ type: "step" }));
      expect(lastSnap(out).snapshot.tick).toBe(40);
      for (const T of [25, 0, 39, 39, 12]) {
        await host.handle(toWorker({ type: "rewind", tick: T }));
        expect(last(out, "rewound")).toMatchObject({ tick: T });
        expect(lastSnap(out).snapshot.tick).toBe(T);
        expect(lastSnap(out).hash).toBe(await freshHash(kind, source, T));
      }
      // forward again from a rewound state matches too
      for (let k = 0; k < 8; k++) await host.handle(toWorker({ type: "step" }));
      expect(lastSnap(out).hash).toBe(await freshHash(kind, source, 20));
      // fast-forward without rebuilding
      await host.handle(toWorker({ type: "rewind", tick: 30 }));
      // mock: runs on from 20; lua: restores the checkpoint at 25 (taken on the way to 40)
      expect(last(out, "rewound")).toMatchObject(kind === "mock" ? { tick: 30, fromTick: 20, resimulated: 10, checkpointTick: null } : { tick: 30, fromTick: 20, resimulated: 5, checkpointTick: 25 });
      expect(lastSnap(out).hash).toBe(await freshHash(kind, source, 30));
    });
  }

  it("lua: rewinds restore checkpoints, so address-dependent scripts rewind exactly", async () => {
    // pairs() order over table keys depends on heap addresses; a rebuilt World in a
    // reused heap would not reproduce it, a restored checkpoint does.
    const src = [
      "function step()",
      "  local set, order = {}, {}",
      "  for i = 1, 12 do set[{n = i}] = i end",
      "  for _, v in pairs(set) do order[#order + 1] = v end",
      "  log(table.concat(order, ','))",
      "  junk = {}",
      "end",
    ].join("\n");
    const { env: e, out } = env("lua");
    const host = new SimHost(e);
    await host.handle(toWorker({ type: "load", level: level(), source: src, test: { name: "Test 1", seed: 4 }, runtime: "lua" }));
    const seen = new Map<number, { hash: string; log: string[] }>();
    await host.handle(toWorker({ type: "inspect", droneId: 3 }));
    for (let k = 0; k < 60; k++) {
      await host.handle(toWorker({ type: "step" }));
      const tick = lastSnap(out).snapshot.tick;
      seen.set(tick, { hash: lastSnap(out).hash, log: last(out, "inspectResult")!.drone!.log.map((l) => l.text) });
    }
    expect(new Set(seen.get(60)!.log).size).toBeGreaterThan(1);
    for (const T of [7, 33, 50, 26, 60, 1]) {
      await host.handle(toWorker({ type: "rewind", tick: T }));
      const r = last(out, "rewound")!;
      expect(r.checkpointTick).toBe(Math.floor(T / 25) * 25);
      expect(r.resimulated).toBe(T % 25);
      expect(lastSnap(out).hash).toBe(seen.get(T)!.hash);
      expect(last(out, "inspectResult")!.drone!.log.map((l) => l.text)).toEqual(seen.get(T)!.log);
    }
  });

  it("rewinding from a mid-tick break restarts that tick", async () => {
    const { env: e, out } = env("lua");
    const host = new SimHost(e);
    await host.handle(toWorker({ type: "load", level: level(), source: gather, test: { name: "Test 1", seed: 4 }, runtime: "lua" }));
    for (let k = 0; k < 5; k++) await host.handle(toWorker({ type: "step" }));
    await host.handle(toWorker({ type: "setBreakpoints", lines: [34] }));
    await host.handle(toWorker({ type: "step" }));
    expect(lastSnap(out).state).toBe("break");
    await host.handle(toWorker({ type: "debug", action: "stepOver" }));
    await host.handle(toWorker({ type: "rewind", tick: 5 }));
    expect(lastSnap(out)).toMatchObject({ state: "paused", snapshot: { tick: 5 } });
    expect(lastSnap(out).hash).toBe(await freshHash("lua", gather, 5));
    // breakpoints survive the rewind
    await host.handle(toWorker({ type: "step" }));
    expect(last(out, "debugPaused")!.pause).toMatchObject({ tick: 6, droneId: 1, line: 34 });
  });
});

describe("SimHost rewind on an Act 1 sequence level", () => {
  it("on-the-beat with the reference solution: rewinding to T equals a fresh run to T, goal state included", async () => {
    const beat = levelById("on-the-beat")!;
    const solution = readFileSync(new URL("../levels/solutions/on_the_beat.lua", import.meta.url), "utf8");
    const test = beat.tests[1]!; // a shuffled pad
    const { level: testLevel, seed } = applyTestCase(beat.config, test);
    const { env: e, out } = env("lua");
    const host = new SimHost(e);
    await host.handle(toWorker({ type: "load", level: beat.config, source: solution, test, runtime: "lua" }));
    await host.handle(toWorker({ type: "setSpeed", ticksPerSecond: 1000 }));
    for (let k = 0; k < 260 && lastSnap(out).state !== "ended"; k++) await host.handle(toWorker({ type: "step" }));
    const reached = lastSnap(out).snapshot.tick;
    expect(lastSnap(out).snapshot.goal.checkpoint).toBeGreaterThanOrEqual(2);
    expect(reached).toBeGreaterThan(40);
    for (const T of [reached - 1, 40, 0, reached - 7, Math.floor(reached / 2), reached]) {
      await host.handle(toWorker({ type: "rewind", tick: T }));
      const s = lastSnap(out);
      const w = new World({ level: testLevel, seed, runtime: await loadLuaRuntime(), source: solution });
      w.run(T);
      expect(s.snapshot.tick).toBe(T);
      expect(s.hash).toBe(hex32(w.hashState()));
      expect(s.snapshot.goal).toEqual(w.goalState());
      expect(s.snapshot.stats).toEqual(w.snapshot().stats);
      w.dispose();
    }
  });
});
