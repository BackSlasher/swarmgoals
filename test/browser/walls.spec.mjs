// The Walls sandbox premade runs scripts/walls.js: two groups split by a wall
// meet through the gap and settle into one cluster, with no crash. The run
// itself is checked over many seeds in test/levels/walls-script.test.ts; this
// checks the page runs it, and takes the start, the meeting and the end.
import { expect, test } from "./fixtures.mjs";

/** Comm-connected components and bounding box of the current snapshot. */
async function shape(page) {
  return page.evaluate(() => {
    const s = window.swarm.state.snap;
    const ds = s.drones;
    const seen = ds.map(() => false);
    let components = 0;
    for (let i = 0; i < ds.length; i++) {
      if (seen[i]) continue;
      components++;
      seen[i] = true;
      const stack = [i];
      while (stack.length) {
        const a = ds[stack.pop()];
        ds.forEach((b, j) => {
          if (!seen[j] && Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= s.commRange) {
            seen[j] = true;
            stack.push(j);
          }
        });
      }
    }
    const xs = ds.map((d) => d.x);
    const ys = ds.map((d) => d.y);
    return {
      tick: s.tick,
      outcome: s.outcome?.kind ?? null,
      components,
      box: Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) + 1,
      inGap: ds.filter((d) => d.x === 14 || d.x === 15).length,
    };
  });
}

test("Walls: the two groups meet through the gap and end in one cluster", async ({ page, openApp, shot }) => {
  test.setTimeout(120_000);
  await openApp("sandbox/walls");
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
  await page.waitForTimeout(300);
  expect((await shape(page)).components, "the halves start apart").toBeGreaterThan(1);
  await shot("walls-start");

  // Step until drones are in the gap.
  for (let i = 0; i < 200; i++) {
    const s = await shape(page);
    if (s.inGap >= 3) break;
    await page.locator("#step").click();
    await page.waitForFunction((t) => window.swarm.state.snap?.tick > t, s.tick);
  }
  const meeting = await shape(page);
  expect(meeting.outcome).toBe(null);
  expect(meeting.inGap).toBeGreaterThanOrEqual(3);
  await page.waitForTimeout(400); // let the glide finish
  await shot("walls-gap");

  await page.locator("#run").click();
  await page.waitForFunction(() => window.swarm.state.snap?.tick >= 300 || window.swarm.state.snap?.outcome, null, { timeout: 90_000 });
  await page.locator("#pause").click();
  const end = await shape(page);
  test.info().annotations.push({ type: "walls end", description: JSON.stringify(end) });
  expect(end.outcome === null || end.outcome === "timeout", JSON.stringify(end)).toBe(true);
  expect(end.components).toBe(1);
  expect(end.box).toBeLessThanOrEqual(7);
  await page.waitForTimeout(400);
  await shot("walls-cluster");
});
