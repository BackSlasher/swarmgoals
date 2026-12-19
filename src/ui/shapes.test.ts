import { readFileSync } from "node:fs";
import { javascriptLanguage } from "@codemirror/lang-javascript";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import type { DroneValue } from "../engine/vm";
import { LEVELS } from "../levels";
import { NEIGHBOR_FIELDS } from "./apiDocs";
import { describeShape, fieldAt, mergeShapes, type Shape, type ShapeEnv, shapeBeforeDot, shapeOfValue } from "./shapes";

const stateOf = (doc: string) => EditorState.create({ doc, extensions: [javascriptLanguage] });

/** The shape before the dot marked by `|` (written right after the dot). */
function at(code: string, env: ShapeEnv = {}): Shape | null {
  const i = code.indexOf("|");
  return shapeBeforeDot(stateOf(code.slice(0, i) + code.slice(i + 1)), i, env);
}

/** The shape before the last dot in the `nth` (0-based) occurrence of `needle`. */
function inCode(code: string, needle: string, env: ShapeEnv = {}, nth = 0): Shape | null {
  let i = -1;
  for (let k = 0; k <= nth; k++) {
    i = code.indexOf(needle, i + 1);
    if (i < 0) throw new Error(`no ${needle} (#${nth}) in the code`);
  }
  return shapeBeforeDot(stateOf(code), i + needle.lastIndexOf(".") + 1, env);
}

const fields = (s: Shape | null) => (s?.kind === "object" ? Object.keys(s.fields) : s?.kind ?? null);
const NEIGHBOR = NEIGHBOR_FIELDS.map((f) => f.name);
// no api list (the sandbox): every built-in, so carrying() and a neighbour's `carrying` too
const NEIGHBOR_ALL = [...NEIGHBOR, "carrying"];

const level = (id: string) => LEVELS.find((l) => l.id === id)!;
const envOf = (id: string): ShapeEnv => ({ api: level(id).config.api, plan: level(id).config.plan });
const solution = (id: string) => readFileSync(new URL(`../levels/solutions/${id.replace(/-/g, "_")}.js`, import.meta.url), "utf8");

const ROWS: DroneValue = [
  { x: 1, y: 4, r: 255, g: 0, b: 0 },
  { x: 2, y: 5, r: 0, g: 255, b: 0 },
];

describe("shapes: built-ins", () => {
  it("a neighbour in a callback, a for-of loop and an index", () => {
    expect(fields(at("neighbors().map((n) => n.|"))).toEqual(NEIGHBOR_ALL);
    expect(fields(at("neighbors().map(n => n.|)"))).toEqual(NEIGHBOR_ALL);
    expect(fields(at("function step() {\n  for (const o of neighbors()) {\n    if (o.|\n  }\n}"))).toEqual(NEIGHBOR_ALL);
    expect(fields(at("const ns = neighbors();\nns[0].|"))).toEqual(NEIGHBOR_ALL);
    expect(fields(at("const ns = neighbors();\nconst f = ns.filter((n) => n.dist === 1);\nf.find((n) => n.dx === 1).|"))).toEqual(NEIGHBOR_ALL);
    expect(fields(at("neighbors().sort((a, b) => a.dist - b.|"))).toEqual(NEIGHBOR_ALL);
    expect(fields(at("neighbors().reduce((best, n) => n.|"))).toEqual(NEIGHBOR_ALL);
    expect(fields(at("neighbors().forEach((n, i) => i.|"))).toBe("number");
  });

  it("a sense() entry offers kind, dx and dy (and a shelf's name where there are shelves); only where the level has sense()", () => {
    expect(fields(at("sense().filter((s) => s.|", envOf("night-shift")))).toEqual(["kind", "dx", "dy"]);
    expect(fields(at("const seen = sense();\nfor (const e of seen) e.|", envOf("night-shift")))).toEqual(["kind", "dx", "dy"]);
    expect(fields(at("sense().filter((s) => s.|"))).toEqual(["kind", "dx", "dy", "name"]);
    expect(fields(at("neighbors()[0].|", envOf("night-shift")))).toEqual(NEIGHBOR_FIELDS.map((f) => f.name));
    expect(at("sense()[0].|", { api: ["id", "pos", "neighbors"] })?.kind).toBe("unknown");
  });

  it("the neighbour's docs are the reference's", () => {
    const s = at("neighbors()[0].|");
    expect(s?.kind === "object" && s.fields.dx!.doc).toContain("column offset");
  });

  it("arrays get array methods; neighbors() itself is an array", () => {
    expect(at("neighbors().|")?.kind).toBe("array");
    expect(at("const ns = neighbors(); ns.filter((n) => n.dist === 1).|")?.kind).toBe("array");
    expect(at("neighbors().map((n) => n.dx).|")).toEqual({ kind: "array", of: { kind: "number" } });
  });

  it("pos(): x and y, destructured or not", () => {
    expect(fields(at("pos().|"))).toEqual(["x", "y"]);
    expect(fields(at("const home = pos();\nhome.|"))).toEqual(["x", "y"]);
    expect(at("const { x, y } = pos();\nx.|")?.kind).toBe("number");
    expect(at("const [a, b] = pos();\nb.|")?.kind).toBe("number");
    expect(at("pos().x.|")?.kind).toBe("number");
  });

  it("n.data: the keys the code broadcasts, with what it sends", () => {
    const code = 'function step() {\n  broadcast("n", 3);\n  broadcast("want", { x: 1, y: 2 });\n  for (const n of neighbors()) n.data.|\n}';
    expect(fields(at(code))).toEqual(["n", "want"]);
    const s = at(code);
    expect(s?.kind === "object" && s.fields.want!.doc).toContain("n.data.want ?? null");
    expect(fields(at('broadcast("want", { x: 1, y: 2 });\nconst w = neighbors()[0].data.want ?? null;\nw.|'))).toEqual(["x", "y"]);
  });

  it("plan(): from the level's value", () => {
    expect(fields(at("plan()[id()].|", { plan: ROWS }))).toEqual(["x", "y", "r", "g", "b"]);
    expect(fields(at("const me = plan()[id()];\nme.|", { plan: ROWS }))).toEqual(["x", "y", "r", "g", "b"]);
    expect(fields(at("plan().|", { plan: { frames: [[{ x: 1 }]], hold: 3 } }))).toEqual(["frames", "hold"]);
    expect(fields(at("plan().frames[0][0].|", { plan: { frames: [[{ x: 1 }], [{ x: 2, r: 9 }]] } }))).toEqual(["x", "r"]);
    expect(at("plan().|", { plan: ROWS })?.kind).toBe("array");
    const s = at("plan()[0].|", { plan: ROWS });
    expect(s?.kind === "object" && s.fields.x!.doc).toBe("From the level's plan, e.g. 1");
  });

  it("follows the level's API: a missing built-in is unknown", () => {
    expect(at("neighbors()[0].|", { api: ["move", "pos"] })?.kind).toBe("unknown");
    expect(at("plan()[0].|", { api: ["move"], plan: ROWS })?.kind).toBe("unknown");
    expect(fields(at("pos().|", { api: ["move", "pos"] }))).toEqual(["x", "y"]);
    // without broadcast, n.data has no keys
    expect(fields(at('broadcast("k", 1);\nneighbors()[0].data.|', { api: ["neighbors"] }))).toEqual([]);
  });
});

describe("shapes: the player's own values", () => {
  it("object and array literals, spread, shorthand", () => {
    expect(fields(at("const p = { a: 1, b: [2] };\np.|"))).toEqual(["a", "b"]);
    expect(fields(at("const q = 1;\nconst p = { q, ...pos() };\np.|"))).toEqual(["q", "x", "y"]);
    expect(at("const xs = [1, 2];\nxs.|")?.kind).toBe("array");
    expect(at('const s = "hi";\ns.|')?.kind).toBe("string");
  });

  it("let x = null; later x = ...", () => {
    expect(fields(at("let left = null;\nfor (const o of neighbors()) left = o;\nleft.|"))).toEqual(NEIGHBOR_ALL);
  });

  it("a function's return value, and its parameters from its calls", () => {
    expect(fields(at("function f() { return { a: 1 }; }\nf().|"))).toEqual(["a"]);
    expect(fields(at("const f = () => ({ a: 1 });\nf().|"))).toEqual(["a"]);
    expect(fields(at("function g(p) { return p.| }\ng(pos());"))).toEqual(["x", "y"]);
    // a comparator passed by name
    expect(fields(at("const by = (a, b) => a.| - b.y;\nneighbors().sort(by);"))).toEqual(NEIGHBOR_ALL);
  });

  it("map's result: what the callback returns", () => {
    expect(fields(at("const ds = [1, 2].map((c, i) => ({ id: i, x: c }));\nds[0].|"))).toEqual(["id", "x"]);
  });

  it("scoping: the nearest declaration", () => {
    expect(fields(at("const a = { x: 1 };\nfunction f() {\n  const b = { y: 2 };\n  return b.|\n}"))).toEqual(["y"]);
    expect(fields(at("function f(n) { n.| }\nneighbors().map((n) => n.dx);"))).toBe("unknown");
  });

  it("unknowns stay unknown, and cycles end", () => {
    expect(at("foo.|")?.kind).toBe("unknown");
    expect(at("let a = null;\nlet b = null;\na = b;\nb = a;\na.|")?.kind).toBe("null");
    expect(at("function f(x) { return f(x); }\nf(1).|")?.kind).toBe("unknown");
    expect(at("x.y().|")?.kind).toBe("unknown");
  });

  it("no member expression: null", () => {
    expect(shapeBeforeDot(stateOf("1 + 2"), 3)).toBeNull();
  });
});

describe("shapes: helpers", () => {
  it("merges optimistically", () => {
    const a = shapeOfValue([{ x: 1 }, { y: "s" }, null]);
    expect(a.kind === "array" && fields(a.of)).toEqual(["x", "y"]);
    expect(mergeShapes({ kind: "number" }, { kind: "string" }).kind).toBe("unknown");
    expect(describeShape(shapeOfValue([{ x: 1, y: 2 }]))).toBe("array of {x, y}");
  });

  it("does not treat Object.prototype names as fields", () => {
    expect(at("pos().constructor.|")?.kind).toBe("unknown");
  });

  it("fieldAt: the doc of a field under the cursor", () => {
    const code = "for (const n of neighbors()) n.dx;";
    const f = fieldAt(stateOf(code), code.indexOf("dx") + 1);
    expect(f?.name).toBe("dx");
    expect(f?.field.doc).toContain("column offset");
    expect(fieldAt(stateOf("foo.bar"), 5)).toBeNull();
  });
});

// Every pattern in the reference solutions, with each level's own plan and API.
describe("shapes: the reference solutions", () => {
  const obj = (id: string, needle: string, nth = 0) => fields(inCode(solution(id), needle, envOf(id), nth));
  const row = (id: string) => Object.keys((level(id).config.plan as Record<string, DroneValue>[])[0]!);

  it("first light, crossing paths, out of the van, head count: plan rows", () => {
    for (const id of ["first-light", "crossing-paths", "out-of-the-van", "head-count"]) expect(obj(id, "me.x"), id).toEqual(row(id));
    expect(obj("head-count", "n.dx")).toEqual(NEIGHBOR);
  });

  it("count off: the nearest neighbour on the left, its data", () => {
    expect(obj("count-off", "o.dx")).toEqual(NEIGHBOR);
    expect(obj("count-off", "left.dx")).toEqual(NEIGHBOR);
    expect(obj("count-off", "left.data")).toEqual(NEIGHBOR);
    expect(obj("count-off", "left.data.n")).toEqual(["n"]);
    expect(obj("count-off", "me.r")).toEqual(row("count-off"));
    expect(inCode(solution("count-off"), "plan().length", envOf("count-off"), 1)?.kind).toBe("array"); // #0 is in a comment
  });

  it("centre stage: the palette and a neighbour's rank", () => {
    expect(obj("centre-stage", "plan().palette")).toEqual(Object.keys(level("centre-stage").config.plan as object));
    expect(obj("centre-stage", "c.r")).not.toBe("unknown");
    expect(obj("centre-stage", "n.dx")).toEqual(NEIGHBOR);
    expect(obj("centre-stage", "left.data")).toEqual(NEIGHBOR);
    expect(obj("centre-stage", "left.data.rank")).toEqual(["rank"]);
  });

  it("merge (id dibs): neighbours in a closure, the route's next cell", () => {
    expect(obj("dibs", "n.dx")).toEqual(NEIGHBOR);
    expect(obj("dibs", "c.x")).toEqual(["x", "y"]);
    expect(obj("dibs", "me.x")).toEqual(["x", "y"]);
  });

  it("on the beat and wake-up call: frames, slots, the helper's result", () => {
    for (const id of ["on-the-beat", "wake-up-call"]) {
      expect(obj(id, "plan().frames"), id).toContain("frames");
      expect(inCode(solution(id), "frames.length", envOf(id))?.kind, id).toBe("array");
      expect(obj(id, "s.x"), id).toEqual(expect.arrayContaining(["x", "y", "r", "g", "b"]));
      expect(obj(id, "s.y", 1), id).toEqual(expect.arrayContaining(["x", "y", "r", "g", "b"])); // const s = mySlot(x)
    }
    expect(obj("wake-up-call", "n.data.f")).toEqual(["f", "s"]);
  });

  it("the show must go on: the chain", () => {
    expect(obj("the-show-must-go-on", "c.x")).toEqual(expect.arrayContaining(["x", "y", "r", "g", "b"]));
    expect(obj("the-show-must-go-on", "n.data.slot")).toEqual(["slot"]);
  });

  it("musical chairs: the plan's pixels, the neighbours' flags", () => {
    expect(obj("musical-chairs", "p.x")).toEqual(expect.arrayContaining(["x", "y", "r", "g", "b"]));
    expect(obj("musical-chairs", "q.x")).toEqual(expect.arrayContaining(["x", "y", "r", "g", "b"]));
    expect(obj("musical-chairs", "n.data.parked")).toEqual(["parked"]);
  });

  it("encore: roster gossip, the faces, the target pixel", () => {
    expect(obj("encore", "home.x")).toEqual(["x", "y"]);
    expect(inCode(solution("encore"), "n.data.roster", envOf("encore"))?.kind).toBe("object");
    expect(obj("encore", "plan().faces", 1)).toContain("faces"); // #0 is in a comment
    expect(obj("encore", "target.x")).toEqual(expect.arrayContaining(["x", "y", "r", "g", "b"]));
    expect(inCode(solution("encore"), "plan().faces[drones.length].slice", envOf("encore"))?.kind).toBe("array");
  });
});
