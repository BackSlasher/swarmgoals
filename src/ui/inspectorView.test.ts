import { describe, expect, it } from "vitest";
import { describeSensed, formatValue } from "./inspectorView";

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

describe("describeAction", () => {
  it("a drone the level took out says why, and that it wasn't the player's code", async () => {
    const { describeAction } = await import("./inspectorView");
    const { formatInspect } = await import("./inspector");
    const d = {
      id: 4, x: 9, y: 7, status: "", led: [255, 200, 0] as [number, number, number], alive: false, intent: { dx: 0, dy: 0 }, vmState: "dead" as const,
      lost: { tick: 21, cause: "battery failure" }, lastError: null, events: [], log: [], globals: {}, memoryUsed: 0, instructionsLastTick: 0, broadcasts: {}, lastEnd: null,
    };
    expect(describeAction(d)).toMatch(/^lost: battery failure at tick 21\. The level took it out of the show \(not your code\)/);
    expect(formatInspect(d).split("\n")[0]).toBe("drone #4  was at (9, 7)  LOST: battery failure at tick 21");
  });
});

describe("describeSensed", () => {
  it("lists walls and pallets, marks the cell ahead, and counts edge cells", () => {
    expect(describeSensed([])).toBe("nothing: no wall, pallet or edge in range");
    expect(
      describeSensed([
        { kind: "edge", dx: -1, dy: -2 },
        { kind: "edge", dx: 0, dy: -2 },
        { kind: "wall", dx: 1, dy: 0 },
        { kind: "pallet", dx: 0, dy: 1 },
      ]),
    ).toBe("wall (1, 0); pallet ahead (0, 1); 2 edge cells");
  });
});

describe("describeSensed: shelves and stations", () => {
  it("names shelves, and says here for the drone's own cell", () => {
    expect(describeSensed([{ kind: "shelf", dx: 0, dy: 0, name: "A" }, { kind: "shelf", dx: 0, dy: 1, name: "E" }, { kind: "station", dx: 1, dy: -1 }])).toBe("shelf A here (0, 0); shelf E ahead (0, 1); station (1, -1)");
  });
});

describe("value trees", () => {
  it("short arrays and objects of primitives show in full; bigger ones as a summary", async () => {
    const { summarize } = await import("./inspectorView");
    expect(summarize(3)).toBeNull();
    expect(summarize("text")).toBeNull();
    expect(summarize([1, 2])).toBeNull();
    expect(summarize({ x: 3, y: 4 })).toBeNull();
    expect(summarize([])).toBeNull();
    expect(summarize([[1], [2], [3]])).toBe("Array(3)");
    expect(summarize({ b: 0, g: 0, r: 255, y: 4, x: 3 })).toBe("{x, y, r, g, b}");
    expect(summarize({ k: 1, l: 2, m: 3, n: 4, o: 5, p: 6 })).toBe("{k, l, m, n, o, …}");
    // the VM cuts arrays at 64 elements and says how many more
    expect(summarize([...Array.from({ length: 64 }, (_, i) => i), "[+136 more]"])).toBe("Array(200)");
  });

  it("opens one level per expanded path", async () => {
    const { valueTree } = await import("./inspectorView");
    const v = { frames: [[{ x: 1, y: 2, r: 255, g: 0, b: 0 }], []], n: 1 };
    const show = (open: string[]) => valueTree(v, "g", new Set(open)).map((l) => `${"  ".repeat(l.depth)}${l.key ?? ""}${l.key !== null ? ": " : ""}${l.text}${l.state === "closed" ? " ▸" : l.state === "open" ? " ▾" : ""}`);
    expect(show([])).toEqual(["{frames, n} ▸"]);
    expect(show(["g"])).toEqual(["{frames, n} ▾", "  frames: Array(2) ▸", "  n: 1"]);
    expect(show(["g", "g/frames"])).toEqual(["{frames, n} ▾", "  frames: Array(2) ▾", "    0: Array(1) ▸", "    1: []", "  n: 1"]);
    expect(show(["g", "g/frames", "g/frames/0", "g/frames/0/0"])).toEqual([
      "{frames, n} ▾",
      "  frames: Array(2) ▾",
      "    0: Array(1) ▾",
      "      0: {x, y, r, g, b} ▾",
      "        x: 1",
      "        y: 2",
      "        r: 255",
      "        g: 0",
      "        b: 0",
      "    1: []",
      "  n: 1",
    ]);
    // a closed parent hides open children
    expect(show(["g/frames"])).toEqual(["{frames, n} ▸"]);
  });

  it("puts the constants apart from the variables that change", async () => {
    const { splitGlobals } = await import("./inspectorView");
    expect(splitGlobals({ globals: { streak: 3, frames: [], PALETTE: [], frame: 2 }, constants: ["frames", "PALETTE"] })).toEqual({ vars: ["frame", "streak"], constants: ["PALETTE", "frames"] });
    expect(splitGlobals({ globals: { a: 1 } })).toEqual({ vars: ["a"], constants: [] });
  });

  it("shows the more-marker unquoted", () => {
    expect(formatValue([1, "[+3 more]"])).toBe("[1, [+3 more]]");
  });
});
