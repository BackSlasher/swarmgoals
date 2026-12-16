// The dock under the editor (main.ts showTab): one tab at a time, and it brings
// the right tab forward by itself when the player selects a drone, hits a
// breakpoint or loads a level. It never steals keyboard focus, and the
// collapse chevron folds it to its tab strip (an event expands it again).
import { expect, test } from "./fixtures.mjs";

const tab = (page, name) => page.getByRole("tab", { name });
const selected = (page) => page.evaluate(() => window.swarm.dockTab);

async function openLevel(page, openApp, id) {
  await openApp(id);
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe(id);
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
}

test("tabs: a level opens on the Brief; clicking a tab shows only that tab", async ({ page, openApp }) => {
  await openLevel(page, openApp, "crossing-paths");
  await expect(tab(page, /Brief/)).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#panel-level")).toBeVisible();
  await expect(page.locator("#panel-inspector")).toBeHidden();
  await tab(page, /Drone/).click();
  await expect(page.locator("#panel-inspector")).toBeVisible();
  await expect(page.locator("#panel-level")).toBeHidden();
  await expect(page.locator("#inspector")).toContainText("No drone selected");
  // the arrow keys move along the strip
  await tab(page, /Drone/).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(tab(page, /Brief/)).toHaveAttribute("aria-selected", "true");
  await expect(tab(page, /Brief/)).toBeFocused();
});

test("auto-switch: selecting a drone and hitting a breakpoint bring the Drone tab forward", async ({ page, openApp }) => {
  await openLevel(page, openApp, "crossing-paths");
  await page.evaluate(() => window.swarm.selectDrone(4));
  await expect.poll(() => selected(page)).toBe("inspector");
  await expect(page.locator("#inspectorHint")).toHaveText("#4");
  await expect(page.locator("#inspector")).toContainText("Drone #4");

  // back to the Brief, then a breakpoint pauses the run: the Drone tab comes forward
  await tab(page, /Brief/).click();
  await page.evaluate(() => {
    const ed = window.swarm.editor;
    const line = ed.code.split("\n").findIndex((l) => /^\s*light\(/.test(l)) + 1;
    ed.setCode(ed.code, [line]);
    window.swarm.load();
  });
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0 && window.swarm.state.runState === "idle");
  await page.locator("#run").click();
  await page.waitForFunction(() => window.swarm.state.runState === "break");
  await expect.poll(() => selected(page)).toBe("inspector");
  await expect(page.locator("#inspector")).toContainText("Call stack and locals");
  // the dock did not take the focus
  expect(await page.evaluate(() => document.activeElement?.closest("#dock") !== null)).toBe(false);
});

test("collapse: the chevron folds the dock to its tabs, the editor grows, an event expands it", async ({ page, openApp }) => {
  await openLevel(page, openApp, "crossing-paths");
  const editorH = () => page.locator("#editor").evaluate((e) => e.getBoundingClientRect().height);
  const before = await editorH();
  await page.locator("#dockCollapse").click();
  await expect(page.locator("#dock")).toHaveClass(/collapsed/);
  await expect(page.locator("#panel-level")).toBeHidden();
  expect(await editorH()).toBeGreaterThan(before + 150);
  // remembered across a reload
  await page.reload();
  await page.waitForFunction(() => !!window.swarm?.editor);
  await expect(page.locator("#dock")).toHaveClass(/collapsed/);
  // selecting a drone expands it on the Drone tab
  await page.evaluate(() => window.swarm.selectDrone(2));
  await expect(page.locator("#dock")).not.toHaveClass(/collapsed/);
  await expect(page.locator("#panel-inspector")).toBeVisible();
});

test("row splitter: dragging resizes the dock and is remembered; double-click resets", async ({ page, openApp }) => {
  await openLevel(page, openApp, "crossing-paths");
  const dockH = () => page.locator("#dock").evaluate((e) => Math.round(e.getBoundingClientRect().height));
  const start = await dockH();
  const s = await page.locator("#rowSplit").boundingBox();
  await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
  await page.mouse.down();
  await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2 - 120, { steps: 4 });
  await page.mouse.up();
  const dragged = await dockH();
  expect(dragged).toBeGreaterThan(start + 100);
  await page.reload();
  await page.waitForFunction(() => !!window.swarm?.editor);
  expect(Math.abs((await dockH()) - dragged)).toBeLessThan(3);
  await page.locator("#rowSplit").dblclick();
  expect(Math.abs((await dockH()) - start)).toBeLessThan(3);
});
