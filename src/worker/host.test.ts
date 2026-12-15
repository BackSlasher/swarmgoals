import { describe, expect, it } from "vitest";
import { hex32 } from "../engine/hash";
import { gatherLevel, sandboxLevel } from "../engine/levels";
import { MOCK_PROGRAMS } from "../engine/mockprograms";
import { MockLuaRuntime } from "../engine/mockvm";
import { World } from "../engine/world";
import { SimHost } from "./host";
import { type FromWorker, PROTOCOL_VERSION, toWorker } from "./protocol";

/** Virtual clock + timer queue. `cost` ms of virtual time pass per now() call during pumps. */
function fakeEnv() {
  let t = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let nextId = 1;
  const out: FromWorker[] = [];
  const env = {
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
    createRuntime: async () => new MockLuaRuntime(MOCK_PROGRAMS),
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
  return { env, out, advance };
}

const snaps = (out: FromWorker[]) => out.filter((m): m is Extract<FromWorker, { type: "snapshot" }> => m.type === "snapshot");

describe("SimHost", () => {
  it("load -> ready + snapshot at tick 0; step advances exactly one tick", async () => {
    const { env, out } = fakeEnv();
    const host = new SimHost(env);
    await host.handle(toWorker({ type: "load", level: gatherLevel(20), source: "mock:gather", test: { name: "Test 1", seed: 3 }, runtime: "mock" }));
    expect(out[0]).toMatchObject({ v: PROTOCOL_VERSION, type: "ready", droneCount: 20, test: "Test 1", loadErrors: [] });
    expect(snaps(out).at(-1)!.snapshot.tick).toBe(0);
    await host.handle(toWorker({ type: "step" }));
    expect(snaps(out).at(-1)!.snapshot.tick).toBe(1);
    expect(snaps(out).at(-1)!.state).toBe("paused");
  });

  it("rejects other protocol versions", async () => {
    const { env, out } = fakeEnv();
    await new SimHost(env).handle({ v: 999, type: "run" } as never);
    expect(out[0]).toMatchObject({ type: "error" });
  });

  it("paces ticks by speed, throttles snapshots, and timing never changes results", async () => {
    const { env, out, advance } = fakeEnv();
    const host = new SimHost(env);
    const level = { ...gatherLevel(20), goal: undefined };
    await host.handle(toWorker({ type: "load", level, source: "mock:gather", test: { name: "Test 1", seed: 5 }, runtime: "mock" }));
    await host.handle(toWorker({ type: "setSpeed", ticksPerSecond: 20 }));
    await host.handle(toWorker({ type: "run" }));
    advance(1000);
    const tick1 = snaps(out).at(-1)!.snapshot.tick;
    expect(tick1).toBeGreaterThanOrEqual(19);
    expect(tick1).toBeLessThanOrEqual(21);
    await host.handle(toWorker({ type: "setSpeed", ticksPerSecond: 1000 }));
    out.length = 0;
    advance(1000);
    const s = snaps(out);
    expect(s.length).toBeLessThanOrEqual(1000 / 16 + 2); // ~one per frame, not one per tick
    expect(s.at(-1)!.snapshot.tick).toBeGreaterThan(900);
    await host.handle(toWorker({ type: "pause" }));
    const last = snaps(out).at(-1)!;
    const w = new World({ level, seed: 5, runtime: new MockLuaRuntime(MOCK_PROGRAMS), source: "mock:gather" });
    w.run(last.snapshot.tick);
    expect(hex32(w.hashState())).toBe(last.hash);
  });

  it("reports runEnded on a crash and refuses to run on; reset rebuilds tick 0", async () => {
    const { env, out, advance } = fakeEnv();
    const host = new SimHost(env);
    await host.handle(toWorker({ type: "load", level: sandboxLevel(30), source: "mock:chaos", test: { name: "Test 1", seed: 1 }, runtime: "mock" }));
    await host.handle(toWorker({ type: "setSpeed", ticksPerSecond: 500 }));
    await host.handle(toWorker({ type: "run" }));
    advance(5000);
    const ended = out.find((m) => m.type === "runEnded");
    expect(ended).toMatchObject({ type: "runEnded", outcome: { kind: "crash" } });
    expect(snaps(out).at(-1)!.state).toBe("ended");
    expect(snaps(out).at(-1)!.snapshot.crash!.length).toBeGreaterThan(0);
    await host.handle(toWorker({ type: "run" }));
    expect(out.at(-1)).toMatchObject({ type: "error" });
    await host.handle(toWorker({ type: "reset" }));
    expect(snaps(out).at(-1)!.snapshot.tick).toBe(0);
    expect(snaps(out).at(-1)!.state).toBe("idle");
  });

  it("inspect returns drone details", async () => {
    const { env, out } = fakeEnv();
    const host = new SimHost(env);
    await host.handle(toWorker({ type: "load", level: gatherLevel(20), source: "mock:gather", test: { name: "Test 1", seed: 3 }, runtime: "mock" }));
    await host.handle(toWorker({ type: "step" }));
    await host.handle(toWorker({ type: "inspect", droneId: 4 }));
    const r = out.at(-1);
    expect(r).toMatchObject({ type: "inspectResult", drone: { id: 4, globals: { t: 1 } } });
  });

  it("reports level errors and unknown mock programs", async () => {
    const { env, out } = fakeEnv();
    const host = new SimHost(env);
    await host.handle(toWorker({ type: "load", level: { ...gatherLevel(5), comm: { range: 1, latency: 1 } }, source: "mock:gather", test: { name: "Test 1", seed: 1 }, runtime: "mock" }));
    expect(out.at(-1)).toMatchObject({ type: "error" });
    await host.handle(toWorker({ type: "load", level: gatherLevel(5), source: "mock:nope", test: { name: "Test 1", seed: 1 }, runtime: "mock" }));
    expect(out.find((m) => m.type === "ready")).toMatchObject({ loadErrors: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }] });
  });
});
