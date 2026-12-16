// 1-8 Centre stage in the browser: the drone count changes per test (the pad
// follows the shown test), the Brief's technical line gives the range and the
// small radio, a second broadcast key ends the run with an error that names
// the limit, and the reference builds the 13-drone mountain. Screenshots of
// the start, mid-run and the end, in 3D and 2D: centre-*.png.
import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures.mjs";

async function openCentre(page, openApp, route, mode) {
  await openApp(route);
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe("centre-stage");
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0 && window.swarm.renderer.layout().cell > 2);
  if ((await page.evaluate(() => window.swarm.renderer.mode)) !== mode) await page.locator("#viewToggle").click();
  await expect.poll(() => page.evaluate(() => window.swarm.renderer.mode)).toBe(mode);
  await page.waitForTimeout(400);
}

const setSpeed = (page, v) =>
  page.evaluate((v) => {
    const s = document.querySelector("#speed");
    s.value = String(v);
    s.dispatchEvent(new Event("input"));
  }, v);

const loadCode = async (page, code) => {
  await page.evaluate((c) => {
    window.swarm.editor.setCode(c);
    window.swarm.load();
  }, code);
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
};

test("Centre stage: the Brief gives the drone range and the radio limit, and each test has its own swarm", async ({ page, openApp, shot }) => {
  test.setTimeout(60_000);
  await openCentre(page, openApp, "centre-stage", "2d");
  const line = page.locator(".lp-hist");
  await expect(line).toContainText("7 to 13 drones (it varies by test), comm range 2, radios carry 1 broadcast key per tick of at most 3 bytes each, time limit 60 ticks");
  await line.scrollIntoViewIfNeeded();
  await shot("centre-brief-limits");
  expect(await page.evaluate(() => window.swarm.state.snap.drones.length)).toBe(9);
  for (const [test, n] of [["test-2", 7], ["test-4", 13], ["test-5", 8]]) {
    await openCentre(page, openApp, `centre-stage/${test}`, "2d");
    await expect.poll(() => page.evaluate(() => window.swarm.state.snap.drones.length), test).toBe(n);
    expect(await page.evaluate(() => window.swarm.state.snap.goal.targets.length), test).toBe(n);
  }
});

test("Centre stage: a second broadcast key ends the run, and the crash names the radio's limit", async ({ page, openApp, shot }) => {
  test.setTimeout(60_000);
  await openCentre(page, openApp, "centre-stage", "3d");
  const starter = await page.evaluate(() => window.swarm.editor.code);
  // The obvious fix: count r the same way and send it under its own key.
  const twoKeys = starter.replace('if (l !== null) broadcast("l", l);', 'if (l !== null) broadcast("l", l);\n  if (r !== null) broadcast("r", r);').replace("    // TODO: the same for r, from the drone just to my right\n", '    if (n.dx === 1 && "r" in n.data) r = n.data.r + 1;\n').replace("  if (!seenL) l = 0; // nobody just to my left: I'm the left end\n", "  if (!seenL) l = 0; // nobody just to my left: I'm the left end\n  if (!neighbors().some((n) => n.dx === 1)) r = 0;\n");
  expect(twoKeys).not.toBe(starter);
  await loadCode(page, twoKeys);
  await setSpeed(page, 30);
  await page.locator("#run").click();
  const toast = page.locator('[data-toast="crash"]');
  await expect(toast).toBeVisible({ timeout: 30_000 });
  await expect(toast).toContainText("this level's radios carry 1 key per tick");
  await page.waitForTimeout(1600);
  await shot("centre-two-keys-crash");
});

for (const mode of ["3d", "2d"]) {
  test(`Centre stage (${mode}): the reference builds the 13-drone mountain`, async ({ page, openApp, shot }) => {
    test.setTimeout(90_000);
    await openCentre(page, openApp, "centre-stage/test-4", mode);
    expect(await page.evaluate(() => window.swarm.state.snap.drones.length)).toBe(13);
    await shot(`centre-${mode}-start`);
    await loadCode(page, await readFile("/harness/solutions/centre_stage.js", "utf8"));
    await setSpeed(page, 8);
    await page.locator("#run").click();
    await page.waitForFunction(() => (window.swarm.state.snap?.tick ?? 0) >= 10);
    await page.locator("#pause").click();
    await page.waitForFunction(() => window.swarm.state.runState === "paused");
    await page.waitForTimeout(400);
    await shot(`centre-${mode}-midrun`);
    await setSpeed(page, 100);
    await page.locator("#run").click();
    await expect(page.locator('[data-toast="verdict"].success')).toBeVisible({ timeout: 60_000 });
    const ys = await page.evaluate(() => window.swarm.state.snap.drones.map((d) => [d.x, d.y]).sort((a, b) => a[0] - b[0]).map((d) => d[1]));
    expect(ys).toEqual([1, 2, 3, 4, 5, 6, 7, 6, 5, 4, 3, 2, 1]);
    await page.waitForTimeout(600);
    await shot(`centre-${mode}-end`);
  });
}
