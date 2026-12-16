// The drone JS subset through the worker protocol (spike, docs/jsvm-spike.md):
// load 1-1 with JS code in a SimHost, run to a breakpoint, step, read the call
// stack and locals, continue to the goal; and verify over the protocol.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { levelById } from "../levels/index";
import { loadJsRuntime } from "../jsvm/vm";
import { SimHost } from "./host";
import { type FromWorker, toWorker } from "./protocol";

const solution = readFileSync(new URL("../levels/js/solutions/first_light.js", import.meta.url), "utf8");

function env() {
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
    createRuntime: () => loadJsRuntime(),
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

const last = <T extends FromWorker["type"]>(out: FromWorker[], type: T) => out.filter((m) => m.type === type).at(-1) as Extract<FromWorker, { type: T }> | undefined;

describe("SimHost with the JS runtime", () => {
  it("1-1 in JS: breakpoint, step over, locals, continue to the goal", async () => {
    const level = levelById("first-light")!;
    const { env: e, out, advance } = env();
    const host = new SimHost(e);
    await host.handle(toWorker({ type: "setBreakpoints", lines: [11] })); // move(1, 0)
    await host.handle(toWorker({ type: "load", level: level.config, source: solution, test: level.tests[0]!, runtime: "js" }));
    expect(last(out, "ready")).toMatchObject({ runtime: "js", droneCount: 8, loadErrors: [] });
    await host.handle(toWorker({ type: "setSpeed", ticksPerSecond: 1000 }));
    await host.handle(toWorker({ type: "run" }));
    advance(2000);
    const p = last(out, "debugPaused")!.pause;
    expect(p).toMatchObject({ line: 11, reason: "breakpoint", depth: 1 });
    // the inspector shows the paused drone's frame and locals
    const ins = last(out, "inspectResult")!.drone!;
    expect(ins.id).toBe(p.droneId);
    expect(ins.callStack).toEqual([{ frame: 0, name: "step", what: "JS", line: 11 }]);
    const locals = Object.fromEntries(ins.locals!.map((l) => [l.name, l.value]));
    expect(Object.keys(locals)).toEqual(["me", "x", "y"]);
    expect((locals.me as { x: number }).x).toBeGreaterThan(locals.x as number);

    await host.handle(toWorker({ type: "setBreakpoints", lines: [] }));
    await host.handle(toWorker({ type: "debug", action: "stepInto" }));
    // move() is the last statement of the branch: stepping leaves step(), and the
    // debugger follows the drone to its first line next tick
    const p2 = last(out, "debugPaused")!.pause;
    expect(p2).toMatchObject({ droneId: p.droneId, line: 5, reason: "step", tick: p.tick + 1 });
    await host.handle(toWorker({ type: "debug", action: "stepOver" }));
    expect(last(out, "debugPaused")!.pause).toMatchObject({ line: 6, tick: p.tick + 1 });

    await host.handle(toWorker({ type: "debug", action: "continue" }));
    advance(5000);
    expect(last(out, "runEnded")!.outcome.kind).toBe("goal");
  });

  it("verify runs on the JS runtime when asked", async () => {
    const level = levelById("first-light")!;
    const { env: e, out } = env();
    const host = new SimHost(e);
    await host.handle(toWorker({ type: "verify", requestId: 1, level: level.config, source: solution, tests: level.tests, runtime: "js" }));
    expect(last(out, "verifyResult")!.report.passed).toBe(true);
  });
});
