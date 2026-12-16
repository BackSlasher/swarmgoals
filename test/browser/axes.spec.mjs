// Coordinate axes on the field: cell numbers along the near x edge and the left
// y edge, an x / y arrow pair at the origin corner, and an "(x, y)" readout of
// the hovered cell, in both views. The renderers expose what they drew as
// drawnAxes (labels with canvas-relative CSS px centres). Saves screenshots of
// First light and Head count in 2D, in 3D at the default view, and rotated.
import { expect, test } from "./fixtures.mjs";

const LEVELS = [
  { id: "first-light", name: "first-light" },
  { id: "head-count", name: "head-count" },
];

/** Max per-channel difference between the 2D canvas pixels in a box around (x, y) and the colour `bg`. */
async function inkAround(page, x, y, r, bg) {
  return page.evaluate(
    ([x, y, r, bg]) => {
      const c = document.querySelector("#view");
      const k = c.width / c.clientWidth;
      const d = c.getContext("2d").getImageData(Math.floor((x - r) * k), Math.floor((y - r) * k), Math.ceil(2 * r * k), Math.ceil(2 * r * k)).data;
      let max = 0;
      for (let i = 0; i < d.length; i += 4) max = Math.max(max, Math.abs(d[i] - bg[0]), Math.abs(d[i + 1] - bg[1]), Math.abs(d[i + 2] - bg[2]));
      return max;
    },
    [x, y, r, bg],
  );
}

async function pixel(page, x, y) {
  return page.evaluate(
    ([x, y]) => {
      const c = document.querySelector("#view");
      const k = c.width / c.clientWidth;
      return Array.from(c.getContext("2d").getImageData(Math.floor(x * k), Math.floor(y * k), 1, 1).data.slice(0, 3));
    },
    [x, y],
  );
}

/** Drag on the field canvas from its middle by (dx, dy). */
async function drag(page, dx, dy) {
  const box = await page.locator("#view").boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(x + (dx * i) / 8, y + (dy * i) / 8);
  await page.mouse.up();
}

const range = (n) => [...Array(n).keys()];

test.describe("field axes", () => {
  for (const lv of LEVELS) {
    test(`2D ${lv.name}: a number under every column and beside every row; hover names the cell`, async ({ page, openApp, shot }) => {
      await page.addInitScript(() => localStorage.setItem("swarmgoals.ui.v1", JSON.stringify({ view: "2d" })));
      await openApp(lv.id);
      await page.waitForFunction(() => window.swarm.state.snap?.tick === 0 && window.swarm.renderer.r2.drawnAxes);
      await page.waitForTimeout(300);
      const s = await page.evaluate(() => ({ w: window.swarm.state.snap.width, h: window.swarm.state.snap.height }));
      const l = await page.evaluate(() => window.swarm.renderer.layout());
      const a = await page.evaluate(() => window.swarm.renderer.r2.drawnAxes);
      expect(l.cell, "cells are big enough to number each one").toBeGreaterThanOrEqual(20);
      expect(a.step).toBe(1);
      expect(a.x).toEqual(range(s.w));
      expect(a.y).toEqual(range(s.h));

      const bottom = l.oy + l.height * l.cell;
      const bg = await pixel(page, 3, 3); // the canvas background, outside the board
      for (const lab of a.labels) {
        if (lab.axis === "x") {
          expect(lab.px, `x ${lab.value} under its column`).toBeCloseTo(l.ox + (lab.value + 0.5) * l.cell, 5);
          expect(lab.py, `x ${lab.value} below the near edge`).toBeGreaterThan(bottom);
        } else {
          expect(lab.py, `y ${lab.value} beside its row`).toBeCloseTo(l.oy + (l.height - 1 - lab.value + 0.5) * l.cell, 5);
          expect(lab.px, `y ${lab.value} left of the board`).toBeLessThan(l.ox);
        }
      }
      // The numbers are drawn there: ink around a few of them, faint (well under a drone's contrast).
      for (const [axis, value] of [["x", 0], ["x", 7], ["x", s.w - 1], ["y", 0], ["y", s.h - 1]]) {
        const lab = a.labels.find((q) => q.axis === axis && q.value === value);
        const ink = await inkAround(page, lab.px, lab.py, 5, bg);
        expect(ink, `${axis} = ${value} is drawn`).toBeGreaterThan(40);
      }

      // Hover: the readout names the cell under the pointer, and hides off the field.
      const box = await page.locator("#view").boundingBox();
      const cx = (x) => l.ox + (x + 0.5) * l.cell;
      const cy = (y) => l.oy + (l.height - 1 - y + 0.5) * l.cell;
      await page.mouse.move(box.x + cx(3), box.y + cy(5));
      await expect(page.locator("#cellReadout")).toHaveText("(3, 5)");
      await expect(page.locator("#cellReadout")).toBeVisible();
      await shot(`axes-2d-${lv.name}-hover`);
      await page.mouse.move(box.x + cx(s.w - 1), box.y + cy(0));
      await expect(page.locator("#cellReadout")).toHaveText(`(${s.w - 1}, 0)`);
      await page.mouse.move(box.x + 4, box.y + 4);
      await expect(page.locator("#cellReadout")).toBeHidden();
      await shot(`axes-2d-${lv.name}`);
    });

    test(`3D ${lv.name}: numbers beside the near and left edges, inside the view, also when rotated`, async ({ page, openApp, shot }) => {
      await openApp(lv.id);
      await page.waitForFunction(() => window.swarm.renderer.r3 && window.swarm.renderer.mode === "3d");
      await page.waitForFunction(() => window.swarm.state.snap?.tick === 0 && window.swarm.renderer.r3.drawnAxes);
      await page.waitForTimeout(400);
      const s = await page.evaluate(() => ({ w: window.swarm.state.snap.width, h: window.swarm.state.snap.height }));
      const info = await page.evaluate(() => {
        const r3 = window.swarm.renderer.r3;
        const c = document.querySelector("canvas.view3d");
        const H = c.clientHeight;
        return { a: r3.drawnAxes, glyphs: r3.axisGlyphs.count, W: c.clientWidth, H, sky: Math.round(Math.min(150, Math.max(56, H * 0.15))) };
      });
      expect(info.a.step).toBe(1);
      expect(info.a.x).toEqual(range(s.w));
      expect(info.a.y).toEqual(range(s.h));
      const digits = [...info.a.x, ...info.a.y].map(String).join("").length;
      expect(info.glyphs, "one glyph per digit, plus the x and y letters").toBe(digits + 2);
      // Default framing: every label on the canvas, below the sky band, above the controls.
      for (const lab of info.a.labels) {
        expect(lab.px, `${lab.axis} ${lab.value} px`).toBeGreaterThan(4);
        expect(lab.px, `${lab.axis} ${lab.value} px`).toBeLessThan(info.W - 4);
        expect(lab.py, `${lab.axis} ${lab.value} below the sky band`).toBeGreaterThan(8 + info.sky);
        expect(lab.py, `${lab.axis} ${lab.value} above the controls`).toBeLessThan(info.H - 68);
      }
      // The near-edge numbers run left to right with x; the left-edge numbers run up the screen with y.
      const xs = info.a.labels.filter((q) => q.axis === "x");
      const ys = info.a.labels.filter((q) => q.axis === "y");
      for (let i = 1; i < xs.length; i++) expect(xs[i].px).toBeGreaterThan(xs[i - 1].px);
      for (let i = 1; i < ys.length; i++) expect(ys[i].py).toBeLessThan(ys[i - 1].py);
      // The numbers sit outside the field: x 0 is below drone row 0, y 0 left of column 0.
      const pickX0 = await page.evaluate(([px, py]) => window.swarm.renderer.r3.cellAt(px, py), [xs[0].px, xs[0].py]);
      const pickY0 = await page.evaluate(([px, py]) => window.swarm.renderer.r3.cellAt(px, py), [ys[0].px, ys[0].py]);
      expect(pickX0, "x 0 lies off the field").toBeNull();
      expect(pickY0, "y 0 lies off the field").toBeNull();

      // Hover readout in 3D agrees with the renderer's picking.
      const box = await page.locator("#view").boundingBox();
      await page.mouse.move(box.x + info.W / 2, box.y + info.H / 2);
      const c = await page.evaluate(([px, py]) => window.swarm.renderer.r3.cellAt(px, py), [info.W / 2, info.H / 2]);
      await expect(page.locator("#cellReadout")).toHaveText(`(${c.x}, ${c.y})`);
      await page.mouse.move(box.x + 4, box.y + info.H - 4);
      await expect(page.locator("#cellReadout")).toBeHidden();
      await shot(`axes-3d-${lv.name}`);

      // Rotate: the labels follow the board and stay readable (turned to the camera).
      const before = info.a.labels;
      await drag(page, 260, -30);
      await page.waitForTimeout(400);
      const after = await page.evaluate(() => window.swarm.renderer.r3.drawnAxes);
      expect(after.labels.length).toBeGreaterThan(0);
      const moved = after.labels.filter((q, i) => before[i] && Math.hypot(q.px - before[i].px, q.py - before[i].py) > 10);
      expect(moved.length, "labels moved with the board").toBe(after.labels.length);
      await page.mouse.move(box.x + 4, box.y + info.H - 4);
      await shot(`axes-3d-${lv.name}-rotated`);
    });
  }
});
