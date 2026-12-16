// Coordinate axes on the field: an x / y arrow pair from just outside the
// origin corner with a small "(0, 0)" label beside its start (no cell numbers),
// and an "(x, y)" readout of the hovered cell, in both views. The renderers
// expose what they drew as drawnAxes (the label's box and the arrows, in
// canvas-relative CSS px). Saves screenshots of First light and Head count in
// 2D, in 3D at the default view, and rotated.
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

/** The corners and centre of a drawn box { px, py, w, h }, pulled in by 1 px. */
const boxPoints = (o) => [
  [o.px, o.py],
  ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sy]) => [o.px + sx * (o.w / 2 - 1), o.py + sy * (o.h / 2 - 1)]),
];

test.describe("field axes", () => {
  for (const lv of LEVELS) {
    test(`2D ${lv.name}: arrows and "(0, 0)" just outside the origin corner, no numbers; hover names the cell`, async ({ page, openApp, shot }) => {
      await page.addInitScript(() => localStorage.setItem("swarmgoals.ui.v1", JSON.stringify({ view: "2d" })));
      await openApp(lv.id);
      await page.waitForFunction(() => window.swarm.state.snap?.tick === 0 && window.swarm.renderer.r2.drawnAxes);
      await page.waitForTimeout(300);
      const s = await page.evaluate(() => ({ w: window.swarm.state.snap.width, h: window.swarm.state.snap.height }));
      const l = await page.evaluate(() => window.swarm.renderer.layout());
      const a = await page.evaluate(() => window.swarm.renderer.r2.drawnAxes);
      expect(Object.keys(a).sort(), "only the origin label and the arrows").toEqual(["arrows", "origin"]);

      const bottom = l.oy + l.height * l.cell;
      const rim = Math.max(3, Math.min(10, l.cell * 0.25));
      // The arrows start just outside the corner (below and left of the rim) and point +x and +y.
      const st = a.arrows.start;
      expect(st.px).toBeLessThan(l.ox - rim);
      expect(st.px).toBeGreaterThan(l.ox - rim - 12);
      expect(st.py).toBeGreaterThan(bottom + rim);
      expect(st.py).toBeLessThan(bottom + rim + 12);
      expect(a.arrows.x.px).toBeGreaterThan(st.px + 30);
      expect(a.arrows.x.py).toBe(st.py);
      expect(a.arrows.y.py).toBeLessThan(st.py - 30);
      expect(a.arrows.y.px).toBe(st.px);
      // "(0, 0)" right under the arrows' start, below the rim: off the board, so it can't cover a drone or a tile.
      const o = a.origin;
      expect(o.w).toBeGreaterThan(15);
      expect(o.py - o.h / 2, "label below the arrows' start").toBeGreaterThan(st.py);
      expect(o.py - o.h / 2 - st.py, "label next to the arrows' start").toBeLessThan(10);
      expect(Math.abs(o.px - o.w / 2 - st.px), "label starts by the dot").toBeLessThan(6);
      expect(o.py - o.h / 2, "label below the rim").toBeGreaterThan(bottom + rim);
      // Drawn there: ink in the label's box and at the arrows' start, faint against the background.
      const bg = await pixel(page, 3, 3); // the canvas background, outside the board
      expect(await inkAround(page, o.px, o.py, Math.min(o.w, o.h) / 2, bg), "(0, 0) is drawn").toBeGreaterThan(40);
      expect(await inkAround(page, st.px, st.py, 3, bg), "the arrows' start is drawn").toBeGreaterThan(40);
      // No numbers along the edges any more: the space under column 7 and beside row 7 is blank.
      const blankX = await inkAround(page, l.ox + 7.5 * l.cell, bottom + rim + 18, 4, bg);
      const blankY = await inkAround(page, l.ox - rim - 18, l.oy + (l.height - 1 - 7 + 0.5) * l.cell, 4, bg);
      expect(blankX, "no x number under column 7").toBeLessThan(12);
      expect(blankY, "no y number beside row 7").toBeLessThan(12);
      // The gutter is small: the board takes nearly all the room left of it and below it.
      expect(l.ox - rim, "small left gutter").toBeLessThan(70);

      // Hover: the readout names the cell under the pointer, and hides off the field (also over "(0, 0)").
      const box = await page.locator("#view").boundingBox();
      const cx = (x) => l.ox + (x + 0.5) * l.cell;
      const cy = (y) => l.oy + (l.height - 1 - y + 0.5) * l.cell;
      await page.mouse.move(box.x + cx(3), box.y + cy(5));
      await expect(page.locator("#cellReadout")).toHaveText("(3, 5)");
      await expect(page.locator("#cellReadout")).toBeVisible();
      await shot(`axes-2d-${lv.name}-hover`);
      await page.mouse.move(box.x + cx(s.w - 1), box.y + cy(0));
      await expect(page.locator("#cellReadout")).toHaveText(`(${s.w - 1}, 0)`);
      await page.mouse.move(box.x + o.px, box.y + o.py);
      await expect(page.locator("#cellReadout"), "the origin label is off the field").toBeHidden();
      await page.mouse.move(box.x + 4, box.y + 4);
      await expect(page.locator("#cellReadout")).toBeHidden();
      await shot(`axes-2d-${lv.name}`);
    });

    test(`3D ${lv.name}: arrows and "(0, 0)" beside the origin corner, off the field, also when rotated`, async ({ page, openApp, shot }) => {
      await openApp(lv.id);
      await page.waitForFunction(() => window.swarm.renderer.r3 && window.swarm.renderer.mode === "3d");
      await page.waitForFunction(() => window.swarm.state.snap?.tick === 0 && window.swarm.renderer.r3.drawnAxes);
      await page.waitForTimeout(400);
      const info = await page.evaluate(() => {
        const r3 = window.swarm.renderer.r3;
        const c = document.querySelector("canvas.view3d");
        const H = c.clientHeight;
        return { a: r3.drawnAxes, glyphs: r3.axisGlyphs.count, W: c.clientWidth, H, sky: Math.round(Math.min(150, Math.max(56, H * 0.15))) };
      });
      expect(info.glyphs, "the glyphs of (0,0) plus the x and y letters").toBe(7);
      const o = info.a.origin;
      const st = info.a.arrows.start;
      // Default framing: the label and the arrows on the canvas, below the sky band, above the controls.
      for (const [name, p] of [["(0, 0)", o], ["arrows' start", st], ["x tip", info.a.arrows.x], ["y tip", info.a.arrows.y]]) {
        expect(p.px, `${name} px`).toBeGreaterThan(4);
        expect(p.px, `${name} px`).toBeLessThan(info.W - 4);
        expect(p.py, `${name} below the sky band`).toBeGreaterThan(8 + info.sky);
        expect(p.py, `${name} above the controls`).toBeLessThan(info.H - 68);
      }
      // The arrows point right (+x) and up the screen (+y); the label sits right by their start, under it.
      expect(info.a.arrows.x.px).toBeGreaterThan(st.px + 20);
      expect(info.a.arrows.y.py).toBeLessThan(st.py - 20);
      expect(Math.hypot(o.px - st.px, o.py - st.py), "(0, 0) next to the arrows' start").toBeLessThan(45);
      expect(o.py).toBeGreaterThan(st.py);
      // Off the field: no cell under any part of the label.
      const offField = async (box) =>
        page.evaluate((pts) => pts.every(([px, py]) => window.swarm.renderer.r3.cellAt(px, py) === null), boxPoints(box));
      expect(await offField(o), "(0, 0) lies off the field").toBe(true);

      // Hover readout in 3D agrees with the renderer's picking.
      const box = await page.locator("#view").boundingBox();
      await page.mouse.move(box.x + info.W / 2, box.y + info.H / 2);
      const c = await page.evaluate(([px, py]) => window.swarm.renderer.r3.cellAt(px, py), [info.W / 2, info.H / 2]);
      await expect(page.locator("#cellReadout")).toHaveText(`(${c.x}, ${c.y})`);
      await page.mouse.move(box.x + 4, box.y + info.H - 4);
      await expect(page.locator("#cellReadout")).toBeHidden();
      await shot(`axes-3d-${lv.name}`);

      // Rotate: the label and arrows follow the board, and the label stays off the field.
      await drag(page, 260, -30);
      await page.waitForTimeout(400);
      const after = await page.evaluate(() => window.swarm.renderer.r3.drawnAxes);
      expect(Math.hypot(after.origin.px - o.px, after.origin.py - o.py), "label moved with the board").toBeGreaterThan(10);
      expect(Math.hypot(after.arrows.start.px - st.px, after.arrows.start.py - st.py), "arrows moved with the board").toBeGreaterThan(10);
      expect(await offField(after.origin), "(0, 0) still off the field").toBe(true);
      await page.mouse.move(box.x + 4, box.y + info.H - 4);
      await shot(`axes-3d-${lv.name}-rotated`);
    });
  }
});
