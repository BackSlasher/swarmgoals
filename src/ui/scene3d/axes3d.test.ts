// The 3D axes: an x / y arrow pair from just outside the origin corner and a
// "(0, 0)" label beside it, never on the field, upright for any camera.

import { describe, expect, it } from "vitest";
import { AXIS_GLYPHS, axisLayout3d } from "./axes3d";
import { cameraBasis } from "./geometry";

const home = cameraBasis();
const ANGLES: [number, number][] = [];
for (const yaw of [0, 20, 45, 90, 135, 180, 225, 270, 330]) for (const el of [20, 55, 89]) ANGLES.push([yaw, el]);

/** The four floor corners of an upright box at (X, Z) with half-extents hw (along right) and hh (along up). */
function corners(a: ReturnType<typeof axisLayout3d>, X: number, Z: number, hw: number, hh: number): [number, number][] {
  return [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sy]) => [
    X + a.right[0] * hw * sx! + a.up[0] * hh * sy!,
    Z + a.right[1] * hw * sx! + a.up[1] * hh * sy!,
  ]);
}

describe("3D axis layout", () => {
  it("draws only the origin label and the x and y letters: no cell numbers", () => {
    const a = axisLayout3d(16, 12, 0.14, 40, home);
    expect(a.glyphs.map((g) => AXIS_GLYPHS[g.glyph]).join("")).toBe("(0,0)xy");
  });

  it("the arrows leave a dot just outside the origin corner towards +x and +y; the letters sit beyond the tips", () => {
    const a = axisLayout3d(16, 12, 0.14, 40, home);
    const { origin, xTip, yTip } = a.arrows;
    expect(origin[0]).toBeLessThan(-8.14);
    expect(origin[0]).toBeGreaterThan(-8.14 - 0.5); // close to the corner, not out past a row of numbers
    expect(origin[1]).toBeGreaterThan(6.14);
    expect(origin[1]).toBeLessThan(6.14 + 0.5);
    expect(xTip[0]).toBeGreaterThan(origin[0]);
    expect(xTip[1]).toBe(origin[1]);
    expect(yTip[1]).toBeLessThan(origin[1]); // grid +y is world -Z
    expect(yTip[0]).toBe(origin[0]);
    const [x, y] = a.glyphs.slice(-2);
    expect(x!.X).toBeGreaterThan(xTip[0]);
    expect(y!.Z).toBeLessThan(yTip[1]);
  });

  it("at the home view, (0, 0) sits just under the arrows' start on screen", () => {
    const a = axisLayout3d(16, 12, 0.14, 40, home);
    const [ox, oz] = a.arrows.origin;
    expect(a.origin.Z).toBeGreaterThan(oz); // nearer the viewer: lower on screen
    expect(Math.hypot(a.origin.X - ox, a.origin.Z - oz)).toBeLessThan(1.5);
    expect(a.origin.X - a.origin.hw).toBeLessThan(ox); // its "(" starts by the dot
  });

  it("no glyph's ink and no part of the origin label reaches the field or its rim, whatever the camera angle", () => {
    for (const [yaw, el] of ANGLES) {
      for (const k of [9, 30, 120]) {
        const a = axisLayout3d(16, 12, 0.14, k, cameraBasis(yaw, el));
        const hw = (0.72 * 0.75 * a.size) / 2; // ink half-width along `right`, half-height along `up`
        const hh = (0.72 * a.size) / 2;
        const boxes = [...a.glyphs.map((g) => corners(a, g.X, g.Z, hw, hh)), corners(a, a.origin.X, a.origin.Z, a.origin.hw, a.origin.hh)];
        for (const cs of boxes) {
          for (const [X, Z] of cs) {
            const onField = Math.abs(X) < 8.14 && Math.abs(Z) < 6.14;
            expect(onField, `corner (${X.toFixed(2)}, ${Z.toFixed(2)}) at yaw ${yaw}, elevation ${el}, k ${k}`).toBe(false);
          }
        }
      }
    }
  });

  it("the origin label never overlaps the arrows or the letters, whatever the camera angle", () => {
    for (const [yaw, el] of ANGLES) {
      const a = axisLayout3d(16, 12, 0.14, 30, cameraBasis(yaw, el));
      const [ox, oz] = a.arrows.origin;
      const o = a.origin;
      const cs = corners(a, o.X, o.Z, o.hw, o.hh);
      const minX = Math.min(...cs.map((c) => c[0]));
      const maxX = Math.max(...cs.map((c) => c[0]));
      const minZ = Math.min(...cs.map((c) => c[1]));
      const maxZ = Math.max(...cs.map((c) => c[1]));
      const w = a.arrows.width;
      // the x shaft runs along Z = oz from ox to the tip; the y shaft along X = ox
      const hitsX = minZ < oz + w && maxZ > oz - w && maxX > ox - w && minX < a.arrows.xTip[0];
      const hitsY = minX < ox + w && maxX > ox - w && minZ < oz + w && maxZ > a.arrows.yTip[1];
      expect(hitsX || hitsY, `yaw ${yaw}, elevation ${el}`).toBe(false);
      for (const g of a.glyphs.slice(-2)) {
        const inside = g.X > minX && g.X < maxX && g.Z > minZ && g.Z < maxZ;
        expect(inside, `letter inside the label at yaw ${yaw}, elevation ${el}`).toBe(false);
      }
    }
  });

  it("glyphs read upright: their floor axes are screen right and screen up", () => {
    const b = cameraBasis(120, 40);
    const a = axisLayout3d(16, 12, 0.14, 30, b);
    expect(a.right[0] * b.right[0] + a.right[1] * b.right[2]).toBeCloseTo(1);
    expect(a.up[0] * b.up[0] + a.up[1] * b.up[2]).toBeGreaterThan(0.9);
  });

  it("the extent covers every glyph and the arrows' start", () => {
    for (const [yaw, el] of [[0, 55], [180, 40]] as const) {
      const a = axisLayout3d(16, 12, 0.14, 40, cameraBasis(yaw, el));
      const xs = a.extent.map((p) => p[0]);
      const zs = a.extent.map((p) => p[1]);
      for (const [X, Z] of [...a.glyphs.map((g) => [g.X, g.Z]), a.arrows.origin]) {
        expect(X).toBeGreaterThanOrEqual(Math.min(...xs));
        expect(X).toBeLessThanOrEqual(Math.max(...xs));
        expect(Z).toBeGreaterThanOrEqual(Math.min(...zs));
        expect(Z).toBeLessThanOrEqual(Math.max(...zs));
      }
    }
  });
});
