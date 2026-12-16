// The 2D view draws the flat grid from above: x to the right, y forward, so y
// grows upwards on screen and row 0 (the launch pad) is the bottom row.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_VM_LIMITS } from "../engine/levels";
import { MockRuntime } from "../engine/mockvm";
import type { Cell, LevelConfig } from "../engine/types";
import { World } from "../engine/world";
import { cellAt, GridRenderer, rowTop, type GridLayout } from "./renderer";
import { commRangeRect } from "./rendererApi";

const layout: GridLayout = { cell: 10, ox: 100, oy: 50, width: 8, height: 6 };

describe("y-up mapping", () => {
  it("draws row 0 at the bottom and the last row at the top", () => {
    expect(rowTop(0, layout)).toBe(50 + 5 * 10);
    expect(rowTop(5, layout)).toBe(50);
    expect(rowTop(1, layout)).toBeLessThan(rowTop(0, layout)); // forward is up on screen
  });

  it("cellAt inverts rowTop for every cell", () => {
    for (let y = 0; y < layout.height; y++) {
      for (let x = 0; x < layout.width; x++) {
        const px = layout.ox + x * layout.cell + 3;
        const py = rowTop(y, layout) + 7;
        expect(cellAt(px, py, layout)).toEqual({ x, y });
      }
    }
  });

  it("returns null off the grid", () => {
    expect(cellAt(99, 60, layout)).toBeNull();
    expect(cellAt(105, 49, layout)).toBeNull(); // above the far row
    expect(cellAt(105, 110, layout)).toBeNull(); // below the pad row
    expect(cellAt(180, 60, layout)).toBeNull();
  });
});

describe("comm range square", () => {
  it("is the (2r+1) x (2r+1) block around the drone when it fits", () => {
    expect(commRangeRect(5, 5, 3, 20, 20)).toEqual({ x0: 2, y0: 2, x1: 8, y1: 8 });
  });

  it("is clipped to the field at its edges and corners", () => {
    expect(commRangeRect(0, 0, 3, 20, 10)).toEqual({ x0: 0, y0: 0, x1: 3, y1: 3 });
    expect(commRangeRect(19, 9, 3, 20, 10)).toEqual({ x0: 16, y0: 6, x1: 19, y1: 9 });
    expect(commRangeRect(4, 1, 16, 8, 6)).toEqual({ x0: 0, y0: 0, x1: 7, y1: 5 }); // wider than the map
  });

  it("follows a gliding drone (fractional cells)", () => {
    expect(commRangeRect(4.5, 2.25, 2, 20, 20)).toEqual({ x0: 2.5, y0: 0.25, x1: 6.5, y1: 4.25 });
  });

  it("is null when nothing of it is on the field, or without a range", () => {
    expect(commRangeRect(-5, 0, 2, 10, 10)).toBeNull();
    expect(commRangeRect(3, 3, Number.NaN, 10, 10)).toBeNull();
    expect(commRangeRect(3, 3, undefined as unknown as number, 10, 10)).toBeNull();
  });
});

/** A 2D context that accepts every call and records fillRect calls. */
function fakeCanvas(w: number, h: number): { canvas: HTMLCanvasElement; rects: number[][] } {
  const rects: number[][] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(target, key) {
      if (key in target) return target[key as string];
      if (key === "fillRect") return (...a: number[]) => rects.push(a);
      if (key === "measureText") return (t: string) => ({ width: t.length * 6 });
      return () => {};
    },
    set(target, key, value) {
      target[key as string] = value;
      return true;
    },
  });
  const canvas = { clientWidth: w, clientHeight: h, width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement;
  return { canvas, rects };
}

describe("GridRenderer hit-testing", () => {
  const g = globalThis as { window?: unknown };
  let saved: unknown;
  beforeEach(() => {
    saved = g.window;
    g.window = { devicePixelRatio: 1 };
  });
  afterEach(() => {
    g.window = saved;
  });

  it("clicking a drone's drawn cell selects that drone, with the pad row at the bottom", () => {
    const cells: Cell[] = [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 3 }];
    const level: LevelConfig = {
      width: 6,
      height: 5,
      droneCount: cells.length,
      spawn: { mode: "fixed", cells },
      comm: { range: 2, latency: 1 },
      moveMode: "4way",
      vm: DEFAULT_VM_LIMITS,
      onError: "skip",
      maxTicks: 100,
    };
    const runtime = new MockRuntime({ idle: { step: () => {} } });
    const world = new World({ level, seed: 1, runtime, source: "mock:idle" });
    const { canvas } = fakeCanvas(400, 300);
    const r = new GridRenderer(canvas);
    r.push(world.snapshot(), 0, 1);
    r.draw(0);
    const l = r.layout();
    const centre = (c: Cell) => [l.ox + (c.x + 0.5) * l.cell, rowTop(c.y, l) + 0.5 * l.cell] as const;
    for (const [i, c] of cells.entries()) expect(r.droneAt(...centre(c))).toBe(i); // ids are 0-based
    // the pad drones sit below the forward one on screen
    expect(centre(cells[0]!)[1]).toBeGreaterThan(centre(cells[2]!)[1]);
    // row 0 is the bottom row of the board
    expect(rowTop(0, l)).toBe(l.oy + (l.height - 1) * l.cell);
    // an empty cell selects nothing
    expect(r.droneAt(...centre({ x: 4, y: 4 }))).toBeNull();
  });

  it("draws the comm range square for the selected drone only, and drops it on deselect", () => {
    const cells: Cell[] = [{ x: 1, y: 0 }, { x: 5, y: 4 }];
    const level: LevelConfig = {
      width: 8,
      height: 6,
      droneCount: cells.length,
      spawn: { mode: "fixed", cells },
      comm: { range: 2, latency: 1 },
      moveMode: "4way",
      vm: DEFAULT_VM_LIMITS,
      onError: "skip",
      maxTicks: 100,
    };
    const runtime = new MockRuntime({ idle: { step: () => {} } });
    const world = new World({ level, seed: 1, runtime, source: "mock:idle" });
    const r = new GridRenderer(fakeCanvas(400, 300).canvas);
    r.push(world.snapshot(), 0, 1);
    r.draw(10);
    expect(r.drawnCommRange).toBeNull();
    r.selected = 0;
    r.draw(20);
    expect(r.drawnCommRange).toEqual({ x0: 0, y0: 0, x1: 3, y1: 2 });
    r.selected = 1;
    r.draw(30);
    expect(r.drawnCommRange).toEqual({ x0: 3, y0: 2, x1: 7, y1: 5 });
    r.selected = null;
    r.draw(40);
    expect(r.drawnCommRange).toBeNull();
  });
});
