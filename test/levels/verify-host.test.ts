// The "verify" protocol message on SimHost, with the real Lua VM.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { levelById } from "../../src/levels/index";
import { SimHost } from "../../src/worker/host";
import { type FromWorker, toWorker } from "../../src/worker/protocol";
import { loadLuaRuntime } from "../../src/vm/index";

describe("SimHost verify", () => {
  it("reports progress per seed, then the full report, without touching the live world", async () => {
    const posted: FromWorker[] = [];
    const host = new SimHost({
      post: (m) => posted.push(m),
      now: () => 0,
      setTimer: () => 0,
      clearTimer: () => {},
      createRuntime: () => loadLuaRuntime(),
    });
    const l = levelById("first-light")!;
    await host.handle(toWorker({ type: "load", level: l.config, source: l.starterCode, seed: 1, runtime: "lua" }));
    const before = posted.length;
    const source = readFileSync(new URL("../../src/levels/solutions/first_light.lua", import.meta.url), "utf8");
    await host.handle(toWorker({ type: "verify", requestId: 7, level: l.config, source, seeds: l.testSeeds }));
    const msgs = posted.slice(before);
    expect(msgs.map((m) => m.type)).toEqual([...l.testSeeds.map(() => "verifyProgress"), "verifyResult"]);
    const last = msgs.at(-1)!;
    if (last.type !== "verifyResult") throw new Error("expected verifyResult");
    expect(last.requestId).toBe(7);
    expect(last.report.passed).toBe(true);
    expect(last.report.scores?.ticks).toBe(18);
    // the live world is still at tick 0
    await host.handle(toWorker({ type: "step" }));
    const snap = posted.filter((m) => m.type === "snapshot").at(-1);
    expect(snap?.type === "snapshot" && snap.snapshot.tick).toBe(1);
  });

  it("turns an invalid level into an error message", async () => {
    const posted: FromWorker[] = [];
    const host = new SimHost({ post: (m) => posted.push(m), now: () => 0, setTimer: () => 0, clearTimer: () => {}, createRuntime: () => loadLuaRuntime() });
    const l = levelById("first-light")!;
    await host.handle(toWorker({ type: "verify", requestId: 1, level: { ...l.config, droneCount: 3 }, source: "", seeds: [1] }));
    expect(posted.map((m) => m.type)).toEqual(["error"]);
  });
});
