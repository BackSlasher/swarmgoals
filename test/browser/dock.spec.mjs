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
  // the arrow keys move along the strip (Brief, Plan, Drone, Results)
  await tab(page, /Drone/).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(tab(page, "Plan")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#panel-plan")).toBeVisible();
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
    const line = ed.code.split("\n").findIndex((l) => /^\s*const \{ x, y \} = pos\(\)/.test(l)) + 1;
    ed.setCode(ed.code, [line]);
    window.swarm.load();
  });
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0 && window.swarm.state.runState === "idle");
  await page.locator("#run").click();
  await page.waitForFunction(() => window.swarm.state.runState === "break");
  await expect.poll(() => selected(page)).toBe("inspector");
  await expect(page.locator("#inspector")).toContainText("Call stack and locals");
  // the debug strip under the editor carries the one pause readout and the stepping buttons
  const p = await page.evaluate(() => window.swarm.state.pause);
  await expect(page.locator("#debugBar")).toHaveClass(/debugging/);
  await expect(page.locator("#debugLocation")).toHaveText(`line ${p.line} · drone #${p.droneId}`);
  await expect(page.locator("#debugBar #dbgOver")).toBeEnabled();
  await expect(page.locator("#controls .dbg")).toHaveCount(0);
  await expect(page.locator("#status")).toContainText("paused");
  await page.locator("#dbgContinue").click();
  await page.waitForFunction((prev) => window.swarm.state.pause && window.swarm.state.pause.droneId !== prev, p.droneId);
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

test("auto-switch: a crash brings Results forward with the outcome card; the chip and the tab are marked", async ({ page, openApp }) => {
  await openLevel(page, openApp, "count-off");
  await expect(page.locator("#tests [data-test]")).toHaveCount(5);
  await expect(page.locator('#tests [data-test="test-1"]')).toHaveText("1 gappy");
  await page.locator("#run").click();
  await expect(page.locator('[data-toast="crash"]')).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => selected(page)).toBe("results");
  const card = page.locator("#results .outcome.bad");
  await expect(card).toContainText("Lights out");
  await expect(card).toContainText("Test 1: gappy");
  await expect(page.locator("#resultsBadge")).toHaveText("✕");
  await expect(page.locator('#tests [data-test="test-1"]')).toHaveClass(/failed/);
  await expect(page.locator('#results tr[data-role="test-result"]').first()).toContainText("crash at tick");
  // a test row loads that test; the chips follow
  await page.locator('#results tr[data-role="test-result"]').nth(2).click();
  await expect.poll(() => page.evaluate(() => window.swarm.testIndex)).toBe(2);
  await expect(page.locator('#tests [data-test="test-3"]')).toHaveAttribute("aria-selected", "true");
  await expect(page.locator('#tests [data-test="test-3"]')).toHaveText("3 packed right");
  // a chip loads a test too
  await page.locator('#tests [data-test="test-2"]').click();
  await expect.poll(() => page.evaluate(() => window.swarm.testIndex)).toBe(1);
});

test("auto-switch: reaching the goal checks every test in Results; solved shows the verdict and scores", async ({ page, openApp }) => {
  const { readFile } = await import("node:fs/promises");
  const solution = await readFile("/harness/solutions/first_light.js", "utf8");
  await openLevel(page, openApp, "first-light");
  await page.evaluate((c) => {
    window.swarm.editor.setCode(c);
    window.swarm.load();
    const s = document.querySelector("#speed");
    s.value = "100";
    s.dispatchEvent(new Event("input"));
  }, solution);
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
  await tab(page, /Brief/).click();
  await page.locator("#run").click();
  const verdict = page.locator('#results [data-role="verdict"]');
  await expect(verdict).toContainText("Solved! Every test passes.", { timeout: 30_000 });
  await expect.poll(() => selected(page)).toBe("results");
  // code size, ticks and energy: no Drones score, since every solution flies the same fleet
  await expect(verdict.locator(".score-pill")).toHaveCount(3);
  await expect(verdict.locator(".score-pills")).not.toContainText("drones");
  await expect(verdict.locator(".best-badge")).toHaveText("new best ×3");
  await expect(page.locator("#resultsBadge")).toHaveText("✓ 1/1");
  await expect(page.locator('#tests [data-test="test-1"]')).toHaveClass(/passed/);
});

test("the ⋯ menu resets the code to the starter, after a confirm", async ({ page, openApp }) => {
  await openLevel(page, openApp, "first-light");
  const starter = await page.evaluate(() => window.swarm.editor.code);
  await page.evaluate(() => window.swarm.editor.setCode("-- mine\nfunction step() end\n"));
  await page.locator("#codeMenu").click();
  await page.getByRole("menuitem", { name: /Reset to starter code/ }).click();
  await expect(page.locator("#codeMenuList")).toContainText("Your changes are lost");
  // Escape closes without resetting
  await page.keyboard.press("Escape");
  await expect(page.locator("#codeMenuList")).toBeHidden();
  expect(await page.evaluate(() => window.swarm.editor.code)).toContain("-- mine");
  await page.locator("#codeMenu").click();
  await page.getByRole("menuitem", { name: /Reset to starter code/ }).click();
  await page.getByRole("menuitem", { name: "Reset code" }).click();
  await expect.poll(() => page.evaluate(() => window.swarm.editor.code)).toBe(starter);
  await expect(page.locator("#codeMenuList")).toBeHidden();
});

test("Brief: the story comes first, then the goal and the first hint; the story folds after the level's first run", async ({ page, openApp }) => {
  await openLevel(page, openApp, "crossing-paths");
  const brief = page.locator("#levelPanel .lp-brief");
  const order = await brief.evaluate((b) => [...b.children].map((c) => c.dataset.role ?? c.className));
  // the plan has its own tab: the Brief keeps a one-line pointer in its place
  expect(order.slice(0, 5)).toEqual(["lp-clientrow", "story", "lp-goal", "nudges", "plan-pointer"]);
  await expect(page.locator(".lp-title")).toHaveCount(0); // the title is in the top bar
  await expect(brief.locator(".lp-draft")).toHaveText("DRAFT");
  const story = brief.locator('[data-role="story"]');
  await expect(story).toHaveJSProperty("open", true);
  // the story opens the tab on a first visit
  const storyBox = await story.boundingBox();
  const panel = await page.locator("#panel-level").boundingBox();
  expect(storyBox.y).toBeLessThan(panel.y + 80);
  // a hint revealed scrolls within the tab only: the editor does not move
  const editorTop = () => page.locator("#editor .cm-scroller").evaluate((e) => e.scrollTop);
  const before = await editorTop();
  await page.locator('[data-role="nudge-more"]').click();
  await expect(page.locator('[data-role="nudges"] li')).toHaveCount(2);
  expect(await editorTop()).toBe(before);
  await expect(page.locator('[data-role="nudges"] li').nth(1)).toBeInViewport();
  // run once, come back: the story is folded
  await page.locator("#run").click();
  await page.waitForFunction(() => (window.swarm.state.snap?.tick ?? 0) >= 2);
  await page.reload();
  await page.waitForFunction(() => !!window.swarm?.editor);
  await expect(page.locator('#levelPanel [data-role="story"]')).toHaveJSProperty("open", false);
  // folded, the goal is above the fold of the tab
  const goal = await page.locator("#levelPanel .lp-goal").boundingBox();
  const panel2 = await page.locator("#panel-level").boundingBox();
  expect(goal.y + goal.height).toBeLessThan(panel2.y + panel2.height);
});
