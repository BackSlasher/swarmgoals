// The plan panel (Briefing > Plan, src/ui/planPanel.ts):
// - First light and Crossing paths (with animals) show plan() as a table in the narrow right column;
// - On the beat's nested plan renders as tables under their Lua paths;
// - hovering a row highlights its cell and drone on the field, in 3D and in 2D;
// - hovering a drone or a tile on the field marks the matching row;
// - Copy as Lua puts a Lua table literal on the clipboard (its validity in Lua is a unit test:
//   test/levels/plan-copy.test.ts).
import { expect, test } from "./fixtures.mjs";

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

async function open(page, openApp, route, mode) {
  await openApp(route);
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
  const now = await page.evaluate(() => window.swarm.renderer.mode);
  if (now !== mode) await page.locator("#viewToggle").click();
  await expect.poll(() => page.evaluate(() => window.swarm.renderer.mode)).toBe(mode);
  // the Levels list folded away, as a player reading the briefing would
  const list = page.locator("#panel-list");
  if (!(await list.evaluate((e) => e.classList.contains("collapsed")))) await list.locator(".panel-head").click();
  const plan = page.locator('[data-role="plan"]');
  await plan.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  return plan;
}

/** Screenshot bytes of the field, for before/after comparisons. */
const field = (page) => page.locator("#view").screenshot({ animations: "disabled" });

test.describe("plan panel", () => {
  test("First light: the plan as a table, with animals, intro and swatches", async ({ page, openApp, shot }) => {
    const plan = await open(page, openApp, "first-light", "3d");
    await expect(plan).toBeVisible();
    await expect(plan).toHaveAttribute("open", "");
    await expect(plan.locator(".lp-plan-intro")).toContainText("Every drone gets this same data from plan(); in this level plan()[id()] is your own row.");
    await expect(plan.locator("thead th")).toHaveText(["#", "x", "y", "r", "g", "b", ""]);
    const rows = plan.locator("tbody tr");
    await expect(rows).toHaveCount(8);
    await expect(plan.locator(".lp-plan-count")).toHaveText("8\u00a0rows");
    await expect(rows.nth(0).locator("td")).toHaveText(["1", "2", "4", "255", "70", "40", ""]);
    await expect(rows.nth(0).locator(".lp-plan-swatch")).toHaveCSS("background-color", "rgb(255, 70, 40)");
    // 8 drones: the field shows animals, so the rows do too
    await expect(plan.locator(".lp-plan-animal")).toHaveCount(8);
    // the table fits the narrow column: no horizontal scrolling
    const fits = await plan.locator(".lp-plan-scroll").evaluate((e) => e.scrollWidth <= e.clientWidth);
    expect(fits).toBe(true);
    await shot("plan-panel-1-1", { locator: page.locator("#side") });
  });

  test("Crossing paths: twelve rows with their mascots; long plans scroll inside the block", async ({ page, openApp, shot }) => {
    const plan = await open(page, openApp, "crossing-paths", "3d");
    await expect(plan.locator("tbody tr")).toHaveCount(12);
    const bg = await plan.locator("tbody tr").nth(0).locator(".lp-plan-animal").evaluate((e) => getComputedStyle(e).backgroundImage);
    expect(bg).toMatch(/^url\("data:image\/png/);
    await expect(plan.locator("tbody tr").nth(0)).toHaveAttribute("title", "plan()[1]: drone 1's row");
    await shot("plan-panel-1-2", { locator: page.locator("#side") });
  });

  test("On the beat: a nested plan renders under its Lua paths; no animals or drones (rows aren't ids)", async ({ page, openApp, shot }) => {
    const plan = await open(page, openApp, "on-the-beat", "2d");
    await expect(plan.locator(".lp-plan-intro")).toHaveText("Every drone gets this same data from plan().");
    await expect(plan.locator(".lp-plan-key")).toHaveText(["plan().frames", "plan().frames[1]", "plan().frames[2]", "plan().frames[3]"]);
    await expect(plan.locator(".lp-plan-kv th")).toHaveText(["hold"]);
    await expect(plan.locator(".lp-plan-animal")).toHaveCount(0);
    await shot("plan-panel-1-4-nested", { locator: page.locator("#side") });
  });

  for (const mode of ["3d", "2d"]) {
    test(`hovering a row highlights its cell and drone (${mode})`, async ({ page, openApp, shot }) => {
      const plan = await open(page, openApp, "first-light", mode);
      const before = await field(page);
      await plan.locator("tbody tr").nth(2).hover();
      await expect.poll(() => page.evaluate(() => window.swarm.renderer.highlight)).toEqual({ cells: [{ x: 6, y: 8 }], drones: [3] });
      const active = await page.evaluate(() => JSON.stringify(window.swarm.renderer.active.highlight));
      expect(JSON.parse(active)).toEqual({ cells: [{ x: 6, y: 8 }], drones: [3] });
      await page.waitForTimeout(300);
      const after = await field(page);
      expect(Buffer.compare(before, after), "the field changes while a row is hovered").not.toBe(0);
      await shot(`plan-hover-row-${mode}`);
      await page.mouse.move(5, 5);
      await expect.poll(() => page.evaluate(() => window.swarm.renderer.highlight)).toBeNull();
    });
  }

  test("hovering a drone or a tile on the field marks the matching row (2D and 3D)", async ({ page, openApp, shot }) => {
    const plan = await open(page, openApp, "first-light", "2d");
    const view = await page.locator("#view").boundingBox();
    const cellCentre = (x, y) =>
      page.evaluate(([x, y]) => {
        const l = window.swarm.renderer.layout();
        return { px: l.ox + (x + 0.5) * l.cell, py: l.oy + (l.height - 1 - y + 0.5) * l.cell };
      }, [x, y]);
    // drone 2 waits on the pad at (5, 0): its own row is plan()[2]
    let p = await cellCentre(5, 0);
    await page.mouse.move(view.x + p.px, view.y + p.py);
    await expect(plan.locator("tbody tr.hl")).toHaveCount(1);
    await expect(plan.locator("tbody tr.hl td").first()).toHaveText("2");
    // and its target tile lights up on the field
    await expect.poll(() => page.evaluate(() => window.swarm.renderer.highlight)).toEqual({ cells: [{ x: 4, y: 6 }], drones: [2] });
    await shot("plan-hover-field-drone-2d", { locator: page.locator("#side") });
    // the tile at (13, 4) is plan()[8]
    p = await cellCentre(13, 4);
    await page.mouse.move(view.x + p.px, view.y + p.py);
    await expect(plan.locator("tbody tr.hl td").first()).toHaveText("8");
    // an empty cell marks nothing
    p = await cellCentre(0, 11);
    await page.mouse.move(view.x + p.px, view.y + p.py);
    await expect(plan.locator("tbody tr.hl")).toHaveCount(0);

    // 3D: the drone under the pointer, picked by its body
    await page.locator("#viewToggle").click();
    await expect.poll(() => page.evaluate(() => window.swarm.renderer.mode)).toBe("3d");
    await page.waitForTimeout(400);
    const d = await page.evaluate(() => window.swarm.renderer.r3.droneScreenPos(7));
    await page.mouse.move(view.x + d.px, view.y + d.py);
    await expect(plan.locator("tbody tr.hl td").first()).toHaveText("7");
    await page.waitForTimeout(300);
    await shot("plan-hover-field-drone-3d");
  });

  test("Copy as Lua puts the plan on the clipboard as a Lua table literal", async ({ page, openApp }) => {
    const plan = await open(page, openApp, "first-light", "2d");
    await plan.locator(".lp-plan-copy").click();
    await expect(plan.locator(".lp-plan-copy")).toHaveText("Copied ✓");
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    expect(clip.split("\n").slice(0, 3)).toEqual(["{", "  {x = 2, y = 4, r = 255, g = 70, b = 40},", "  {x = 4, y = 6, r = 255, g = 140, b = 40},"]);
    expect(clip.trimEnd().endsWith("}")).toBe(true);
  });

  test("the section folds, stays folded across levels, and has no plan without plan data", async ({ page, openApp }) => {
    const plan = await open(page, openApp, "first-light", "2d");
    await plan.locator("summary").click();
    await expect(plan).not.toHaveAttribute("open", "");
    await page.evaluate(() => window.swarm.navigate({ mode: "campaign", levelId: "crossing-paths", test: null }));
    await expect(page.locator('[data-role="plan"]')).not.toHaveAttribute("open", "");
    await page.reload();
    await page.waitForFunction(() => !!window.swarm?.editor);
    await expect(page.locator('[data-role="plan"]')).not.toHaveAttribute("open", "");
    // the sandbox has no Briefing, so no plan
    await page.evaluate(() => window.swarm.navigate({ mode: "sandbox", premade: null }));
    await expect(page.locator('[data-role="plan"]')).toBeHidden();
  });
});
