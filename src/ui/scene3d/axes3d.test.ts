// The 3D axes: numbers just outside the near and left edges, never on the
// field, upright for any camera, every 5th cell when zoomed out.

import { describe, expect, it } from "vitest";
import { AXIS_GLYPHS, axisLayout3d } from "./axes3d";
import { cameraBasis, cellToWorld } from "./geometry";

const home = cameraBasis();

describe("3D axis layout", () => {
  it("labels every cell of First light at the default zoom, along the near and left edges", () => {
    const a = axisLayout3d(16, 12, 0.14, 40, home);
    expect(a.step).toBe(1);
    expect(a.x).toEqual([...Array(16).keys()]);
    expect(a.y).toEqual([...Array(12).keys()]);
    for (const l of a.labels) {
      if (l.axis === "x") {
        expect(l.X).toBeCloseTo(cellToWorld(l.value, 0, 16, 12).X);
        expect(l.Z).toBeGreaterThan(6.14); // past the near rim (grid y = 0 is world +Z)
      } else {
        expect(l.Z).toBeCloseTo(cellToWorld(0, l.value, 16, 12).Z);
        expect(l.X).toBeLessThan(-8.14); // past the left rim
      }
    }
  });

  it("every 5th cell when zoomed out, always from 0", () => {
    const a = axisLayout3d(64, 48, 0.5, 9, home);
    expect(a.step).toBe(5);
    expect(a.x.slice(0, 3)).toEqual([0, 5, 10]);
    expect(a.y[0]).toBe(0);
  });

  it("no glyph's ink reaches the field or its rim, whatever the camera angle", () => {
    for (const yaw of [0, 20, 45, 90, 135, 180, 270, 330]) {
      for (const el of [20, 55, 89]) {
        const a = axisLayout3d(16, 12, 0.14, 30, cameraBasis(yaw, el));
        const hw = (0.72 * 0.75 * a.size) / 2; // ink half-width along `right`, half-height along `up`
        const hh = (0.72 * a.size) / 2;
        for (const g of a.glyphs) {
          for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
            const X = g.X + a.right[0] * hw * sx! + a.up[0] * hh * sy!;
            const Z = g.Z + a.right[1] * hw * sx! + a.up[1] * hh * sy!;
            const onField = Math.abs(X) < 8.14 && Math.abs(Z) < 6.14;
            expect(onField, `glyph corner (${X.toFixed(2)}, ${Z.toFixed(2)}) at yaw ${yaw}, elevation ${el}`).toBe(false);
          }
        }
      }
    }
  });

  it("glyphs read upright: their floor axes are screen right and screen up", () => {
    const b = cameraBasis(120, 40);
    const a = axisLayout3d(16, 12, 0.14, 30, b);
    // right on the floor projects to screen right; up projects to screen up (positive dot with b.up)
    expect(a.right[0] * b.right[0] + a.right[1] * b.right[2]).toBeCloseTo(1);
    expect(a.up[0] * b.up[0] + a.up[1] * b.up[2]).toBeGreaterThan(0.9);
  });

  it("the x and y letters sit at the arrow tips; the arrows leave the origin corner towards +x and +y", () => {
    const a = axisLayout3d(16, 12, 0.14, 40, home);
    const { origin, xTip, yTip } = a.arrows;
    expect(origin[0]).toBeLessThan(-8);
    expect(origin[1]).toBeGreaterThan(6);
    expect(xTip[0]).toBeGreaterThan(origin[0]);
    expect(xTip[1]).toBe(origin[1]);
    expect(yTip[1]).toBeLessThan(origin[1]); // grid +y is world -Z
    expect(yTip[0]).toBe(origin[0]);
    const letters = a.glyphs.filter((g) => AXIS_GLYPHS[g.glyph] === "x" || AXIS_GLYPHS[g.glyph] === "y");
    expect(letters).toHaveLength(2);
    expect(letters[0]!.X).toBeGreaterThan(xTip[0]);
    expect(letters[1]!.Z).toBeLessThan(yTip[1]);
  });

  it("the extent covers every glyph", () => {
    const a = axisLayout3d(16, 12, 0.14, 40, home);
    const xs = a.extent.map((p) => p[0]);
    const zs = a.extent.map((p) => p[1]);
    for (const g of a.glyphs) {
      expect(g.X).toBeGreaterThanOrEqual(Math.min(...xs));
      expect(g.Z).toBeLessThanOrEqual(Math.max(...zs));
    }
  });
});
