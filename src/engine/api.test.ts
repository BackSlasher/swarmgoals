import { describe, expect, it } from "vitest";
import { NATIVES } from "../jsvm/builtins";
import { createJsRuntime } from "../worker/jsRuntime";
import { API_ARRIVES, apiMissingMessage, GAME_API } from "./api";
import { LevelError, normalizeLevel } from "./level";
import { gatherLevel } from "./levels";
import { World } from "./world";

describe("level API gating (LevelConfig.api)", () => {
  it("GAME_API is exactly the VM's drone built-ins (host natives)", () => {
    expect([...GAME_API].sort()).toEqual(NATIVES.filter((d) => d.host).map((d) => d.name).sort());
  });

  it("validation names the field", () => {
    const bad: [unknown, RegExp][] = [
      ["id", /^api must be an array/],
      [["id", "lift"], /^api\[1\]: "lift" is not a game built-in/],
      [["id", 3], /^api\[1\]: 3 is not a game built-in/],
      [["Math"], /^api\[0\]: "Math" is not a game built-in/],
      [["pos", "pos"], /^api\[1\]: "pos" is listed twice/],
    ];
    for (const [api, re] of bad) {
      expect(() => normalizeLevel({ ...gatherLevel(4), api: api as string[] })).toThrow(LevelError);
      expect(() => normalizeLevel({ ...gatherLevel(4), api: api as string[] })).toThrow(re);
    }
    expect(() => normalizeLevel({ ...gatherLevel(4), api: ["id", "pos", "move"] })).not.toThrow();
    expect(() => normalizeLevel({ ...gatherLevel(4), api: [] })).not.toThrow();
  });

  it("says which Act 1 level brings an API, or that the drones don't have it", () => {
    expect(apiMissingMessage("random")).toBe("`random()` isn't available yet: it arrives in 1-7 Right of way");
    expect(apiMissingMessage("neighbors")).toBe("`neighbors()` isn't available yet: it arrives in 1-4 Head count");
    expect(apiMissingMessage("broadcast")).toBe("`broadcast()` isn't available yet: it arrives in 1-5 Count off");
    expect(apiMissingMessage("light")).toBe("`light()` isn't available here: these drones don't have it");
    for (const k of Object.keys(API_ARRIVES)) expect(GAME_API as readonly string[]).toContain(k);
  });

  it("a world whose level lacks an API reports the load error for every drone", () => {
    const level = { ...gatherLevel(3), api: ["id", "pos", "move", "stop", "light", "status", "log", "plan"] };
    const src = "function step() { if (random() < 0.5) move(1, 0); }";
    const w = new World({ level, seed: 1, runtime: createJsRuntime(), source: src });
    const errs = w.loadErrors();
    expect(errs.length).toBeGreaterThan(0);
    expect(errs[0]!.message).toContain("`random()` isn't available yet: it arrives in 1-7 Right of way");
    w.dispose();
    // the same source in a level with random() loads (one runtime: the compiled-program cache is per api)
    const rt = createJsRuntime();
    const a = new World({ level, seed: 1, runtime: rt, source: src });
    const b = new World({ level: gatherLevel(3), seed: 1, runtime: rt, source: src });
    expect(a.loadErrors().length).toBeGreaterThan(0);
    expect(b.loadErrors()).toEqual([]);
    a.dispose();
    b.dispose();
  });
});
