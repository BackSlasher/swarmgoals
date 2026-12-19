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
  expect(end).toBe(51);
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
