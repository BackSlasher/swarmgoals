// 2-1 Night shift in the browser: ground robots (wheeled lifters) and pallets
// in both views, the starter driving into a pallet (the crash names it), the
// reference parking every robot in its bay, and sense() in the Brief's
// reference here but not in Act 1. Screenshots: nightshift-*.png.
import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures.mjs";

async function open(page, openApp, mode, route = "night-shift") {
  await openApp(route);
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe("night-shift");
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

const refText = (page) => page.evaluate(() => document.querySelector('[data-role="reference"]')?.textContent ?? "");

for (const mode of ["2d", "3d"]) {
  test(`Night shift (${mode}): ground robots and pallets; the reference parks every robot in its bay`, async ({ page, openApp, shot }) => {
    test.setTimeout(90_000);
    await open(page, openApp, mode);
    const snap = await page.evaluate(() => window.swarm.state.snap);
    expect(snap.chassis).toBe("ground");
    expect(snap.pallets.length).toBe(16); // Test 1: eight pallets
    expect(snap.sensorRange).toBe(2);
    await shot(`nightshift-${mode}-start`);
    const solution = await readFile("/harness/solutions/night_shift.js", "utf8");
    await page.evaluate((c) => {
      window.swarm.editor.setCode(c);
      window.swarm.load();
    }, solution);
    await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
    await setSpeed(page, 6);
    await page.locator("#run").click();
    await page.waitForFunction(() => (window.swarm.state.snap?.tick ?? 0) >= 3);
    await page.locator("#pause").click();
    await page.waitForFunction(() => window.swarm.state.runState === "paused");
    await page.waitForTimeout(500);
    await shot(`nightshift-${mode}-midrun`);
    await setSpeed(page, 100);
    await page.locator("#run").click();
    await expect(page.locator('[data-toast="verdict"].success')).toBeVisible({ timeout: 60_000 });
    const at = await page.evaluate(() => window.swarm.state.snap.drones.map((d) => ({ x: d.x, y: d.y })));
    const bays = await page.evaluate(() => window.swarm.ctx.level.config.plan);
    expect(at).toEqual(bays.map((b) => ({ x: b.x, y: b.y }))); // robot i in bay i
    await page.waitForTimeout(600);
    await shot(`nightshift-${mode}-end`);
  });
}

test("Night shift: the starter drives straight into a pallet, and the crash says so", async ({ page, openApp, shot }) => {
  test.setTimeout(60_000);
  await open(page, openApp, "3d");
  await setSpeed(page, 10);
  await page.locator("#run").click();
  const toast = page.locator('[data-toast="crash"]');
  await expect(toast).toBeVisible({ timeout: 30_000 });
  await expect(toast).toContainText("hit a pallet");
  expect(await page.evaluate(() => window.swarm.state.snap.tick)).toBeLessThanOrEqual(4);
  await page.waitForTimeout(1600); // past the burst
  await shot("nightshift-starter-crash");
});

test("Night shift: sense() is in the Brief's reference and loads; in First light it isn't there yet", async ({ page, openApp }) => {
  await open(page, openApp, "2d");
  const ref = await refText(page);
  expect(ref).toContain("sense()");
  expect(ref).toContain('"pallet"');
  await page.evaluate(() => window.swarm.editor.setCode("function step() {\n  if (sense().length === 0) move(0, 1);\n}\n"));
  await page.waitForTimeout(800); // the live check runs 400 ms after an edit
  await expect(page.locator("#editor .cm-lintRange-error")).toHaveCount(0);

  await openApp("first-light");
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe("first-light");
  expect(await refText(page)).not.toContain("sense()");
  await page.evaluate(() => window.swarm.editor.setCode("function step() {\n  if (sense().length === 0) move(0, 1);\n}\n"));
  const under = page.locator("#editor .cm-lintRange-error");
  await expect(under).toHaveText("sense");
  await under.hover();
  await expect(page.locator(".cm-tooltip-lint")).toContainText("`sense()` isn't available yet: it arrives in 2-1 Night shift");
});
