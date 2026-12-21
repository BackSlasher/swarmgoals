// 1-12 Musical chairs and 1-13 Encore in the browser: the reference runs to
// the goal on Test 1 (Results says Solved), then is rewound to mid-run.
// Screenshots in 2D and 3D, mid-run and at the goal: encore-*.png and
// musical-chairs-*.png. Encore's drone count varies by test (the pad follows
// the shown test), its plan is nested (plan().faces) and its Brief gives the range.
import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures.mjs";

async function open(page, openApp, route, id, mode) {
  await openApp(route);
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe(id);
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0 && window.swarm.renderer.layout().cell > 2);
  if ((await page.evaluate(() => window.swarm.renderer.mode)) !== mode) await page.locator("#viewToggle").click();
  await expect.poll(() => page.evaluate(() => window.swarm.renderer.mode)).toBe(mode);
  await page.waitForTimeout(400);
}

const toggle = async (page, mode) => {
  await page.locator("#viewToggle").click();
  await expect.poll(() => page.evaluate(() => window.swarm.renderer.mode)).toBe(mode);
  await page.waitForTimeout(500);
};

const rewindTo = async (page, t) => {
  await page.evaluate((t) => window.swarm.rewind(t), t);
  await page.waitForFunction((t) => window.swarm.state.snap?.tick === t, t, { timeout: 30_000 });
  await page.waitForTimeout(400);
};

/** Run the reference to the goal on the shown test, then shoot the goal and a mid-run tick in 3D and 2D. */
async function goalAndMidRun(page, shot, { name, solution, pixels, mid }) {
  const code = await readFile(`/harness/solutions/${solution}`, "utf8");
  await page.evaluate((c) => {
    window.swarm.editor.setCode(c);
    window.swarm.load();
    const s = document.querySelector("#speed");
    s.value = "100";
    s.dispatchEvent(new Event("input"));
  }, code);
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
  await page.locator("#run").click();
  await page.waitForFunction(() => window.swarm.state.snap?.outcome?.kind === "goal", null, { timeout: 60_000 });
  await expect(page.locator('#results [data-role="verdict"]')).toContainText("Solved", { timeout: 60_000 });
  const end = await page.evaluate(() => window.swarm.state.snap.tick);
  expect(await page.evaluate(() => window.swarm.state.snap.goal.filled)).toBe(pixels);
  await page.waitForTimeout(1300);
  await shot(`${name}-goal-3d`);
  await shot(`${name}-results`, { locator: page.locator("#dock") });
  await toggle(page, "2d");
  await shot(`${name}-goal-2d`);
  await rewindTo(page, mid);
  const m = await page.evaluate(() => ({ outcome: window.swarm.state.snap.outcome, filled: window.swarm.state.snap.goal.filled }));
  expect(m.outcome).toBeNull();
  expect(m.filled).toBeGreaterThan(0);
  expect(m.filled).toBeLessThan(pixels);
  await shot(`${name}-midrun-2d`);
  await toggle(page, "3d");
  await shot(`${name}-midrun-3d`);
  return end;
}

test("Musical chairs: the greedy reference fills the clock face; 2D and 3D, mid-run and at the goal", async ({ page, openApp, shot }) => {
  test.setTimeout(120_000);
  await open(page, openApp, "musical-chairs", "musical-chairs", "3d");
  await shot("musical-chairs-start-3d");
  const end = await goalAndMidRun(page, shot, { name: "musical-chairs", solution: "musical_chairs.js", pixels: 12, mid: 22 });
  expect(end).toBe(46);
});

test("Musical chairs: a fresh player gets the route() starter; the Brief lists route(), and The show must go on doesn't have it", async ({ page, openApp, shot }) => {
  await open(page, openApp, "musical-chairs", "musical-chairs", "2d");
  const code = await page.evaluate(() => window.swarm.editor.code);
  expect(code.startsWith("// Musical chairs\n// Run Test 2: ")).toBe(true);
  expect(code).toContain("const wants = route(p.x, p.y, []); // TODO: the cells to avoid, in place of []");
  await page.waitForTimeout(800); // the live check runs 400 ms after an edit
  await expect(page.locator("#editor .cm-lintRange-error")).toHaveCount(0);
  const ref = () => page.evaluate(() => document.querySelector('[data-role="reference"]')?.textContent ?? "");
  expect(await ref()).toContain("route(x, y, avoid)");
  await shot("musical-chairs-starter");
  await openApp("the-show-must-go-on");
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe("the-show-must-go-on");
  await page.evaluate(() => window.swarm.editor.setCode("function step() {\n  const s = route(1, 2, []);\n}\n"));
  const under = page.locator("#editor .cm-lintRange-error");
  await expect(under).toHaveText("route");
  await under.hover();
  await expect(page.locator(".cm-tooltip-lint")).toContainText("`route()` isn't available yet: it arrives in 1-12 Musical chairs");
  expect(await ref()).not.toContain("route(x, y, avoid)");
});

test("Encore: the drone count follows the test, the plan holds a face per count, and the reference points the hand at the count", async ({ page, openApp, shot }) => {
  test.setTimeout(150_000);
  await open(page, openApp, "encore", "encore", "3d");
  await expect(page.locator(".lp-hist")).toContainText("6 to 12 drones (it varies by test), comm range 2");
  expect(await page.evaluate(() => window.swarm.state.snap.drones.length)).toBe(7);
  await shot("encore-start-3d");
  await page.getByRole("tab", { name: "Plan" }).click();
  await shot("encore-plan-tab", { locator: page.locator("#dock") });
  const end = await goalAndMidRun(page, shot, { name: "encore", solution: "encore.js", pixels: 5, mid: 60 });
  expect(end).toBe(116);
  // Test 2 is the full house: twelve drones, the hand on 12
  await openApp("encore/test-2");
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0 && window.swarm.state.snap.drones.length === 12, null, { timeout: 30_000 });
});

/**
 * How much the floor decals change the view: draw the active renderer without
 * them and with them, and sum the colour change at points on Encore's dial (on
 * the ring between hours, and at the 3 and 9) that no drone or tile covers at tick 0.
 */
const decalContrast = (page) =>
  page.evaluate(() => {
    const sw = window.swarm.renderer;
    const three = sw.mode === "3d";
    const r = three ? sw.r3 : sw.r2;
    const canvas = three ? r.gl.domElement : r.canvas;
    const s = window.swarm.state.snap;
    const box = canvas.getBoundingClientRect();
    const toPx = (x, y) => {
      if (!three) {
        const l = sw.layout();
        return [l.ox + (x + 0.5) * l.cell, l.oy + (l.height - 1 - y + 0.5) * l.cell];
      }
      const V = r.camera.position.constructor;
      r.camera.updateMatrixWorld();
      const p = new V(x + 0.5 - s.width / 2, 0, -(y + 0.5 - s.height / 2)).project(r.camera);
      return [((p.x + 1) / 2) * box.width, ((1 - p.y) / 2) * box.height];
    };
    const pts = [45, 135, 225, 315].map((deg) => [8 + 4 * Math.sin((deg * Math.PI) / 180), 8 + 4 * Math.cos((deg * Math.PI) / 180)]);
    pts.push([12.86, 8], [3.14, 8]);
    const grab = () => {
      r.draw(performance.now());
      const c = document.createElement("canvas");
      c.width = box.width;
      c.height = box.height;
      const g = c.getContext("2d");
      g.drawImage(canvas, 0, 0, box.width, box.height);
      return pts.map(([x, y]) => {
        const [px, py] = toPx(x, y);
        const d = g.getImageData(Math.round(px) - 4, Math.round(py) - 4, 9, 9).data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
        return sum / (d.length / 4);
      });
    };
    const decals = window.swarm.ctx.level.decals ?? [];
    sw.setDecals([]);
    const off = grab();
    sw.setDecals(decals);
    const on = grab();
    return { lift: on.map((v, i) => v - off[i]), drawn: three ? r.decalMesh.visible : r.drawnDecals > 0 };
  });

test("Encore's floor has a clock dial painted on it, in 2D and 3D; other levels don't", async ({ page, openApp, shot }) => {
  test.setTimeout(90_000);
  await open(page, openApp, "encore", "encore", "3d");
  await page.waitForTimeout(600); // the display font, then the dial repainted in it
  expect(await page.evaluate(() => window.swarm.ctx.level.decals)).toEqual([{ kind: "dial", x: 8, y: 8, radius: 4 }]);
  const d3 = await decalContrast(page);
  expect(d3.drawn).toBe(true);
  for (const v of d3.lift) expect(v).toBeGreaterThan(6); // visible: brighter where the paint is
  await shot("encore-dial-3d");
  await toggle(page, "2d");
  const d2 = await decalContrast(page);
  expect(d2.drawn).toBe(true);
  for (const v of d2.lift) expect(v).toBeGreaterThan(6);
  await shot("encore-dial-2d");
  // another level: no decals in either view
  await openApp("musical-chairs");
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe("musical-chairs");
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => window.swarm.renderer.r2.drawnDecals)).toBe(0);
  await toggle(page, "3d");
  expect(await page.evaluate(() => window.swarm.renderer.r3.decalMesh.visible)).toBe(false);
});
