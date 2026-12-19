// Shape-aware member completion (src/ui/shapes.ts): after `n.` where n is a
// neighbour, the editor offers the neighbour's fields, not the array methods;
// after a plan row, the plan's own keys.
import { expect, test } from "./fixtures.mjs";

async function openLevel(page, openApp, id) {
  await openApp(id);
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe(id);
}

/** Put `code` in the editor, put the cursor on the empty line `line` (1-based) and type `text`. */
async function typeAt(page, code, line, text) {
  await page.evaluate((c) => window.swarm.editor.setCode(c), code);
  await page.locator("#editor .cm-line").nth(line - 1).click();
  await page.keyboard.press("End");
  await page.keyboard.type(text);
}

const labels = (page) => page.locator(".cm-tooltip-autocomplete .cm-completionLabel").allTextContents();

test("completion: a neighbour's fields after n.", async ({ page, openApp, shot }) => {
  await openLevel(page, openApp, "dibs");
  await typeAt(page, "function step() {\n  \n}\n", 2, "const xs = neighbors().map((n) => n.");
  await expect(page.locator(".cm-tooltip-autocomplete")).toBeVisible();
  const got = await labels(page);
  expect(got).toEqual(expect.arrayContaining(["id", "dx", "dy", "dist", "data"]));
  expect(got).not.toContain("map");
  expect(got).not.toContain("push");
  await page.mouse.move(5, 5); // no hover tooltip over the code
  // the info panel beside the list shows the selected field's doc, fully visible (not clipped by the list's tooltip)
  const info = page.locator(".cm-tooltip-autocomplete .cm-completionInfo");
  await expect(info).toBeVisible();
  await expect(info).not.toBeEmpty();
  const [list, panel] = await Promise.all([page.locator(".cm-tooltip-autocomplete").boundingBox(), info.boundingBox()]);
  expect(panel.width).toBeGreaterThan(60);
  expect(panel.x >= list.x + list.width - 2 || panel.x + panel.width <= list.x + 2).toBe(true); // beside the list
  const visible = await info.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(12, r.height / 2));
    return hit !== null && el.contains(hit);
  });
  expect(visible).toBe(true); // painted, not clipped away
  await page.waitForTimeout(400);
  await shot("complete-neighbor", { locator: page.locator("#side") });
  await shot("complete-neighbor-full");
  // n.data: the keys this code broadcasts
  await page.keyboard.press("Escape");
  await typeAt(page, 'function step() {\n  broadcast("want", 1);\n  for (const o of neighbors()) {\n    \n  }\n}\n', 4, "const w = o.data.");
  await expect(page.locator(".cm-tooltip-autocomplete")).toBeVisible();
  expect(await labels(page)).toEqual(["want"]);
  // hover on a field: its doc
  await page.keyboard.press("Escape");
  const code = "for (const n of neighbors()) log(n.dx);\n";
  await page.evaluate((c) => window.swarm.editor.setCode(c), code);
  const box = await page.evaluate((at) => window.swarm.editor.view.coordsAtPos(at), code.indexOf("dx") + 1);
  await page.mouse.move(box.left, (box.top + box.bottom) / 2);
  await expect(page.locator(".cm-tooltip-hover")).toContainText("column offset");
});

test("completion: a plan row's fields; arrays still get array methods", async ({ page, openApp }) => {
  await openLevel(page, openApp, "first-light");
  await typeAt(page, "function step() {\n  const me = plan()[id()];\n  \n}\n", 3, "light(me.");
  await expect(page.locator(".cm-tooltip-autocomplete")).toBeVisible();
  const got = await labels(page);
  expect(got).toEqual(expect.arrayContaining(["x", "y", "r", "g", "b"]));
  expect(got).not.toContain("map");
  await page.keyboard.press("Escape");
  await typeAt(page, "function step() {\n  \n}\n", 2, "plan().");
  await expect(page.locator(".cm-tooltip-autocomplete")).toBeVisible();
  expect(await labels(page)).toEqual(expect.arrayContaining(["map", "length"]));
});
