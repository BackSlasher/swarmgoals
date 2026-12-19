import { describe, expect, it } from "vitest";
import { NATIVES } from "../jsvm/builtins";
import { API_DOCS, apiDoc, apiDocsFor, apiDocText, apiNameAt, droneApiFor, LANGUAGE, languageRejected, METHOD_DOCS } from "./apiDocs";

describe("API docs", () => {
  it("documents every builtin the JS VM registers", () => {
    for (const n of NATIVES) expect(apiDoc(n.name), n.name).toBeDefined();
    for (const d of API_DOCS) expect(d.signature.startsWith(d.name)).toBe(true);
    expect(apiDoc("neighbors")!.returns).toContain("{id, dx, dy, dist, data}");
    expect(apiDoc("pos")!.returns).toContain("{x, y}");
    expect(apiDocText(apiDoc("pos")!)).toContain("const { x, y } = pos()");
    expect(apiDocText(apiDoc("neighbors")!)).toContain("n.data.count ?? null");
    expect(LANGUAGE.numbers.join("\n")).toMatch(/Math\.max\(\.\.\.xs\)[\s\S]*always false/);
    expect(LANGUAGE.missing.join("\n")).toMatch(/`let x;` needs a starting value[\s\S]*too few arguments[\s\S]*didn't return a value[\s\S]*`find`/);
    expect(apiDocText(apiDoc("plan")!)).toContain("plan()[id()]");
    expect(apiDoc("id")!.returns).toContain("start at 0");
  });

  it("uses JavaScript syntax only", () => {
    const all = [...API_DOCS, ...METHOD_DOCS].map(apiDocText).join("\n") + JSON.stringify(LANGUAGE);
    expect(all).not.toMatch(/\blocal\b|~=|\btable\b|math\.random\(|#t\b| \.\. /);
  });

  it("finds the documented name under the cursor, not fields or other words", () => {
    const line = "  const ns = neighbors(); x.move(1); Math.floor(random() * 3); ns.map((n) => me.length)";
    expect(apiNameAt(line, line.indexOf("neighbors") + 3)).toMatchObject({ name: "neighbors", from: 13, to: 22 });
    expect(apiNameAt(line, line.indexOf("move") + 1)).toBeNull();
    expect(apiNameAt(line, line.indexOf("floor"))).toMatchObject({ name: "Math.floor", from: line.indexOf("Math"), to: line.indexOf("floor") + 5 });
    expect(apiNameAt(line, line.indexOf("Math") + 1)?.name).toBe("Math.floor");
    expect(apiNameAt(line, line.indexOf("random"))?.name).toBe("random");
    expect(apiNameAt(line, line.indexOf("const"))).toBeNull();
    expect(apiNameAt(line, line.indexOf("map") + 1)?.doc.signature).toContain("arr.map");
    expect(apiNameAt(line, line.indexOf("length"))?.name).toBe("length");
    expect(apiNameAt("me.push", 4)).toBeNull(); // a field, not a call
  });

  it("hides the drone built-ins a level lacks (LevelConfig.api), never the helpers", () => {
    const early = ["id", "pos", "move", "stop", "light", "status", "log", "plan"];
    expect(droneApiFor(early).map((d) => d.name)).toEqual(early);
    expect(droneApiFor(undefined).map((d) => d.name)).toContain("random");
    const names = apiDocsFor(early).map((d) => d.name);
    expect(names).not.toContain("random");
    expect(names).not.toContain("neighbors");
    expect(names).toContain("Math.floor");
    expect(apiDoc("random", early)).toBeUndefined();
    expect(apiDoc("Math.floor", early)).toBeDefined();
    expect(names).toContain("assert");
    expect(apiNameAt("assert(ok, \"why\");", 2, early)?.doc.signature).toBe("assert(cond, msg?)");
    expect(apiDocText(apiDoc("assert", early)!)).toMatch(/assert failed: msg[\s\S]*lost my berth[\s\S]*Costs 1 instruction/);
    expect(apiNameAt("const r = random();", 11, early)).toBeNull();
    expect(apiNameAt("const r = random();", 11)?.name).toBe("random");
    expect(languageRejected(early).join("\n")).not.toMatch(/`random`/);
    expect(languageRejected(undefined)).toBe(LANGUAGE.rejected);
    // the shared notes don't point at a gated API
    for (const d of droneApiFor(early)) expect(apiDocText(d), d.name).not.toMatch(/neighbors\(\)|broadcast\(|random\(\)/);
  });

  it("the language summary is true to the VM: JSON is there, Map and Set aren't", () => {
    expect(LANGUAGE.rejected.join("\n")).not.toMatch(/`JSON`/);
    expect(LANGUAGE.allowed.join("\n")).toMatch(/JSON\.stringify and JSON\.parse/);
    expect(NATIVES.map((n) => n.name)).toEqual(expect.arrayContaining(["JSON.stringify", "JSON.parse"]));
    expect(LANGUAGE.rejected.join("\n")).toMatch(/`Map`, `Set`/);
  });

  it("lift(), drop() and carrying() are documented; a level without them hides them", () => {
    for (const n of ["lift", "drop", "carrying"]) expect(apiDoc(n), n).toBeDefined();
    const nightShift = ["id", "pos", "move", "stop", "neighbors", "sense", "broadcast", "light", "status", "log", "plan", "random"];
    expect(droneApiFor(nightShift).map((d) => d.name)).not.toContain("lift");
    expect(apiDocText(apiDoc("sense")!)).toContain('"shelf"');
  });
});
