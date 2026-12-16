import { describe, expect, it } from "vitest";
import { formatValue } from "./inspectorView";

describe("formatValue", () => {
  it("writes values as JavaScript", () => {
    expect(formatValue([1, 2])).toBe("[1, 2]");
    expect(formatValue({ y: 4, x: 3, r: 255, tag: "a" })).toBe('{x: 3, y: 4, r: 255, tag: "a"}');
    expect(formatValue({ "a b": 1, 0: true })).toBe('{0: true, "a b": 1}');
    expect(formatValue(null)).toBe("null");
    expect(formatValue(undefined)).toBe("undefined");
    expect(formatValue("hi")).toBe('"hi"');
    expect(formatValue([])).toBe("[]");
    expect(formatValue({})).toBe("{}");
    expect(formatValue([{ x: 1, y: 2 }, [3]])).toBe("[{x: 1, y: 2}, [3]]");
  });

  it("shows the VM's markers for functions and deep values unquoted", () => {
    expect(formatValue("function step()")).toBe("function step()");
    expect(formatValue({ deep: "{...}", list: "[...]" })).toBe("{deep: {...}, list: [...]}");
  });

  it("cuts long values", () => {
    expect(formatValue("x".repeat(200), 10)).toBe(`"${"x".repeat(8)}…`);
  });
});
