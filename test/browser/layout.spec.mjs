// Screenshots of the code column's main states at the review sizes, for a visual
// check against the layout mockups: editing (Brief), paused at a breakpoint
// (Drone), a crash (Results), solved (Results), the level picker and the dock collapsed.
// Files: layout-<W>x<H>-<state>.png.
import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures.mjs";

const SIZES = [
  { width: 1440, height: 900 },
  { width: 1280, height: 720 },
];

async function openLevel(page, openApp, id) {
  await openApp(id);
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe(id);
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0 && window.swarm.renderer.layout().cell > 2);
}

const settle = (page, ms = 400) => page.waitForTimeout(ms);

for (const size of SIZES) {
  const name = (state) => `layout-${size.width}x${size.height}-${state}`;

  test.describe(`layout ${size.width}x${size.height}`, () => {
    test.use({ viewport: size });

    test("editing and paused", async ({ page, openApp, shot }) => {
      await openLevel(page, openApp, "crossing-paths");
      await page.evaluate(() => window.swarm.editor.gotoLine(14));
      await settle(page);
      await shot(name("editing"));
      // breakpoint on `local x, y = pos()`, run, then step over once
      await page.evaluate(() => {
        const ed = window.swarm.editor;
        const line = ed.code.split("\n").findIndex((l) => /local x, y = pos\(\)/.test(l)) + 1;
        ed.setCode(ed.code, [line]);
        window.swarm.load();
      });
      await page.waitForFunction(() => window.swarm.state.snap?.tick === 0 && window.swarm.state.runState === "idle");
      await page.locator("#run").click();
      await page.waitForFunction(() => window.swarm.state.runState === "break");
      const line = await page.evaluate(() => window.swarm.state.pause.line);
      await page.keyboard.press("F10");
      await page.waitForFunction((l) => window.swarm.state.pause && window.swarm.state.pause.line !== l, line);
      await expect.poll(() => page.evaluate(() => window.swarm.state.inspect?.paused?.line ?? null)).not.toBeNull();
      await settle(page);
      await shot(name("paused"));
    });

    test("crash and solved", async ({ page, openApp, shot }) => {
      test.setTimeout(90_000);
      await openLevel(page, openApp, "count-off");
      await page.locator("#run").click();
      await expect(page.locator('[data-toast="crash"]')).toBeVisible({ timeout: 30_000 });
      await settle(page, 1600); // past the burst
      await shot(name("crash"));

      const solution = await readFile("/harness/solutions/count_off.lua", "utf8");
      await page.evaluate((c) => {
        window.swarm.editor.setCode(c);
        window.swarm.load();
        const s = document.querySelector("#speed");
        s.value = "60";
        s.dispatchEvent(new Event("input"));
      }, solution);
      await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
      await page.locator("#run").click();
      await expect(page.locator('[data-toast="verdict"].success')).toBeVisible({ timeout: 60_000 });
      await settle(page, 600);
      await shot(name("solved"));
    });

    test("level picker", async ({ page, openApp, shot }) => {
      await openLevel(page, openApp, "crossing-paths");
      await page.locator("#where").click();
      await settle(page);
      await shot(name("picker"));
    });

    test("dock collapsed", async ({ page, openApp, shot }) => {
      await openLevel(page, openApp, "crossing-paths");
      await page.locator("#dockCollapse").click();
      await settle(page);
      await shot(name("focus"));
    });
  });
}
