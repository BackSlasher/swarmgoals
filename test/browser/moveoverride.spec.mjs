// A play-tester's First light code that "spreads to the right width and gets stuck":
// the editor flags the forward move() that a later move(0, 0) replaced.
import { test, expect } from "./fixtures.mjs";

const STUCK = `function step() {
  const me = plan()[id()];
  const { x, y } = pos();
  light(me.r, me.g, me.b);
  if (y < me.y) {
    move(0, 1); // fly one cell forward
  }

  move (me.x-x,0);
}
`;

test("a forward move replaced by move(0, 0) is flagged in the editor and inspector", async ({ page, openApp, shot }) => {
  await openApp("first-light");
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
  await page.evaluate((c) => { window.swarm.editor.setCode(c); window.swarm.load(); }, STUCK);
  await page.locator("#run").click();
  await page.waitForFunction(() => window.swarm.state.snap?.tick >= 12);
  await page.locator("#pause").click();
  const marker = page.locator(".cm-lint-marker-warning");
  await expect(marker.first()).toBeVisible();
  await page.evaluate(() => window.swarm.selectDrone(1));
  await expect(page.locator(".insp-override.warn")).toContainText("replaced by");
  await marker.first().hover();
  await expect(page.locator(".cm-tooltip-lint")).toContainText("Only the last move() in a tick counts");
  await shot("move-override-flagged");
});
