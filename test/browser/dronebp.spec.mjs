// Per-drone breakpoints from the gutter's menu (right-click, Shift+click): a
// breakpoint limited to one drone shows the id as a badge, pauses only that
// drone, and is saved with the level. Also: the editor's live check underlines
// a declaration that shadows another.
import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures.mjs";

test("head-count: a breakpoint only for drone #2, set from the gutter menu, pauses only drone 2", async ({ page, openApp, shot }) => {
  const solution = await readFile("/harness/solutions/head_count.js", "utf8");
  const line = solution.split("\n").findIndex((l) => l.includes("const { x, y } = pos();")) + 1;
  expect(line).toBeGreaterThan(0);
  await openApp("head-count");
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe("head-count");
  await page.evaluate((c) => { window.swarm.editor.setCode(c); window.swarm.load(); }, solution);
  await page.evaluate(() => window.swarm.selectDrone(2));
  await expect.poll(() => page.evaluate(() => window.swarm.state.selected)).toBe(2);

  const target = page.locator("#editor .cm-line").nth(line - 1);
  await expect(target).toContainText("const { x, y } = pos();");
  const box = await target.boundingBox();
  const gutter = await page.locator("#editor .cm-bp-gutter").boundingBox();
  const at = { x: gutter.x + gutter.width / 2, y: box.y + box.height / 2 };

  // Right-click: the menu, offering the selected drone.
  await page.mouse.click(at.x, at.y, { button: "right" });
  const menu = page.locator(".bp-menu");
  await expect(menu).toBeVisible();
  await expect(menu).toContainText(`line ${line}`);
  const items = menu.locator("[role^=menuitem]");
  await expect(items).toHaveText(["Break for all drones", "Break only for drone #2", "Break only for drone…"]); // no "Remove": nothing set yet
  await shot("bp-menu");
  await shot("bp-menu-closeup", { locator: page.locator(".cm-editor") });
  await menu.getByRole("menuitemradio", { name: "Break only for drone #2" }).click();
  await expect(menu).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.swarm.editor.breakpoints)).toEqual([{ line, drone: 2 }]);

  // The dot carries a "2" badge and says so.
  const dot = page.locator("#editor .cm-bp-gutter .cm-bp-dot.cm-bp-filtered");
  await expect(dot).toHaveCount(1);
  await expect(dot.locator(".cm-bp-badge")).toHaveText("2");
  expect(await dot.getAttribute("title")).toContain("Breakpoint: only drone #2");
  await shot("bp-badge", { locator: page.locator("#editor") });
  await dot.hover();
  await page.waitForTimeout(1200); // the native tooltip, for the screenshot (headless may not draw it)
  await shot("bp-badge-closeup", { locator: page.locator("#editor .cm-scroller") });

  // Run: it pauses in drone 2 only, tick after tick.
  await page.locator("#run").click();
  await page.waitForFunction(() => window.swarm.state.runState === "break");
  expect(await page.evaluate(() => window.swarm.state.pause)).toMatchObject({ tick: 1, droneId: 2, line, reason: "breakpoint" });
  await expect(page.locator("#debugLocation")).toHaveText(`line ${line} · drone #2`);
  for (const tick of [2, 3]) {
    await page.locator("#dbgContinue").click();
    await page.waitForFunction((t) => window.swarm.state.runState === "break" && window.swarm.state.pause?.tick === t, tick);
    expect(await page.evaluate(() => window.swarm.state.pause)).toMatchObject({ tick, droneId: 2, line });
  }

  // Saved with the level: it comes back after a reload.
  await page.reload();
  await page.waitForFunction(() => !!window.swarm?.editor);
  await expect.poll(() => page.evaluate(() => window.swarm.editor.breakpoints)).toEqual([{ line, drone: 2 }]);
  await expect(page.locator("#editor .cm-bp-badge")).toHaveText("2");

  // Shift+click opens the menu too: another id typed in, then remove.
  await page.keyboard.down("Shift");
  await page.mouse.click(at.x, at.y);
  await page.keyboard.up("Shift");
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitemradio", { name: /Break only for drone/ }).last().click();
  await menu.locator("input").fill("4");
  await menu.locator("input").press("Enter");
  await expect.poll(() => page.evaluate(() => window.swarm.editor.breakpoints)).toEqual([{ line, drone: 4 }]);
  await expect(page.locator("#editor .cm-bp-badge")).toHaveText("4");
  await page.mouse.click(at.x, at.y, { button: "right" });
  await menu.getByRole("menuitem", { name: "Remove breakpoint" }).click();
  await expect.poll(() => page.evaluate(() => window.swarm.editor.breakpoints)).toEqual([]);

  // Escape closes the menu without changing anything; a plain click still toggles an all-drones breakpoint.
  await page.mouse.click(at.x, at.y, { button: "right" });
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => page.evaluate(() => window.swarm.editor.breakpoints)).toEqual([line]);
});

test("the live check underlines a declaration that shadows another", async ({ page, openApp }) => {
  await openApp("head-count");
  await page.evaluate(() => window.swarm.editor.setCode("let rank = 0;\nfunction step() {\n  const rank = 1;\n}\n"));
  const under = page.locator("#editor .cm-lintRange-error");
  await expect(under).toHaveText("rank");
  await under.hover();
  await expect(page.locator(".cm-tooltip-lint")).toContainText("`rank` is already declared on line 1, in an enclosing scope. Give this one a different name.");
});

test("the live check underlines an array passed to Math.max, and a comparison with a literal, whole", async ({ page, openApp }) => {
  await openApp("count-off");
  await page.evaluate(() =>
    window.swarm.editor.setCode(
      "const left_ranks = neighbors().filter(n => n.dx < 0).map(n => n.data.rank ?? null);\nfunction step() {\n  log(Math.max(left_ranks) + 1);\n}\n",
    ),
  );
  const under = page.locator("#editor .cm-lintRange-error");
  await expect(under).toHaveText("left_ranks");
  await under.hover();
  await expect(page.locator(".cm-tooltip-lint")).toContainText("Math.max takes numbers, not an array (`left_ranks`): did you mean `Math.max(...left_ranks)`?");
  await page.evaluate(() => window.swarm.editor.setCode("function step() {\n  const n = neighbors()[0];\n  if ([n.dx, n.dy] === [1, -1]) stop();\n}\n"));
  await expect(under).toHaveText("[n.dx, n.dy] === [1, -1]");
});
