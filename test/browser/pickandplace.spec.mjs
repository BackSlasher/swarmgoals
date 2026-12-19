// 2-2 Pick and place in the browser: shelves (resting and carried look
// different) and the packing station in both views, the reference completing
// every order, the starter backing a shelf into the one behind it (the crash
// names it), and lift() in the Brief's reference here but gated in 2-1.
// Screenshots: pickandplace-*.png (the midrun ones show drones carrying shelves).
import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures.mjs";

async function open(page, openApp, mode) {
  await openApp("pick-and-place");
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe("pick-and-place");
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
  test(`Pick and place (${mode}): shelves and the station; the reference brings every order home`, async ({ page, openApp, shot }) => {
    test.setTimeout(120_000);
    await open(page, openApp, mode);
    const snap = await page.evaluate(() => window.swarm.state.snap);
    expect(snap.chassis).toBe("ground");
    expect(snap.shelves.length).toBe(16);
    expect(snap.stations).toEqual([6, 0]);
    expect(snap.orders.map((o) => o.shelf)).toEqual(["A", "B", "C", "D"]);
    await shot(`pickandplace-${mode}-start`);
    const solution = await readFile("/harness/solutions/pick_and_place.js", "utf8");
    await page.evaluate((c) => {
      window.swarm.editor.setCode(c);
      window.swarm.load();
    }, solution);
    await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
    await setSpeed(page, 6);
    await page.locator("#run").click();
    // pause while a drone carries its shelf round the far aisle (one at a time: the reference takes turns)
    await page.waitForFunction(() => (window.swarm.state.snap?.drones ?? []).some((d) => d.carrying && d.y === 6 && d.x >= 4), null, { timeout: 60_000 });
    await page.locator("#pause").click();
    await page.waitForFunction(() => window.swarm.state.runState === "paused");
    const mid = await page.evaluate(() => window.swarm.state.snap);
    const carried = mid.shelves.filter((s) => s.carriedBy !== null);
    expect(carried.length).toBeGreaterThanOrEqual(1);
    for (const s of carried) expect(mid.drones[s.carriedBy].carrying).toBe(s.name);
    await page.waitForTimeout(600);
    await shot(`pickandplace-${mode}-midrun`);
    await setSpeed(page, 100);
    await page.locator("#run").click();
    await expect(page.locator('[data-toast="verdict"].success')).toBeVisible({ timeout: 90_000 });
    const end = await page.evaluate(() => window.swarm.state.snap);
    expect(end.orders.every((o) => o.done)).toBe(true);
    expect(end.shelves.every((s) => s.carriedBy === null && s.x === s.hx && s.y === s.hy)).toBe(true);
    await page.waitForTimeout(600);
    await shot(`pickandplace-${mode}-end`);
  });
}

test("Pick and place: the starter backs its shelf into a resting shelf, and the crash says so", async ({ page, openApp, shot }) => {
  test.setTimeout(60_000);
  await open(page, openApp, "3d");
  await setSpeed(page, 10);
  await page.locator("#run").click();
  const toast = page.locator('[data-toast="crash"]');
  await expect(toast).toBeVisible({ timeout: 30_000 });
  await expect(toast).toContainText("drove the shelf it carries into a resting shelf");
  expect(await page.evaluate(() => window.swarm.state.snap.tick)).toBe(5);
  await page.waitForTimeout(1600);
  await shot("pickandplace-starter-crash");
});

test("Pick and place: lift() is in the Brief's reference and loads; in Night shift it isn't there yet", async ({ page, openApp }) => {
  await open(page, openApp, "2d");
  const ref = await refText(page);
  expect(ref).toContain("lift()");
  expect(ref).toContain("carrying()");
  await page.evaluate(() => window.swarm.editor.setCode("function step() {\n  if (carrying() === null) lift();\n}\n"));
  await page.waitForTimeout(800);
  await expect(page.locator("#editor .cm-lintRange-error")).toHaveCount(0);

  await openApp("night-shift");
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe("night-shift");
  expect(await refText(page)).not.toContain("lift()");
  await page.evaluate(() => window.swarm.editor.setCode("function step() {\n  lift();\n}\n"));
  const under = page.locator("#editor .cm-lintRange-error");
  await expect(under).toHaveText("lift");
  await under.hover();
  await expect(page.locator(".cm-tooltip-lint")).toContainText("`lift()` isn't available yet: it arrives in 2-2 Pick and place");
});
