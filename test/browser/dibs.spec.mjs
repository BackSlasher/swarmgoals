// 1-7 Dibs in the browser: the drones start scattered over the water (random
// spawn in a zone), the starter crashes on Test 1, and the reference solution
// lands everyone on the pier before curfew. Screenshots of the start, mid-run
// and the end, in 3D and 2D: dibs-*.png.
import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures.mjs";

async function openDibs(page, openApp, mode) {
  await openApp("dibs");
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe("dibs");
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0 && window.swarm.renderer.layout().cell > 2);
  const now = await page.evaluate(() => window.swarm.renderer.mode);
  if (now !== mode) await page.locator("#viewToggle").click();
  await expect.poll(() => page.evaluate(() => window.swarm.renderer.mode)).toBe(mode);
  await page.waitForTimeout(400);
}

const setSpeed = (page, v) =>
  page.evaluate((v) => {
    const s = document.querySelector("#speed");
    s.value = String(v);
    s.dispatchEvent(new Event("input"));
  }, v);

test("Dibs: the starter crashes on Test 1", async ({ page, openApp, shot }) => {
  test.setTimeout(60_000);
  await openDibs(page, openApp, "3d");
  // scattered over the water, nobody on the pier
  const ys = await page.evaluate(() => window.swarm.state.snap.drones.map((d) => d.y));
  expect(ys.length).toBe(8);
  expect(ys.every((y) => y >= 2)).toBe(true);
  await setSpeed(page, 60);
  await page.locator("#run").click();
  await expect(page.locator('[data-toast="crash"]')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1600); // past the burst
  await shot("dibs-starter-crash");
});

for (const mode of ["3d", "2d"]) {
  test(`Dibs (${mode}): the reference lands everyone on the pier before curfew`, async ({ page, openApp, shot }) => {
    test.setTimeout(90_000);
    await openDibs(page, openApp, mode);
    await shot(`dibs-${mode}-start`);
    const solution = await readFile("/harness/solutions/dibs.js", "utf8");
    await page.evaluate((c) => {
      window.swarm.editor.setCode(c);
      window.swarm.load();
    }, solution);
    await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
    await setSpeed(page, 20);
    await page.locator("#run").click();
    await page.waitForFunction(() => (window.swarm.state.snap?.tick ?? 0) >= 14);
    await page.locator("#pause").click();
    await page.waitForFunction(() => window.swarm.state.runState === "paused");
    await page.waitForTimeout(400);
    await shot(`dibs-${mode}-midrun`);
    await setSpeed(page, 100);
    await page.locator("#run").click();
    await expect(page.locator('[data-toast="verdict"].success')).toBeVisible({ timeout: 60_000 });
    const ys = await page.evaluate(() => window.swarm.state.snap.drones.map((d) => d.y));
    expect(ys).toEqual(ys.map(() => 0));
    await page.waitForTimeout(600);
    await shot(`dibs-${mode}-end`);
  });
}
