import { describe, expect, it } from "vitest";
import type { DroneValue } from "../engine/vm";
import { formatValue } from "./inspectorView";
import { compareFieldKeys, highlightFor, orderFields, planModel, planRows, planToJs, rowsForHover } from "./planView";

describe("field order", () => {
  it("puts x, y, then r, g, b first, numeric keys next, then the rest alphabetically", () => {
    expect(orderFields(["b", "name", "y", "g", "id", "x", "r", "alpha"])).toEqual(["x", "y", "r", "g", "b", "alpha", "id", "name"]);
    expect(orderFields(["r", "z", "10", "2", "a", "x"])).toEqual(["x", "r", "2", "10", "a", "z"]);
    expect(compareFieldKeys("x", "x")).toBe(0);
    expect(orderFields([])).toEqual([]);
  });

  it("the inspector shows objects in the same order", () => {
    expect(formatValue({ b: 40, g: 70, r: 255, y: 3, x: 7, label: "sun" })).toBe('{x: 7, y: 3, r: 255, g: 70, b: 40, label: "sun"}');
  });
});

const PICTURE: { [k: string]: DroneValue }[] = [
  { r: 255, g: 70, b: 40, x: 2, y: 4 },
  { x: 4, y: 6, r: 255, g: 140, b: 40 },
  { x: 6, y: 8, r: 255, g: 200, b: 60, note: "top" },
];

describe("planModel: shapes", () => {
  it("no plan: nothing", () => {
    expect(planModel(undefined)).toBeNull();
    expect(planModel(null)).toBeNull();
    expect(planRows(null)).toEqual([]);
  });

  it("an array of records is a table with ordered columns, cells, colours and (plan()[id()]) drones", () => {
    const m = planModel(PICTURE, { idIndexed: true })!;
    expect(m.kind).toBe("records");
    if (m.kind !== "records") return;
    expect(m.columns).toEqual(["x", "y", "r", "g", "b", "note"]);
    expect(m.colour).toBe(true);
    expect(m.rows.map((r) => [r.index, r.path, r.cell, r.colour, r.drone])).toEqual([
      [0, "plan()[0]", { x: 2, y: 4 }, [255, 70, 40], 0],
      [1, "plan()[1]", { x: 4, y: 6 }, [255, 140, 40], 1],
      [2, "plan()[2]", { x: 6, y: 8 }, [255, 200, 60], 2],
    ]);
    // without plan()[id()], rows are not drones
    expect(planRows(planModel(PICTURE)).every((r) => r.drone === null)).toBe(true);
  });

  it("a map nests its arrays under their JS paths (On the beat's frames)", () => {
    const m = planModel({ hold: 10, frames: [PICTURE.slice(0, 2), PICTURE.slice(2)] }, { idIndexed: true })!;
    expect(m.kind).toBe("map");
    if (m.kind !== "map") return;
    expect(m.entries.map((e) => [e.key, e.node.kind])).toEqual([
      ["frames", "map"],
      ["hold", "scalar"],
    ]);
    const rows = planRows(m);
    expect(rows.map((r) => r.path)).toEqual(["plan().frames[0][0]", "plan().frames[0][1]", "plan().frames[1][0]"]);
    expect(rows.every((r) => r.drone === null)).toBe(true); // only the top-level table is indexed by id
  });

  it("scalars, lists of scalars, odd keys and colour arrays", () => {
    expect(planModel(42)).toEqual({ kind: "scalar", path: "plan()", value: 42 });
    expect(planModel([3, 1, 2])).toEqual({ kind: "values", path: "plan()", values: [3, 1, 2] });
    const m = planModel({ "my key": { end: [1, 2] }, list: [{ x: 1, y: 1, color: [9, 8, 7] }] })!;
    if (m.kind !== "map") throw new Error("map expected");
    expect(m.entries.map((e) => e.node.path)).toEqual(["plan().list", 'plan()["my key"]']);
    expect(planRows(m)[0]!.colour).toEqual([9, 8, 7]);
    const odd = m.entries[1]!.node;
    if (odd.kind !== "map") throw new Error("map expected");
    expect(odd.entries[0]!.node).toEqual({ kind: "values", path: 'plan()["my key"].end', values: [1, 2] });
  });

  it("caps long plans (the rest is counted)", () => {
    const big = Array.from({ length: 2000 }, (_, i) => ({ x: i, y: 0 }));
    const m = planModel(big, { maxRows: 100 })!;
    if (m.kind !== "records") throw new Error("records expected");
    expect(m.rows.length).toBe(100);
    expect(m.truncated).toBe(1900);
  });
});

describe("hover linking", () => {
  const rows = planRows(planModel([...PICTURE, { x: 2, y: 4, r: 0, g: 0, b: 0 }], { idIndexed: true }));

  it("a drone finds its own row, a cell every record at that x, y", () => {
    expect(rowsForHover(rows, { drone: 1, cell: null }).map((r) => r.index)).toEqual([1]);
    expect(rowsForHover(rows, { drone: null, cell: { x: 2, y: 4 } }).map((r) => r.index)).toEqual([0, 3]);
    expect(rowsForHover(rows, { drone: 2, cell: { x: 4, y: 6 } }).map((r) => r.index)).toEqual([1, 2]);
    expect(rowsForHover(rows, { drone: null, cell: { x: 0, y: 0 } })).toEqual([]);
    expect(rowsForHover(rows, null)).toEqual([]);
  });

  it("rows highlight their cells and drones", () => {
    expect(highlightFor([rows[0]!, rows[3]!])).toEqual({ cells: [{ x: 2, y: 4 }], drones: [0, 3] });
    expect(highlightFor([])).toBeNull();
  });
});

describe("planToJs", () => {
  it("writes one record per line, fields in display order", () => {
    expect(planToJs(PICTURE)).toBe(
      [
        "[",
        "  {x: 2, y: 4, r: 255, g: 70, b: 40},",
        "  {x: 4, y: 6, r: 255, g: 140, b: 40},",
        '  {x: 6, y: 8, r: 255, g: 200, b: 60, note: "top"},',
        "]",
      ].join("\n"),
    );
  });

  it("keeps short values on one line and quotes keys that aren't names", () => {
    expect(planToJs({ hold: 10, ["end"]: true, "a b": "x\"y\n", list: [1, 2.5, null] })).toBe('{"a b": "x\\"y\\n", end: true, hold: 10, list: [1, 2.5, null]}');
    expect(planToJs(7)).toBe("7");
    expect(planToJs([])).toBe("[]");
    expect(planToJs({})).toBe("{}");
  });
});
