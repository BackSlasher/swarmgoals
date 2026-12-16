// Which cells get a number along the field's axes, at which on-screen cell size.

import { describe, expect, it } from "vitest";
import { axisTicks, gutter2d, labelDigits, labelWidthPx, tickFontPx, tickStep, TICK_GAP } from "./axes";

/** The 2D view's choice for a w x h field at `cell` px per cell (as GridRenderer.drawAxes makes it). */
function ticks2d(w: number, h: number, cell: number) {
  const f = tickFontPx(cell);
  const lw = labelWidthPx(labelDigits(w, h), f);
  const step = Math.max(tickStep(cell, 0, lw, f), tickStep(0, cell, lw, f));
  return { step, x: axisTicks(w, step), y: axisTicks(h, step) };
}

describe("axis ticks", () => {
  it("labels every cell when cells are big (First light, 16 x 12 at 34 px)", () => {
    const t = ticks2d(16, 12, 34);
    expect(t.step).toBe(1);
    expect(t.x).toEqual([...Array(16).keys()]);
    expect(t.y).toEqual([...Array(12).keys()]);
  });

  it("drops to every 5th cell, always from 0, when cells are small", () => {
    const t = ticks2d(64, 48, 10);
    expect(t.step).toBe(5);
    expect(t.x).toEqual([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60]);
    expect(t.y[0]).toBe(0);
    expect(t.y.at(-1)).toBe(45);
  });

  it("goes to every 10th or coarser on huge maps with tiny cells", () => {
    expect(ticks2d(200, 150, 3).step).toBe(10);
    expect(ticks2d(1000, 1000, 1).step).toBeGreaterThanOrEqual(25);
  });

  it("the switch from every cell to every 5th happens where two-digit labels stop fitting", () => {
    const f = tickFontPx(18);
    const need = labelWidthPx(2, f) + TICK_GAP;
    expect(ticks2d(16, 12, need).step).toBe(1);
    expect(ticks2d(16, 12, need - 1).step).toBe(5);
  });

  it("single-digit fields fit every cell at smaller sizes than two-digit ones", () => {
    expect(ticks2d(8, 6, 14).step).toBe(1);
    expect(ticks2d(16, 12, 14).step).toBe(5);
  });

  it("tickStep: either screen direction clearing the label is enough", () => {
    expect(tickStep(20, 0, 14, 10)).toBe(1); // side by side: 20 >= 14 + 3
    expect(tickStep(0, 14, 40, 10)).toBe(1); // stacked: 14 >= 10 + 3
    expect(tickStep(0, 12, 40, 10)).toBe(5); // 12 < 13
    expect(tickStep(0, 4, 40, 10)).toBe(5); // 4 * 5 >= 13
    expect(tickStep(1, 1, 14, 10)).toBe(25); // 1 * 25 >= 17 (10 is not enough)
  });

  it("axisTicks covers 0 .. count-1 and handles degenerate input", () => {
    expect(axisTicks(1, 5)).toEqual([0]);
    expect(axisTicks(0, 1)).toEqual([]);
    expect(axisTicks(11, 5)).toEqual([0, 5, 10]);
    expect(axisTicks(3, 0)).toEqual([0, 1, 2]);
  });

  it("labelDigits is the widest coordinate's digit count", () => {
    expect(labelDigits(10, 4)).toBe(1); // 0..9
    expect(labelDigits(11, 4)).toBe(2);
    expect(labelDigits(16, 101)).toBe(3);
  });

  it("the 2D gutter grows with the label width", () => {
    expect(gutter2d(3).left).toBeGreaterThan(gutter2d(2).left);
    expect(gutter2d(3).bottom).toBe(gutter2d(2).bottom);
  });
});
