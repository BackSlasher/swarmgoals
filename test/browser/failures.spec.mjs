// Level-caused failures (The show must go on): a drone that fails mid-show
// fades out with a small spark and vanishes, the run goes on, the timeline
// marks the failure, the status bar counts it and the Drone tab says why.
// Saves screenshots of the start, the failure as it happens, and the end.
import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures.mjs";

async function open(page, openApp, route, mode) {
  await openApp(route);
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
  if ((await page.evaluate(() => window.swarm.renderer.mode)) !== mode) await page.locator("#viewToggle").click();
  await expect.poll(() => page.evaluate(() => window.swarm.renderer.mode)).toBe(mode);
  const solution = await readFile("/harness/solutions/the_show_must_go_on.js", "utf8");
  await page.evaluate((c) => window.swarm.editor.setCode(c), solution);
  await page.locator("#reset").click();
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0 && window.swarm.state.runState === "idle");
}

const setSpeed = (page, v) =>
  page.evaluate((v) => {
    const s = document.querySelector("#speed");
    s.value = String(v);
    s.dispatchEvent(new Event("input"));
  }, v);

/** Run to the end of the show, then rewind to `tick` (the run is deterministic). */
async function runThenRewind(page, tick) {
  await setSpeed(page, 80);
  await page.locator("#run").click();
  await page.waitForFunction(() => window.swarm.state.runState === "ended", null, { timeout: 60_000 });
  await page.evaluate((t) => window.swarm.rewind(t), tick);
  await page.waitForFunction((t) => window.swarm.state.snap?.tick === t && window.swarm.state.runState === "paused", tick, { timeout: 30_000 });
  await closeVerdict(page);
}

/** The run reached the goal, so Submit ran and a verdict toast covers the field: close it for the screenshots. */
async function closeVerdict(page) {
  await page.waitForFunction(() => !!document.querySelector(".toast"), null, { timeout: 30_000 }).catch(() => {});
  await page.evaluate(() => window.swarm.toasts.close("verdict"));
  await page.waitForTimeout(300);
}

const lostIds = (page) => page.evaluate(() => window.swarm.state.snap.drones.filter((d) => d.lost).map((d) => d.id));

test.describe("level-caused failures", () => {
  test("The show must go on, Test 1 in 2D: the right end fails after the first photograph; the show goes on", async ({ page, openApp, shot }) => {
    test.setTimeout(150_000);
    await open(page, openApp, "the-show-must-go-on/test-1", "2d");
    await page.waitForTimeout(300);
    await shot("showgoes-start-2d");
    await runThenRewind(page, 19);
    const outcome = await page.evaluate(() => window.swarm.state.snap.outcome);
    expect(outcome).toBeNull(); // rewound: not ended
    expect(await lostIds(page)).toEqual([]);
    // The first photograph is at tick 17; three ticks later the drone at the right end (12, 3) fails.
    const victim = await page.evaluate(() => window.swarm.state.snap.drones.find((d) => d.x === 12 && d.y === 3).id);
    await page.locator("#step").click();
    await page.waitForFunction(() => window.swarm.state.snap?.tick === 20);
    await page.waitForTimeout(180); // mid-fade
    await shot("showgoes-failing-2d");
    expect(await lostIds(page)).toEqual([victim]);
    expect(await page.evaluate(() => window.swarm.state.snap.outcome)).toBeNull();
    // The status bar counts it; the timeline marks it.
    await expect(page.locator("#status")).toContainText("1 lost");
    await expect(page.locator("#scrub")).toHaveAttribute("data-failures", /\b20\b/);
    // The Drone tab says what happened, and that it wasn't the player's code.
    await page.evaluate((id) => window.swarm.selectDrone(id), victim);
    await page.evaluate(() => window.swarm.showTab("inspector"));
    await expect(page.locator("#dock .insp-head .pill")).toHaveText("LOST");
    await expect(page.locator("#dock")).toContainText("battery failure at tick 20");
    await expect(page.locator("#dock")).toContainText("not your code");
    // A tick later the neighbour behind the hole is on its way up the chain.
    await page.locator("#step").click();
    await page.waitForFunction(() => window.swarm.state.snap?.tick === 21);
    await page.waitForTimeout(800);
    await shot("showgoes-closing-ranks-2d");
    // And the run ends with the third photograph.
    await setSpeed(page, 60);
    await page.locator("#run").click();
    await page.waitForFunction(() => window.swarm.state.runState === "ended", null, { timeout: 60_000 });
    expect(await page.evaluate(() => window.swarm.state.snap.outcome)).toEqual({ kind: "goal", tick: 63 });
    expect((await lostIds(page)).length).toBe(3);
    await expect(page.locator("#status")).toContainText("3 lost");
    await closeVerdict(page);
    await shot("showgoes-end-2d");
  });

  test("The show must go on, Test 3 in 3D: two neighbours fail at once after the second photograph", async ({ page, openApp, shot }) => {
    test.setTimeout(150_000);
    await open(page, openApp, "the-show-must-go-on/test-3", "3d");
    await page.waitForTimeout(500);
    await shot("showgoes-start-3d");
    // Second photograph at tick 34 (measured); two drones fail at tick 37.
    await runThenRewind(page, 36);
    expect((await lostIds(page)).length).toBe(1);
    await page.locator("#step").click();
    await page.waitForFunction(() => window.swarm.state.snap?.tick === 37);
    await page.waitForTimeout(200);
    await shot("showgoes-failing-3d");
    expect((await lostIds(page)).length).toBe(3);
    await page.locator("#run").click();
    await page.waitForFunction(() => window.swarm.state.runState === "ended", null, { timeout: 60_000 });
    await closeVerdict(page);
    await page.waitForTimeout(500);
    await shot("showgoes-end-3d");
  });
});
