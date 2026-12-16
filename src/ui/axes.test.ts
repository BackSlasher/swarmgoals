// The 2D view's room for the axes: just the arrows and the "(0, 0)" label.

import { describe, expect, it } from "vitest";
import { ARROW_GAP, ARROW_HEAD, axisFontPx, gutter2d, LABEL_GAP } from "./axes";

describe("2D axes", () => {
  it("the gutter fits the arrows at the widest rim and the label under them at the largest font", () => {
    const g = gutter2d();
    expect(g.left).toBeGreaterThanOrEqual(10 + ARROW_GAP + ARROW_HEAD);
    expect(g.bottom).toBeGreaterThanOrEqual(10 + ARROW_GAP + LABEL_GAP + axisFontPx(1000));
  });

  it("the gutter is small: no room for rows of numbers any more", () => {
    const g = gutter2d();
    expect(g.left).toBeLessThanOrEqual(26);
    expect(g.bottom).toBeLessThanOrEqual(36);
  });

  it("the label font stays small and readable at any cell size", () => {
    expect(axisFontPx(2)).toBe(10);
    expect(axisFontPx(30)).toBe(11);
    expect(axisFontPx(200)).toBe(12);
  });
});
