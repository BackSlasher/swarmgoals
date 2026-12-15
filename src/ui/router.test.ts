import { describe, expect, it } from "vitest";
import { findTest, formatRoute, parseHash, slug } from "./router";

describe("hash routes", () => {
  it("parses and formats every route kind", () => {
    expect(parseHash("")).toEqual({ mode: "none" });
    expect(parseHash("#/")).toEqual({ mode: "none" });
    expect(parseHash("#/first-light")).toEqual({ mode: "campaign", levelId: "first-light", test: null });
    expect(parseHash("#/on-the-beat/test-3")).toEqual({ mode: "campaign", levelId: "on-the-beat", test: "test-3" });
    expect(parseHash("#/sandbox")).toEqual({ mode: "sandbox", premade: null });
    expect(parseHash("#/sandbox/gather-20")).toEqual({ mode: "sandbox", premade: "gather-20" });
    expect(parseHash("#/sandbox/my/abc")).toEqual({ mode: "sandbox-mine", id: "abc" });
    for (const h of ["#/first-light", "#/on-the-beat/test-3", "#/sandbox", "#/sandbox/walls", "#/sandbox/my/k2x"]) expect(formatRoute(parseHash(h))).toBe(h);
  });

  it("finds tests by slug or 1-based index", () => {
    const tests = [{ name: "Test 1" }, { name: "Test 2" }, { name: "Test 3" }];
    expect(slug("Test 3")).toBe("test-3");
    expect(findTest(tests, "test-3")).toBe(2);
    expect(findTest(tests, "Test 2")).toBe(1);
    expect(findTest(tests, "1")).toBe(0);
    expect(findTest(tests, "9")).toBe(-1);
    expect(findTest(tests, null)).toBe(-1);
  });
});
