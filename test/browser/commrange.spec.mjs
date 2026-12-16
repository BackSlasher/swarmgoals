// The selected drone's comm range: a faint square of the cells neighbors() can
// see (Chebyshev radius comm.range), drawn for the selected drone only, in both
// views. The brief's stats line names the range.
import { expect, test } from "./fixtures.mjs";

/** RGB of the 2D canvas pixel at a canvas-relative CSS position. */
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

/** The expected square for drone `id` and two empty, target-free cells: one inside it, one just outside. */
async function probe(page, id) {
  return page.evaluate((id) => {
    const s = window.swarm.state.snap;
    const r = s.commRange;
    const d = s.drones.find((q) => q.id === id);
    const clip = { x0: Math.max(0, d.x - r), y0: Math.max(0, d.y - r), x1: Math.min(s.width - 1, d.x + r), y1: Math.min(s.height - 1, d.y + r) };
    const busy = (x, y) => s.drones.some((q) => q.x === x && q.y === y) || (s.goal.targets ?? []).some((t) => t.x === x && t.y === y);
    let inside = null;
    let outside = null;
    for (let y = 0; y < s.height; y++)
      for (let x = 0; x < s.width; x++) {
        if (busy(x, y)) continue;
        const cheb = Math.max(Math.abs(x - d.x), Math.abs(y - d.y));
        if (!inside && cheb >= 2 && cheb <= r - 1) inside = { x, y };
        if (!outside && cheb === r + 1) outside = { x, y };
      }
    return { range: r, clip, inside, outside };
  }, id);
}

test.describe("comm range square", () => {
  test("2D: drawn around the selected drone only, gone on deselect; the brief names the range", async ({ page, openApp, shot }) => {
    await page.addInitScript(() => localStorage.setItem("swarmgoals.ui.v1", JSON.stringify({ view: "2d" })));
    await openApp("first-light");
    await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe("first-light");
    await page.waitForFunction(() => window.swarm.state.snap?.tick === 0 && window.swarm.renderer.layout().cell > 2);
    await expect(page.locator(".lp-hist")).toContainText("8 drones, comm range 3, time limit");

    const id = 4;
    const p = await probe(page, id);
    expect(p.range).toBe(3);
    expect(p.inside, "an empty cell inside the range").not.toBeNull();
    expect(p.outside, "an empty cell just outside the range").not.toBeNull();
    const l = await page.evaluate(() => window.swarm.renderer.layout());
    const centre = (c) => [l.ox + (c.x + 0.5) * l.cell, l.oy + (l.height - 1 - c.y + 0.5) * l.cell];

    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.swarm.renderer.r2.drawnCommRange)).toBeNull();
    const before = { inside: await pixel(page, ...centre(p.inside)), outside: await pixel(page, ...centre(p.outside)) };

    await page.evaluate((id) => window.swarm.selectDrone(id), id);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.swarm.renderer.r2.drawnCommRange)).toEqual(p.clip);
    const inside = await pixel(page, ...centre(p.inside));
    expect(inside, `cell (${p.inside.x}, ${p.inside.y}) is tinted`).not.toEqual(before.inside);
    // faint: a light tint, not a solid fill
    const diff = Math.max(...inside.map((v, i) => Math.abs(v - before.inside[i])));
    expect(diff, "the tint is faint").toBeLessThan(40);
    expect(await pixel(page, ...centre(p.outside)), `cell (${p.outside.x}, ${p.outside.y}) outside is untouched`).toEqual(before.outside);
    await shot("commrange-2d");

    await page.evaluate(() => window.swarm.selectDrone(null));
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.swarm.renderer.r2.drawnCommRange)).toBeNull();
    expect(await pixel(page, ...centre(p.inside)), "gone on deselect").toEqual(before.inside);
  });

  test("2D: the square follows the selected drone as it moves", async ({ page, openApp }) => {
    await page.addInitScript(() => localStorage.setItem("swarmgoals.ui.v1", JSON.stringify({ view: "2d" })));
    await openApp("first-light");
    await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
    await page.evaluate(() => window.swarm.selectDrone(1));
    for (let i = 0; i < 4; i++) {
      const t = await page.evaluate(() => window.swarm.state.snap.tick);
      await page.locator("#step").click();
      await page.waitForFunction((t) => window.swarm.state.snap?.tick > t, t);
    }
    await page.waitForTimeout(400); // let the glide finish
    const p = await probe(page, 1);
    expect(await page.evaluate(() => window.swarm.renderer.r2.drawnCommRange)).toEqual(p.clip);
  });

  test("3D: a flat square on the floor for the selected drone only", async ({ page, openApp, shot }) => {
    await openApp("first-light");
    await page.waitForFunction(() => window.swarm.renderer.r3 && window.swarm.renderer.mode === "3d");
    await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
    await page.waitForTimeout(400);
    const hidden = () => page.evaluate(() => ({ rect: window.swarm.renderer.r3.drawnCommRange, visible: window.swarm.renderer.r3.range.visible }));
    expect(await hidden()).toEqual({ rect: null, visible: false });

    const id = 4;
    const p = await probe(page, id);
    const rendered = await page.evaluate(() => window.swarm.renderer.r3.stats.rendered);
    await page.evaluate((id) => window.swarm.selectDrone(id), id);
    await page.waitForFunction((n) => window.swarm.renderer.r3.stats.rendered > n, rendered);
    await page.waitForTimeout(300);
    const shown = await page.evaluate(() => {
      const r3 = window.swarm.renderer.r3;
      return { rect: r3.drawnCommRange, visible: r3.range.visible, scale: [r3.range.scale.x, r3.range.scale.z] };
    });
    expect(shown.rect).toEqual(p.clip);
    expect(shown.visible).toBe(true);
    expect(shown.scale).toEqual([p.clip.x1 - p.clip.x0 + 1, p.clip.y1 - p.clip.y0 + 1]);
    await shot("commrange-3d");

    await page.evaluate(() => window.swarm.selectDrone(null));
    await page.waitForTimeout(300);
    expect(await hidden()).toEqual({ rect: null, visible: false });
  });
});
