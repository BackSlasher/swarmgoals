import { describe, expect, it } from "vitest";
import { API_DOCS, apiDoc, apiNameAt } from "./apiDocs";

describe("API docs", () => {
  it("documents every host function the VM registers", () => {
    for (const n of ["id", "pos", "move", "stop", "neighbors", "broadcast", "light", "status", "log", "print", "plan", "math.random"]) expect(apiDoc(n), n).toBeDefined();
    for (const d of API_DOCS) expect(d.signature.startsWith(d.name)).toBe(true);
    expect(apiDoc("neighbors")!.returns).toContain("{id, dx, dy, dist, data}");
  });

  it("finds the API name under the cursor, not fields or other words", () => {
    const line = "  local ns = neighbors() ; x.move(1) ; math.random(3)";
    expect(apiNameAt(line, line.indexOf("neighbors") + 3)).toEqual({ name: "neighbors", from: 13, to: 22 });
    expect(apiNameAt(line, line.indexOf("move") + 1)).toBeNull();
    expect(apiNameAt(line, line.indexOf("random"))?.name).toBe("math.random");
    expect(apiNameAt(line, line.indexOf("local"))).toBeNull();
  });
});
