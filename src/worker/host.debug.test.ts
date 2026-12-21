// SimHost debugger and rewind commands (M2), with the mock and the JS runtime.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hex32 } from "../engine/hash";
import { gatherLevel } from "../engine/levels";
import { MOCK_PROGRAMS } from "../engine/mockprograms";
import { MockRuntime } from "../engine/mockvm";
import { World } from "../engine/world";
import { levelById } from "../levels/index";
import { createJsRuntime } from "./jsRuntime";
import { applyTestCase } from "../engine/testcase";
import { SimHost } from "./host";
import { type FromWorker, type RuntimeKind, toWorker } from "./protocol";

const gather = readFileSync(new URL("../../scripts/gather.js", import.meta.url), "utf8");

function env(kind: RuntimeKind) {
  let t = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let nextId = 1;
  const out: FromWorker[] = [];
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
    createRuntime: async () => (kind === "mock" ? new MockRuntime(MOCK_PROGRAMS) : createJsRuntime()),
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
  const runtime = kind === "mock" ? new MockRuntime(MOCK_PROGRAMS) : createJsRuntime();
  const w = new World({ level: level(), seed: 4, runtime, source });
  w.run(ticks);
  const h = hex32(w.hashState());
  w.dispose();
  return h;
}

describe("SimHost debugger", () => {
  it("breaks mid-tick at a breakpoint, steps, continues, and ends where a straight run does", async () => {
    const { env: e, out, advance } = env("js");
    const host = new SimHost(e);
    await host.handle(toWorker({ type: "setBreakpoints", lines: [137] })); // gather.js: move(...)
    await host.handle(toWorker({ type: "load", level: level(), source: gather, test: { name: "Test 1", seed: 4 }, runtime: "js" }));
    await host.handle(toWorker({ type: "setSpeed", ticksPerSecond: 1000 }));
    await host.handle(toWorker({ type: "run" }));
    advance(2000);
    const p = last(out, "debugPaused")!;
    expect(p.pause).toMatchObject({ line: 137, reason: "breakpoint", depth: 1 });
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
    expect(last(out, "debugPaused")!.pause).toMatchObject({ line: 138, droneId: p.pause.droneId, reason: "step" });
    await host.handle(toWorker({ type: "debug", action: "stepInto" })); // the last statement: leaves step(), next tick, same drone
    expect(last(out, "debugPaused")!.pause).toMatchObject({ line: 31, droneId: p.pause.droneId, tick: p.pause.tick + 1 });
    await host.handle(toWorker({ type: "debug", action: "stepOut" })); // leaves step() again: the tick after
    expect(last(out, "debugPaused")!.pause).toMatchObject({ line: 31, droneId: p.pause.droneId, tick: p.pause.tick + 2 });

    await host.handle(toWorker({ type: "debug", action: "continue" }));
    expect(lastSnap(out).state).toBe("running");
    advance(50);
    await host.handle(toWorker({ type: "pause" }));
    const s = lastSnap(out);
    expect(s.state).toBe("paused");
    expect(s.hash).toBe(await freshHash("js", gather, s.snapshot.tick));
  });

  it("step into from a tick boundary pauses the chosen drone at its first line", async () => {
    const { env: e, out } = env("js");
    const host = new SimHost(e);
    await host.handle(toWorker({ type: "load", level: level(), source: gather, test: { name: "Test 1", seed: 4 }, runtime: "js" }));
    await host.handle(toWorker({ type: "debug", action: "stepInto", droneId: 7 }));
    expect(last(out, "debugPaused")!.pause).toMatchObject({ tick: 1, droneId: 7, line: 31 });
    await host.handle(toWorker({ type: "step" })); // Step 1 tick finishes the paused tick
    expect(lastSnap(out)).toMatchObject({ state: "paused", snapshot: { tick: 1 } });
    // the same again in tick 2 (a stale resume flag must not skip the first line)
    await host.handle(toWorker({ type: "debug", action: "stepInto", droneId: 7 }));
    expect(last(out, "debugPaused")!.pause).toMatchObject({ tick: 2, droneId: 7, line: 31 });
    await host.handle(toWorker({ type: "step" }));
    expect(lastSnap(out)).toMatchObject({ state: "paused", snapshot: { tick: 2 } });
    expect(lastSnap(out).hash).toBe(await freshHash("js", gather, 2));
  });
});

describe("SimHost eval and watches", () => {
  it("evaluates as the paused drone, fills watches at each pause, and never changes the run", async () => {
    const run = async (withEval: boolean) => {
      const { env: e, out } = env("js");
      const host = new SimHost(e);
      await host.handle(toWorker({ type: "setBreakpoints", lines: [137] })); // gather.js: move(...)
      if (withEval) await host.handle(toWorker({ type: "setWatches", exprs: ["[x, y]", "nb.length", "move(1, 0)", "hop++"] }));
      await host.handle(toWorker({ type: "load", level: level(), source: gather, test: { name: "Test 1", seed: 4 }, runtime: "js" }));
      await host.handle(toWorker({ type: "debug", action: "stepInto", droneId: 0 }));
      await host.handle(toWorker({ type: "debug", action: "continue" }));
      const pauses: string[] = [];
      for (let k = 0; k < 30 && last(out, "debugPaused"); k++) {
        const p = last(out, "debugPaused")!.pause;
        const ins = last(out, "inspectResult")!.drone!;
        pauses.push(`${p.tick}:${p.droneId}:${lastSnap(out).hash}:${JSON.stringify(ins.globals)}:${ins.memoryUsed}`);
        if (withEval && p.line === 137) {
          expect(ins.watches!.map((w) => w.expr)).toEqual(["[x, y]", "nb.length", "move(1, 0)", "hop++"]);
          expect(ins.watches![0]!.result).toEqual({ ok: true, value: [ins.x, ins.y] });
          expect(ins.watches![2]!.result).toEqual({ ok: false, error: "eval is read-only: move() changes the world" });
          for (const expr of ["w", "occupied(w.x, w.y)", "random()", "neighbors()", "status('x')"]) await host.handle(toWorker({ type: "eval", requestId: k, droneId: p.droneId, expr }));
          expect(last(out, "evalResult")).toMatchObject({ requestId: k, droneId: p.droneId, expr: "status('x')", result: { ok: false } });
        } else if (!withEval) expect(ins.watches).toBeUndefined();
        await host.handle(toWorker({ type: "debug", action: "continue" }));
      }
      await host.handle(toWorker({ type: "setBreakpoints", lines: [] }));
      for (let k = 0; k < 5; k++) await host.handle(toWorker({ type: "step" }));
      return { pauses, hash: lastSnap(out).hash, tick: lastSnap(out).snapshot.tick };
    };
    const plain = await run(false);
    const evald = await run(true);
    expect(plain.pauses.length).toBe(30);
    expect(evald).toEqual(plain);
    expect(evald.hash).toBe(await freshHash("js", gather, evald.tick));
  });
});

describe("SimHost setup phase (top-level code)", () => {
  const gatherLine = (text: string) => gather.split("\n").findIndex((l) => l.includes(text)) + 1;

  it("load runs setup at once: top-level variables are set, nothing pauses", async () => {
    const { env: e, out } = env("js");
    const host = new SimHost(e);
    await host.handle(toWorker({ type: "inspect", droneId: 3 }));
    await host.handle(toWorker({ type: "load", level: level(), source: gather, test: { name: "Test 1", seed: 4 }, runtime: "js" }));
    expect(lastSnap(out)).toMatchObject({ state: "idle", snapshot: { tick: 0 } });
    expect(lastSnap(out).hash).toBe(await freshHash("js", gather, 0));
    expect(last(out, "inspectResult")!.drone!.globals).toMatchObject({ t: 0, lead: 3, hop: 0 });
    expect(last(out, "debugPaused")).toBeUndefined();
  });

  it("a top-level breakpoint leaves the reset paused in setup, drone by drone; continue then runs on", async () => {
    const { env: e, out, advance } = env("js");
    const host = new SimHost(e);
    const line = gatherLine("lead = id();"); // in init(), part of setup
    await host.handle(toWorker({ type: "setBreakpoints", lines: [line] }));
    await host.handle(toWorker({ type: "load", level: level(), source: gather, test: { name: "Test 1", seed: 4 }, runtime: "js" }));
    expect(last(out, "ready")).toMatchObject({ loadErrors: [] });
    expect(lastSnap(out)).toMatchObject({ state: "break", snapshot: { tick: 0 } });
    expect(last(out, "debugPaused")!.pause).toMatchObject({ tick: 0, droneId: 0, line, depth: 1, reason: "breakpoint" });
    const ins = last(out, "inspectResult")!.drone!;
    expect(ins.callStack).toEqual([{ frame: 0, name: "init", what: "JS", line }]); // the VM calls init() after the top level
    await host.handle(toWorker({ type: "debug", action: "continue" }));
    expect(last(out, "debugPaused")!.pause).toMatchObject({ tick: 0, droneId: 1, line });
    await host.handle(toWorker({ type: "setBreakpoints", lines: [] }));
    await host.handle(toWorker({ type: "setSpeed", ticksPerSecond: 1000 }));
    await host.handle(toWorker({ type: "debug", action: "continue" }));
    expect(lastSnap(out).state).toBe("running");
    advance(30);
    await host.handle(toWorker({ type: "pause" }));
    const s = lastSnap(out);
    expect(s.snapshot.tick).toBeGreaterThan(0);
    expect(s.hash).toBe(await freshHash("js", gather, s.snapshot.tick));
    // rewinding to 0 lands after setup, as a straight run's tick 0
    await host.handle(toWorker({ type: "rewind", tick: 0 }));
    expect(lastSnap(out).hash).toBe(await freshHash("js", gather, 0));
  });

  it("a top-level runtime error found after a setup pause is reported as setupErrors", async () => {
    const { env: e, out } = env("js");
    const host = new SimHost(e);
    const source = "const a = 1;\nconst b = null.x;\nfunction step() {}\n";
    await host.handle(toWorker({ type: "setBreakpoints", lines: [1] }));
    await host.handle(toWorker({ type: "load", level: level(), source, test: { name: "Test 1", seed: 4 }, runtime: "js" }));
    expect(last(out, "ready")).toMatchObject({ loadErrors: [] });
    await host.handle(toWorker({ type: "setBreakpoints", lines: [] }));
    await host.handle(toWorker({ type: "step" }));
    const errs = last(out, "setupErrors")!.loadErrors;
    expect(errs).toHaveLength(20);
    expect(errs[0]!.message).toMatch(/^drone:2: /);
    // without the breakpoint, "ready" carries them as before
    await host.handle(toWorker({ type: "load", level: level(), source, test: { name: "Test 1", seed: 4 }, runtime: "js" }));
    expect(last(out, "ready")!.loadErrors).toEqual(errs);
  });
});

describe("SimHost rewind", () => {
  for (const kind of ["mock", "js"] as const) {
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
      // fast-forward without rebuilding: runs on from 20.
      await host.handle(toWorker({ type: "rewind", tick: 30 }));
      // JS restores the checkpoint at 25 (taken on the way to 40) and re-simulates 5 ticks;
      // the mock runtime has no checkpoints and runs on from 20
      expect(last(out, "rewound")).toMatchObject(kind === "js" ? { tick: 30, fromTick: 20, resimulated: 5, checkpointTick: 25 } : { tick: 30, fromTick: 20, resimulated: 10, checkpointTick: null });
      expect(lastSnap(out).hash).toBe(await freshHash(kind, source, 30));
    });
  }

  it("rewinding from a mid-tick break restarts that tick", async () => {
    const { env: e, out } = env("js");
    const host = new SimHost(e);
    await host.handle(toWorker({ type: "load", level: level(), source: gather, test: { name: "Test 1", seed: 4 }, runtime: "js" }));
    for (let k = 0; k < 5; k++) await host.handle(toWorker({ type: "step" }));
    await host.handle(toWorker({ type: "setBreakpoints", lines: [31] }));
    await host.handle(toWorker({ type: "step" }));
    expect(lastSnap(out).state).toBe("break");
    await host.handle(toWorker({ type: "debug", action: "stepOver" }));
    await host.handle(toWorker({ type: "rewind", tick: 5 }));
    expect(lastSnap(out)).toMatchObject({ state: "paused", snapshot: { tick: 5 } });
    expect(lastSnap(out).hash).toBe(await freshHash("js", gather, 5));
    // breakpoints survive the rewind
    await host.handle(toWorker({ type: "step" }));
    expect(last(out, "debugPaused")!.pause).toMatchObject({ tick: 6, droneId: 0, line: 31 });
  });
});

describe("SimHost rewind on an Act 1 sequence level", () => {
  // On the beat: a shuffled pad. Wake-up call: one drone boots at tick 91, so rewinds cross its boot.
  it.each([
    ["on-the-beat", "on_the_beat.js", 1],
    ["wake-up-call", "wake_up_call.js", 4],
  ] as const)("%s with the reference solution: rewinding to T equals a fresh run to T, goal state included", async (id, file, testIndex) => {
    const beat = levelById(id)!;
    const solution = readFileSync(new URL(`../levels/solutions/${file}`, import.meta.url), "utf8");
    const test = beat.tests[testIndex]!;
    const { level: testLevel, seed } = applyTestCase(beat.config, test);
    const { env: e, out } = env("js");
    const host = new SimHost(e);
    await host.handle(toWorker({ type: "load", level: beat.config, source: solution, test, runtime: "js" }));
    await host.handle(toWorker({ type: "setSpeed", ticksPerSecond: 1000 }));
    for (let k = 0; k < 260 && lastSnap(out).state !== "ended"; k++) await host.handle(toWorker({ type: "step" }));
    const reached = lastSnap(out).snapshot.tick;
    expect(lastSnap(out).snapshot.goal.checkpoint).toBeGreaterThanOrEqual(2);
    expect(reached).toBeGreaterThan(40);
    for (const T of [reached - 1, 40, 0, reached - 7, Math.floor(reached / 2), reached]) {
      await host.handle(toWorker({ type: "rewind", tick: T }));
      const s = lastSnap(out);
      const w = new World({ level: testLevel, seed, runtime: createJsRuntime(), source: solution });
      w.run(T);
      expect(s.snapshot.tick).toBe(T);
      expect(s.hash).toBe(hex32(w.hashState()));
      expect(s.snapshot.goal).toEqual(w.goalState());
      expect(s.snapshot.stats).toEqual(w.snapshot().stats);
      expect(s.snapshot.drones).toEqual(w.snapshot().drones); // booting flags included
      w.dispose();
    }
    if (id === "wake-up-call") {
      await host.handle(toWorker({ type: "rewind", tick: 40 }));
      expect(lastSnap(out).snapshot.drones.filter((d) => d.booting).length).toBe(1); // still asleep at tick 40
    }
  });
});
