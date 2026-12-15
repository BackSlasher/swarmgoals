import { describe, expect, it } from "vitest";
import { type KeyValueBackend, KeyValueJsonStore, MemoryStore } from "./storage";
import { CodeStore } from "./ui/codeStore";

describe("JsonStore", () => {
  it("memory store round-trips JSON and copies values", () => {
    const s = new MemoryStore();
    const v = { a: [1, 2] };
    s.set("k", v);
    v.a.push(3);
    expect(s.get("k")).toEqual({ a: [1, 2] });
    s.remove("k");
    expect(s.get("k")).toBeNull();
  });

  it("key-value store tolerates corrupt data and failing backends", () => {
    const data = new Map<string, string>([["bad", "{nope"]]);
    const ok: KeyValueBackend = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
    const s = new KeyValueJsonStore(ok);
    expect(s.get("bad")).toBeNull();
    s.set("n", 5);
    expect(s.get("n")).toBe(5);
    const broken = new KeyValueJsonStore({
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    });
    expect(broken.get("x")).toBeNull();
    expect(() => broken.set("x", 1)).not.toThrow();
    expect(() => broken.remove("x")).not.toThrow();
    expect(new KeyValueJsonStore(null).get("x")).toBeNull();
  });

  it("CodeStore keeps code and breakpoints per level", () => {
    const c = new CodeStore(new MemoryStore());
    c.saveCode("first_light", "function step() end");
    c.saveBreakpoints("first_light", [3, 0, 7]);
    expect(c.loadCode("first_light")).toBe("function step() end");
    expect(c.loadCode("other")).toBeNull();
    expect(c.loadBreakpoints("first_light")).toEqual([3, 7]);
    c.saveCode("", "x");
    expect(c.loadCode("sandbox")).toBe("x");
  });
});
