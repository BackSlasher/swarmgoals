// 1-8 Merge (id dibs) and 1-7 Right of way in the browser: the drones start
// scattered over the water (random spawn in a zone), Merge's starter crashes on
// Test 1, and the references land everyone on the pier before curfew.
// Screenshots of the start, mid-run and the end, in 3D and 2D: dibs-*.png.
import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures.mjs";

async function openDibs(page, openApp, mode, id = "dibs") {
  await openApp(id);
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe(id);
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

test("Merge: the starter crashes on Test 1", async ({ page, openApp, shot }) => {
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
  test(`Merge (${mode}): the reference lands everyone on the pier before curfew`, async ({ page, openApp, shot }) => {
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
    const at = await page.evaluate(() => window.swarm.state.snap.drones.map((d) => ({ x: d.x, y: d.y })));
    const berths = await page.evaluate(() => window.swarm.ctx.level.tests[0].plan);
    expect(at).toEqual(berths.map((b) => ({ x: b.x, y: b.y }))); // drone i on berth i
    await page.waitForTimeout(600);
    await shot(`dibs-${mode}-end`);
  });
}

test("Right of way: the reference lands everyone on the pier, no radio", async ({ page, openApp, shot }) => {
  test.setTimeout(90_000);
  await openDibs(page, openApp, "3d", "right-of-way");
  const solution = await readFile("/harness/solutions/right_of_way.js", "utf8");
  await page.evaluate((c) => {
    window.swarm.editor.setCode(c);
    window.swarm.load();
  }, solution);
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
  await setSpeed(page, 100);
  await page.locator("#run").click();
  await expect(page.locator('[data-toast="verdict"].success')).toBeVisible({ timeout: 60_000 });
  const ys = await page.evaluate(() => window.swarm.state.snap.drones.map((d) => d.y));
  expect(ys).toEqual(ys.map(() => 0));
  await page.waitForTimeout(600);
  await shot("right-of-way-end");
});
