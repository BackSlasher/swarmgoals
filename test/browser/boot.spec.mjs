// Staggered boot (Wake-up call): drones that haven't booted yet sit powered down
// on the pad, in 2D and 3D, and the Drone tab says "booting" with the boot tick.
// Saves mid-run screenshots with some drones still booting.
import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures.mjs";

async function runTo(page, openApp, route, mode, tick) {
  await openApp(route);
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
  if ((await page.evaluate(() => window.swarm.renderer.mode)) !== mode) await page.locator("#viewToggle").click();
  await expect.poll(() => page.evaluate(() => window.swarm.renderer.mode)).toBe(mode);
  const solution = await readFile("/harness/solutions/wake_up_call.js", "utf8");
  await page.evaluate((c) => window.swarm.editor.setCode(c), solution);
  await page.locator("#run").click();
  await page.waitForFunction(() => window.swarm.state.snap?.tick >= 2, null, { timeout: 30_000 });
  await page.locator("#pause").click();
  await page.waitForFunction(() => window.swarm.state.runState === "paused");
  await page.evaluate((t) => window.swarm.rewind(t), tick);
  await page.waitForFunction((t) => window.swarm.state.snap?.tick === t, tick, { timeout: 30_000 });
  await page.waitForTimeout(500);
}

const booting = (page) => page.evaluate(() => window.swarm.state.snap.drones.filter((d) => d.booting).map((d) => d.id));

test.describe("staggered boot", () => {
  test("Wake-up call, Test 5: one drone still asleep at tick 30, in 2D and 3D, and the Drone tab says so", async ({ page, openApp, shot }) => {
    test.setTimeout(120_000);
    await runTo(page, openApp, "wake-up-call/test-5", "2d", 30);
    expect(await booting(page)).toEqual([3]);
    await page.evaluate(() => window.swarm.selectDrone(3));
    await page.evaluate(() => window.swarm.showTab("inspector"));
    const pill = page.locator("#dock .insp-head .pill");
    await expect(pill).toHaveText("booting");
    await expect(page.locator("#dock")).toContainText("until tick 91");
    await shot("boot-wake-up-call-test5-tick30-2d");
    await page.locator("#viewToggle").click();
    await expect.poll(() => page.evaluate(() => window.swarm.renderer.mode)).toBe("3d");
    await page.waitForTimeout(500);
    await shot("boot-wake-up-call-test5-tick30-3d");
  });

  test("Wake-up call, Test 4: the left half asleep while the right half shows dawn", async ({ page, openApp, shot }) => {
    test.setTimeout(120_000);
    await runTo(page, openApp, "wake-up-call/test-4", "3d", 25);
    expect((await booting(page)).length).toBe(5);
    await shot("boot-wake-up-call-test4-tick25-3d");
    await page.locator("#viewToggle").click();
    await expect.poll(() => page.evaluate(() => window.swarm.renderer.mode)).toBe("2d");
    await page.waitForTimeout(400);
    await shot("boot-wake-up-call-test4-tick25-2d");
  });
});
