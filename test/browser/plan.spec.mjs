// The dock's Plan tab (src/ui/planPanel.ts):
// - the tab shows only where there is a plan(), is never brought forward by itself, and the Brief
//   points to it with a link;
// - First light and Crossing paths (with animals) show plan() as a table in the narrow right column;
// - On the beat's nested plan renders as tables under their paths (indices from 0);
//   each frame's table shows all its rows (its path and header stick while it scrolls by), in
//   exactly one plan block, also after a Submit and after switching levels;
// - hovering a row highlights its cell and drone on the field, in 3D and in 2D;
// - hovering a drone or a tile on the field marks the matching row;
// - Copy as JS puts a JavaScript literal on the clipboard (that it equals plan() is a unit test:
//   test/levels/plan-copy.test.ts).
import { expect, test } from "./fixtures.mjs";

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

async function open(page, openApp, route, mode) {
  await openApp(route);
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
  const now = await page.evaluate(() => window.swarm.renderer.mode);
  if (now !== mode) await page.locator("#viewToggle").click();
  await expect.poll(() => page.evaluate(() => window.swarm.renderer.mode)).toBe(mode);
  await page.getByRole("tab", { name: "Plan" }).click();
  await expect(page.locator("#panel-plan")).toBeVisible();
  const plan = page.locator('#panel-plan [data-role="plan"]');
  await page.waitForTimeout(400);
  return plan;
}

/** Screenshot bytes of the field, for before/after comparisons. */
const field = (page) => page.locator("#view").screenshot({ animations: "disabled" });

test.describe("plan panel", () => {
  test("First light: the plan as a table, with intro and swatches, no animals", async ({ page, openApp, shot }) => {
    const plan = await open(page, openApp, "first-light", "3d");
    await expect(plan).toBeVisible();
    await expect(plan.locator(".lp-plan-intro")).toContainText("Every drone gets this same data from plan(); in this level plan()[id()] is your own row.");
    await expect(plan.locator("thead th")).toHaveText(["#", "x", "y", "r", "g", "b", ""]);
    const rows = plan.locator("tbody tr");
    await expect(rows).toHaveCount(8);
    await expect(plan.locator(".lp-plan-count")).toHaveText("8\u00a0rows");
    await expect(rows.nth(0).locator("td")).toHaveText(["0", "2", "4", "255", "70", "40", ""]);
    await expect(rows.nth(0).locator(".lp-plan-swatch")).toHaveCSS("background-color", "rgb(255, 70, 40)");
    // no assigned cells: no animals on the field, so none in the rows
    await expect(plan.locator(".lp-plan-animal")).toHaveCount(0);
    // the table fits the narrow column: no horizontal scrolling
    const fits = await plan.locator(".lp-plan-scroll").evaluate((e) => e.scrollWidth <= e.clientWidth);
    expect(fits).toBe(true);
    await shot("plan-panel-1-1", { locator: page.locator("#side") });
    await shot("plantab-dock-first-light", { locator: page.locator("#dock") });
  });

  test("Crossing paths: twelve rows with their mascots; long plans scroll inside the tab", async ({ page, openApp, shot }) => {
    const plan = await open(page, openApp, "crossing-paths", "3d");
    await expect(plan.locator("tbody tr")).toHaveCount(12);
    const bg = await plan.locator("tbody tr").nth(0).locator(".lp-plan-animal").evaluate((e) => getComputedStyle(e).backgroundImage);
    expect(bg).toMatch(/^url\("data:image\/png/);
    await expect(plan.locator("tbody tr").nth(0)).toHaveAttribute("title", "plan()[0]: drone 0's row");
    await shot("plan-panel-1-2", { locator: page.locator("#side") });
    await shot("plantab-dock-crossing-paths", { locator: page.locator("#dock") });
  });

  test("On the beat: a nested plan renders under its paths; no animals or drones (rows aren't ids)", async ({ page, openApp, shot }) => {
    const plan = await open(page, openApp, "on-the-beat", "2d");
    await expect(plan.locator(".lp-plan-intro")).toHaveText("Every drone gets this same data from plan().");
    await expect(plan.locator(".lp-plan-key")).toHaveText(["plan().frames", "plan().frames[0]", "plan().frames[1]", "plan().frames[2]"]);
    await expect(plan.locator(".lp-plan-kv th")).toHaveText(["hold"]);
    await expect(plan.locator(".lp-plan-animal")).toHaveCount(0);
    await shot("plan-panel-1-4-nested", { locator: page.locator("#side") });
  });

  for (const size of [{ width: 1280, height: 720 }, { width: 1440, height: 900 }]) {
    test(`On the beat at ${size.width}x${size.height}: one plan block, every frame's table with every row reachable, also after a Submit`, async ({ page, openApp, shot }) => {
      await page.setViewportSize(size);
      const plan = await open(page, openApp, "on-the-beat", "2d");
      const check = async (label) => {
        await expect(page.locator(".lp-plan"), `${label}: one plan block in the page`).toHaveCount(1);
        const tables = plan.locator(".lp-plan-table");
        await expect(tables, `${label}: a table per frame`).toHaveCount(3);
        await expect(plan.locator(".lp-plan-sub-table > .lp-plan-key")).toHaveText(["plan().frames[0]", "plan().frames[1]", "plan().frames[2]"]);
        // every row, scrolled into view in the plan's scroller, is fully visible below its frame's path and header
        const rows = await plan.evaluate((p) => {
          const s = p.querySelector(".lp-plan-scroll");
          const out = [];
          for (const t of p.querySelectorAll(".lp-plan-table")) {
            const key = t.closest(".lp-plan-sub").querySelector(".lp-plan-key");
            for (const tr of t.querySelectorAll("tbody tr")) {
              tr.scrollIntoView({ block: "center" });
              const r = tr.getBoundingClientRect(), v = s.getBoundingClientRect();
              const head = t.querySelector("thead th").getBoundingClientRect();
              out.push({ h: r.height, inside: r.top >= v.top - 0.5 && r.bottom <= v.bottom + 0.5, belowHead: r.top >= head.bottom - 0.5 && head.top >= key.getBoundingClientRect().bottom - 0.5 });
            }
          }
          s.scrollTop = 0;
          return out;
        });
        expect(rows, `${label}: 10 rows a frame`).toHaveLength(30);
        for (const [i, r] of rows.entries()) {
          expect(r.h, `${label}: row ${i} has height`).toBeGreaterThan(10);
          expect(r.inside, `${label}: row ${i} scrolls into view`).toBe(true);
          expect(r.belowHead, `${label}: row ${i} is not under its path or header`).toBe(true);
        }
        // the scroller is a real area of the tab, not squeezed to its minimum
        const sh = await plan.locator(".lp-plan-scroll").evaluate((e) => e.clientHeight);
        expect(sh).toBeGreaterThan(120);
      };
      await check("fresh");
      await shot(`plantab-on-the-beat-${size.width}x${size.height}`, { locator: page.locator("#dock") });
      // a Submit (reaching the goal) used to mount a second, empty plan block that squeezed the first to its header
      const { readFile } = await import("node:fs/promises");
      const solution = await readFile("/harness/solutions/on_the_beat.js", "utf8");
      await page.evaluate((c) => {
        window.swarm.editor.setCode(c);
        window.swarm.load();
        const s = document.querySelector("#speed");
        s.value = "100";
        s.dispatchEvent(new Event("input"));
      }, solution);
      await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
      await page.locator("#run").click();
      await expect(page.locator('#results [data-role="verdict"]')).toContainText("Solved", { timeout: 40_000 });
      await page.getByRole("tab", { name: "Plan" }).click();
      await check("after Submit");
      // scrolled to the last frame, its path and header stay on top of its rows
      await plan.locator(".lp-plan-table").nth(2).locator("tbody tr").nth(5).evaluate((e) => e.scrollIntoView({ block: "end" }));
      await shot(`plantab-on-the-beat-${size.width}x${size.height}-after-submit-scrolled`, { locator: page.locator("#dock") });
    });
  }

  test("switching levels flat, nested, flat never leaves stale or duplicate plan blocks", async ({ page, openApp }) => {
    await open(page, openApp, "first-light", "3d");
    const plan = page.locator('#panel-plan [data-role="plan"]');
    const go = async (levelId) => {
      await page.evaluate((id) => window.swarm.navigate({ mode: "campaign", levelId: id, test: null }), levelId);
      await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
      await page.getByRole("tab", { name: "Plan" }).click();
    };
    const flat = async (rows) => {
      await expect(page.locator(".lp-plan")).toHaveCount(1);
      await expect(plan.locator(".lp-plan-table")).toHaveCount(1);
      await expect(plan.locator(".lp-plan-key")).toHaveCount(0);
      await expect(plan.locator("tbody tr")).toHaveCount(rows);
      // the flat look: the header sticks at the very top of the scroller
      await expect(plan.locator("thead th").first()).toHaveCSS("position", "sticky");
      await expect(plan.locator("thead th").first()).toHaveCSS("top", "0px");
    };
    const nested = async () => {
      await expect(page.locator(".lp-plan")).toHaveCount(1);
      await expect(plan.locator(".lp-plan-table")).toHaveCount(3);
      await expect(plan.locator("tbody tr")).toHaveCount(30);
    };
    await flat(8);
    await go("on-the-beat");
    await nested();
    await go("first-light");
    await flat(8);
    await go("crossing-paths");
    await flat(12);
    await go("on-the-beat");
    await nested();
    await go("crossing-paths");
    await flat(12);
    // a level without a plan hides the block (still one, no leftovers), and a plan comes back cleanly
    await page.evaluate(() => window.swarm.navigate({ mode: "sandbox", premade: "gather-20" }));
    await expect.poll(() => page.evaluate(() => window.swarm.ctx?.kind)).toBe("premade");
    await expect(page.locator(".lp-plan")).toHaveCount(1);
    await expect(page.locator(".lp-plan")).toBeHidden();
    await go("on-the-beat");
    await nested();
  });

  for (const mode of ["3d", "2d"]) {
    test(`hovering a row highlights its cell and drone (${mode})`, async ({ page, openApp, shot }) => {
      const plan = await open(page, openApp, "first-light", mode);
      const before = await field(page);
      await plan.locator("tbody tr").nth(2).hover();
      await expect.poll(() => page.evaluate(() => window.swarm.renderer.highlight)).toEqual({ cells: [{ x: 6, y: 8 }], drones: [2] });
      const active = await page.evaluate(() => JSON.stringify(window.swarm.renderer.active.highlight));
      expect(JSON.parse(active)).toEqual({ cells: [{ x: 6, y: 8 }], drones: [2] });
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
    // drone 1 waits on the pad at (5, 0): its own row is plan()[1]
    let p = await cellCentre(5, 0);
    await page.mouse.move(view.x + p.px, view.y + p.py);
    await expect(plan.locator("tbody tr.hl")).toHaveCount(1);
    await expect(plan.locator("tbody tr.hl td").first()).toHaveText("1");
    // and its target tile lights up on the field
    await expect.poll(() => page.evaluate(() => window.swarm.renderer.highlight)).toEqual({ cells: [{ x: 4, y: 6 }], drones: [1] });
    await shot("plan-hover-field-drone-2d", { locator: page.locator("#side") });
    // the tile at (13, 4) is plan()[7]
    p = await cellCentre(13, 4);
    await page.mouse.move(view.x + p.px, view.y + p.py);
    await expect(plan.locator("tbody tr.hl td").first()).toHaveText("7");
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

  test("Copy as JS puts the plan on the clipboard as a JavaScript literal", async ({ page, openApp }) => {
    const plan = await open(page, openApp, "first-light", "2d");
    await plan.locator(".lp-plan-copy").click();
    await expect(plan.locator(".lp-plan-copy")).toHaveText("Copied ✓");
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    expect(clip.split("\n").slice(0, 3)).toEqual(["[", "  {x: 2, y: 4, r: 255, g: 70, b: 40},", "  {x: 4, y: 6, r: 255, g: 140, b: 40},"]);
    expect(clip.trimEnd().endsWith("]")).toBe(true);
  });

  test("the tab shows only with a plan, is never brought forward by itself, and the Brief links to it", async ({ page, openApp, shot }) => {
    await openApp("first-light");
    await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
    const planTab = page.getByRole("tab", { name: "Plan" });
    const tabs = page.locator(".dock-tab:not([hidden])");
    // First light: Brief, Plan, Drone, Results; the level opens on the Brief
    await expect(tabs).toHaveText([/^Brief/, /^Plan/, /^Drone/, /^Results/]);
    await expect.poll(() => page.evaluate(() => window.swarm.dockTab)).toBe("level");
    // the Brief's pointer, where the plan used to be, opens the tab
    const pointer = page.locator('#levelPanel [data-role="plan-pointer"]');
    await expect(pointer).toHaveText("This level has a plan: see the Plan tab.");
    await expect(page.locator('#levelPanel [data-role="plan"]')).toHaveCount(0);
    await shot("plantab-brief-pointer", { locator: page.locator("#dock") });
    await pointer.getByRole("link", { name: "see the Plan tab" }).click();
    await expect.poll(() => page.evaluate(() => window.swarm.dockTab)).toBe("plan");
    await expect(planTab).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#panel-plan")).toBeVisible();
    await expect(page.locator("#panel-level")).toBeHidden();
    expect(page.url()).toContain("#/first-light"); // the link does not touch the route
    // still live: hovering a row highlights the field
    await page.locator('#panel-plan [data-role="plan"] tbody tr').nth(2).hover();
    await expect.poll(() => page.evaluate(() => window.swarm.renderer.highlight)).toEqual({ cells: [{ x: 6, y: 8 }], drones: [2] });
    // leaving the tab clears the highlight
    await page.getByRole("tab", { name: /Brief/ }).click();
    await expect.poll(() => page.evaluate(() => window.swarm.renderer.highlight)).toBeNull();
    // the arrow keys pass through it
    await page.getByRole("tab", { name: /Brief/ }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(planTab).toBeFocused();
    await expect(planTab).toHaveAttribute("aria-selected", "true");
    // events bring Drone / Results forward, never Plan; a new level opens on the Brief
    await page.evaluate(() => window.swarm.selectDrone(1));
    await expect.poll(() => page.evaluate(() => window.swarm.dockTab)).toBe("inspector");
    await planTab.click();
    await page.evaluate(() => window.swarm.navigate({ mode: "campaign", levelId: "crossing-paths", test: null }));
    await expect.poll(() => page.evaluate(() => window.swarm.dockTab)).toBe("level");
    // a sandbox scene without a plan: no tab, no stops on it for the arrow keys
    await page.evaluate(() => window.swarm.navigate({ mode: "sandbox", premade: "gather-20" }));
    await expect.poll(() => page.evaluate(() => window.swarm.ctx?.kind)).toBe("premade");
    await expect(planTab).toBeHidden();
    await expect(tabs).toHaveText([/^Drone/, /^Results/]);
    await page.getByRole("tab", { name: /Drone/ }).click();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: /Results/ })).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: /Drone/ })).toBeFocused();
    // the Brief link from a level with a plan, after a reload: the app opens on the Brief, not the Plan
    await page.evaluate(() => window.swarm.navigate({ mode: "campaign", levelId: "first-light", test: null }));
    await planTab.click();
    await page.reload();
    await page.waitForFunction(() => !!window.swarm?.editor);
    await expect.poll(() => page.evaluate(() => window.swarm.dockTab)).toBe("level");
    await expect(planTab).toBeVisible();
  });

  for (const size of [{ width: 1280, height: 720 }, { width: 1440, height: 900 }]) {
    test(`the four tabs fit on one line at ${size.width}x${size.height}, with a drone count and a results badge`, async ({ page, openApp, shot }) => {
      await page.setViewportSize(size);
      await openApp("first-light");
      await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
      if (size.width === 1280) expect(await page.locator("#side").evaluate((e) => Math.round(e.getBoundingClientRect().width))).toBe(400);
      // the widest labels: a two-digit drone count, a check's "failed" badge on a five-test level
      await page.evaluate(() => {
        document.querySelector("#inspectorHint").textContent = "#12";
        const b = document.querySelector("#resultsBadge");
        b.textContent = "✕ 4/5";
        b.className = "badge bad";
      });
      const boxes = await page.locator(".dock-tabs > button:not([hidden])").evaluateAll((els) => els.map((e) => ({ top: Math.round(e.getBoundingClientRect().top), h: e.getBoundingClientRect().height, right: e.getBoundingClientRect().right })));
      expect(boxes).toHaveLength(5); // four tabs and the collapse chevron
      for (const b of boxes) expect(b.top, "every tab on one row").toBe(boxes[0].top);
      for (const b of boxes.slice(0, 4)) expect(b.h, "no label wraps").toBeLessThan(34);
      const strip = await page.locator(".dock-tabs").evaluate((e) => ({ right: e.getBoundingClientRect().right, over: e.scrollWidth > e.clientWidth }));
      expect(strip.over).toBe(false);
      expect(boxes[4].right).toBeLessThanOrEqual(strip.right);
      await shot(`plantab-tabs-${size.width}x${size.height}`, { locator: page.locator(".dock-tabs") });
    });
  }
});
