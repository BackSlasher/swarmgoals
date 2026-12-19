// Per-level API gating in the compiler (LevelConfig.api, src/engine/api.ts).

import { describe, expect, it } from "vitest";
import { CompileError, compileProgram } from "./compile";

/** Act 1 before 1-4: no neighbors, broadcast or random. */
const EARLY = ["id", "pos", "move", "stop", "light", "status", "log", "plan"];

/** `api` null: no list (every game built-in). */
function errorOf(src: string, api: readonly string[] | null = EARLY): CompileError {
  try {
    compileProgram(src, { api: api ?? undefined });
  } catch (e) {
    if (e instanceof CompileError) return e;
    throw e;
  }
  throw new Error(`expected a compile error for: ${src}`);
}

const loads = (src: string, api: readonly string[] | null = EARLY) => expect(() => compileProgram(src, { api: api ?? undefined })).not.toThrow();

describe("API gating", () => {
  it("a call to a gated API doesn't load, and says which level brings it", () => {
    const e = errorOf("function step() {\n  const r = random();\n}");
    expect(e.message).toBe("`random()` isn't available yet: it arrives in 1-7 Right of way");
    expect([e.line, e.column]).toEqual([2, 13]);
    expect(errorOf("function step() { for (const n of neighbors()) log(n); }").message).toBe("`neighbors()` isn't available yet: it arrives in 1-4 Head count");
    expect(errorOf("function step() { broadcast('n', 1); }").message).toBe("`broadcast()` isn't available yet: it arrives in 1-5 Count off");
  });

  it("an API that no Act 1 level brings: the drones don't have it", () => {
    expect(errorOf("function step() { light(1, 2, 3); }", ["id", "move"]).message).toBe("`light()` isn't available here: these drones don't have it");
  });

  it("any mention is an error: a reference, typeof, assignment, shorthand, spread call, nested function", () => {
    const want = "`random()` isn't available yet: it arrives in 1-7 Right of way";
    for (const src of [
      "const f = random;\nfunction step() {}",
      "function step() { if (typeof random === 'function') log(1); }",
      "function step() { random = 3; }",
      "function step() { const o = { random }; }",
      "function step() { random(...[]); }",
      "function step() { const g = () => () => random(); }",
      "function step() { log(random?.()); }",
    ]) {
      expect(errorOf(src).message, src).toBe(want);
    }
  });

  it("a gated name stays reserved: declaring it is an error that says why", () => {
    expect(errorOf("function random() { return 4; }\nfunction step() {}").message).toBe(
      "`random` is the name of a drone built-in (it arrives in 1-7 Right of way); pick another name, like `r` or `roll`",
    );
    expect(errorOf("function step() { const neighbors = []; }").message).toMatch(/^`neighbors` is the name of a drone built-in \(it arrives in 1-4 Head count\); pick another name/);
    expect(errorOf("function f(broadcast) {}\nfunction step() {}").message).toMatch(/^`broadcast` is the name of a drone built-in/);
  });

  it("Math.random points at random() only where the level has it", () => {
    expect(errorOf("function step() { Math.random(); }").message).toBe("`Math.random()` is not available, and neither is `random()` here: it arrives in 1-7 Right of way");
    expect(errorOf("function step() { Math.random(); }", null).message).toMatch(/use `random\(\)`/);
  });

  it("an unknown name's suggestion never offers a gated API", () => {
    // `randm` is a runtime ReferenceError; its "did you mean" must not name random() in a level without it
    const p = compileProgram("function step() { randm(); }", { api: EARLY });
    expect(JSON.stringify(p.main.consts.concat(...p.protos.map((f) => f.consts)))).not.toContain("random");
    const q = compileProgram("function step() { randm(); }");
    expect(JSON.stringify(q.protos.flatMap((f) => f.consts))).toContain("did you mean `random`?");
  });

  it("fields and strings named like a gated API are fine; so are language built-ins", () => {
    loads("const o = { random: 1, neighbors: [] };\nfunction step() { log(o.random, o.neighbors, 'broadcast'); const k = Object.keys(o); Math.floor(1); JSON.stringify(k); }");
    loads("function step() { if (typeof warp === 'undefined') log('no warp'); }"); // not a game API at all: plain JS
    loads("function warp() {}\nfunction step() { warp(); }");
  });

  it("without an api list every game built-in is there; with all of them listed the same", () => {
    const src = "function step() { const n = neighbors(); broadcast('k', random()); }";
    loads(src, null);
    loads(src, [...EARLY, "neighbors", "broadcast", "random"]);
    expect(() => compileProgram(src, { api: [] })).toThrow(CompileError);
  });

  it("the hint for a browser global points only at built-ins the level has (`fetch` and the radio)", () => {
    expect(errorOf("function step() { fetch('x'); }").message).toBe("`fetch` is not available: drones have no network");
    expect(errorOf("function step() { fetch('x'); }", [...EARLY, "neighbors"]).message).toBe("`fetch` is not available: drones have no network: use `neighbors()`");
    expect(errorOf("function step() { fetch('x'); }", null).message).toBe("`fetch` is not available: drones have no network: use `broadcast()` and `neighbors()`");
    expect(errorOf("function step() { console.log(1); }", ["id", "move"]).message).toBe("`console` is not available: drones have no console");
    expect(errorOf("function step() { console.log(1); }").message).toMatch(/use `log\(\.\.\.\)`/);
  });
});
