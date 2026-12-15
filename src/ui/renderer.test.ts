// The 2D view draws the flat grid from above: x to the right, y forward, so y
// grows upwards on screen and row 0 (the launch pad) is the bottom row.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_VM_LIMITS } from "../engine/levels";
import { MockLuaRuntime } from "../engine/mockvm";
import type { Cell, LevelConfig } from "../engine/types";
import { World } from "../engine/world";
import { cellAt, GridRenderer, rowTop, type GridLayout } from "./renderer";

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

/** A 2D context that accepts every call and records fillRect calls. */
function fakeCanvas(w: number, h: number): { canvas: HTMLCanvasElement; rects: number[][] } {
  const rects: number[][] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(target, key) {
      if (key in target) return target[key as string];
      if (key === "fillRect") return (...a: number[]) => rects.push(a);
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
    const runtime = new MockLuaRuntime({ idle: { step: () => {} } });
    const world = new World({ level, seed: 1, runtime, source: "mock:idle" });
    const { canvas } = fakeCanvas(400, 300);
    const r = new GridRenderer(canvas);
    r.push(world.snapshot(), 0, 1);
    r.draw(0);
    const l = r.layout();
    const centre = (c: Cell) => [l.ox + (c.x + 0.5) * l.cell, rowTop(c.y, l) + 0.5 * l.cell] as const;
    for (const [i, c] of cells.entries()) expect(r.droneAt(...centre(c))).toBe(i + 1);
    // the pad drones sit below the forward one on screen
    expect(centre(cells[0]!)[1]).toBeGreaterThan(centre(cells[2]!)[1]);
    // row 0 is the bottom row of the board
    expect(rowTop(0, l)).toBe(l.oy + (l.height - 1) * l.cell);
    // an empty cell selects nothing
    expect(r.droneAt(...centre({ x: 4, y: 4 }))).toBeNull();
  });
});
