// Format code (the editor bar's ⋯ menu, Shift+Alt+F): Prettier in the starters'
// style, as one undoable change; breakpoints stay on their statements; code
// that doesn't parse is left alone with a message.
import { expect, test } from "./fixtures.mjs";

const OUT = process.env.SMOKE_OUT ?? "/out";

async function openFirstLight(page, openApp) {
  await openApp("first-light");
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe("first-light");
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
  return page.evaluate(() => window.swarm.editor.code);
}

const code = (page) => page.evaluate(() => window.swarm.editor.code);
const lineOf = (text, needle) => text.split("\n").findIndex((l) => l.includes(needle)) + 1;

/** The starter with its indentation messed up (and a call's spacing): formatting gives the starter back. */
const mess = (starter) => starter.replace(/^ {2}(?=\S)/gm, "      ").replace(/^ {4}(?=\S)/gm, " ").replace("move(0, 1);", "move( 0,1 )");

test("Format code: the ⋯ menu item formats, one undo restores, Shift+Alt+F formats again", async ({ page, openApp, shot }) => {
  const starter = await openFirstLight(page, openApp);
  const messed = mess(starter);
  expect(messed).not.toBe(starter);
  await page.evaluate((c) => window.swarm.editor.setCode(c), messed);
  await shot("format-before", { locator: page.locator("#editor") });

  // the menu item, with its shortcut
  await page.locator("#codeMenu").click();
  const item = page.getByRole("menuitem", { name: "Format code" });
  await expect(item).toBeVisible();
  await expect(item).toHaveAttribute("aria-keyshortcuts", "Shift+Alt+F");
  await expect(item.locator("kbd")).toHaveText("Shift+Alt+F");
  await expect(page.getByRole("menuitem", { name: /Reset to starter code/ })).toBeVisible();
  const box = await page.locator("#codeMenuList").boundingBox();
  await page.screenshot({ path: `${OUT}/screenshots/format-menu.png`, clip: { x: Math.max(0, box.x - 260), y: Math.max(0, box.y - 60), width: box.width + 300, height: box.height + 120 }, animations: "disabled" });
  await shot("format-menu-page");
  await item.click();
  await expect(page.locator("#codeMenuList")).toBeHidden();
  await expect.poll(() => code(page)).toBe(starter);
  await shot("format-after", { locator: page.locator("#editor") });

  // formatting again changes nothing
  await page.locator("#codeMenu").click();
  await page.getByRole("menuitem", { name: "Format code" }).click();
  await page.waitForTimeout(300);
  expect(await code(page)).toBe(starter);

  // one undo brings the messy code back
  await page.locator("#editor .cm-content").click();
  await page.keyboard.press("Control+z");
  await expect.poll(() => code(page)).toBe(messed);

  // the shortcut, from the editor
  await page.keyboard.press("Shift+Alt+F");
  await expect.poll(() => code(page)).toBe(starter);
});

test("Format code: breakpoints stay on their statements, and undo puts them back", async ({ page, openApp }) => {
  const starter = await openFirstLight(page, openApp);
  // blank lines that collapse and a statement over two lines: the lines below move up
  const messed = starter
    .replace("function step() {", "\n\n\nfunction step()\n{")
    .replace("const { x, y } = pos();", "const { x,\n        y } = pos();");
  await page.evaluate((c) => window.swarm.editor.setCode(c), messed);
  const lightBefore = lineOf(messed, "light(me.r");
  const moveBefore = lineOf(messed, "move(0, 1)");
  const contBefore = lineOf(messed, "y } = pos();"); // the second line of a statement
  const bps = [lightBefore, { line: moveBefore, drone: 2 }, contBefore];
  await page.evaluate((b) => window.swarm.editor.setBreakpoints(b), bps);

  await page.locator("#codeMenu").click();
  await page.getByRole("menuitem", { name: "Format code" }).click();
  await expect.poll(() => code(page)).toBe(starter);
  const want = [lineOf(starter, "const { x, y } = pos();"), lineOf(starter, "light(me.r"), { line: lineOf(starter, "move(0, 1)"), drone: 2 }];
  expect(want[1]).not.toBe(lightBefore);
  await expect.poll(() => page.evaluate(() => window.swarm.editor.breakpoints)).toEqual(want);
  const dotLines = // not the gutter's hidden spacer
    await page.locator("#editor .cm-bp-gutter .cm-gutterElement").evaluateAll((els) => els.filter((e) => e.querySelector(".cm-bp-dot") && getComputedStyle(e).visibility !== "hidden").length);
  expect(dotLines).toBe(3);

  // undo: the code and the breakpoints as they were; redo: formatted again
  await page.locator("#editor .cm-content").click();
  await page.keyboard.press("Control+z");
  await expect.poll(() => code(page)).toBe(messed);
  await expect.poll(() => page.evaluate(() => window.swarm.editor.breakpoints)).toEqual([contBefore, lightBefore, { line: moveBefore, drone: 2 }].sort((a, b) => (a.line ?? a) - (b.line ?? b)));
  await page.keyboard.press("Control+y");
  await expect.poll(() => code(page)).toBe(starter);
  await expect.poll(() => page.evaluate(() => window.swarm.editor.breakpoints)).toEqual(want);
});

test("Format code: code that doesn't parse is left alone, with the error's line", async ({ page, openApp, shot }) => {
  const starter = await openFirstLight(page, openApp);
  const broken = mess(starter).replace("if (y < me.y) {", "if (y < me.y {");
  const line = lineOf(broken, "if (y < me.y {");
  await page.evaluate((c) => window.swarm.editor.setCode(c), broken);
  await page.locator("#codeMenu").click();
  await page.getByRole("menuitem", { name: "Format code" }).click();
  const toast = page.locator('[data-toast="format"]');
  await expect(toast).toContainText(`Can't format: fix the error on line ${line} first.`);
  await shot("format-error");
  expect(await code(page)).toBe(broken);
  // the shortcut too
  await page.locator("#editor .cm-content").click();
  await page.keyboard.press("Shift+Alt+F");
  await page.waitForTimeout(300);
  expect(await code(page)).toBe(broken);
  await expect(toast).toBeVisible();
});
