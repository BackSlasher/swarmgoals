// Per-level API gating (LevelConfig.api): in a level whose drones lack an API,
// the live check underlines it with the level's reason, and the Brief's
// reference doesn't list it; a later level that has it lists it.
import { expect, test } from "./fixtures.mjs";

const refText = (page) => page.evaluate(() => document.querySelector('[data-role="reference"]')?.textContent ?? "");

test("first-light: random() and neighbors() aren't there yet", async ({ page, openApp }) => {
  await openApp("first-light");
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe("first-light");
  await page.evaluate(() => window.swarm.editor.setCode("function step() {\n  if (random() < 0.5) move(1, 0);\n}\n"));
  const under = page.locator("#editor .cm-lintRange-error");
  await expect(under).toHaveText("random");
  await under.hover();
  await expect(page.locator(".cm-tooltip-lint")).toContainText("`random()` isn't available yet: it arrives in 1-7 Dibs");
  const ref = await refText(page);
  expect(ref).toContain("move(dx, dy)");
  expect(ref).not.toContain("neighbors()");
  expect(ref).not.toContain("random()");
});

test("dibs: random() is listed and loads", async ({ page, openApp }) => {
  await openApp("dibs");
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe("dibs");
  await page.evaluate(() => window.swarm.editor.setCode("function step() {\n  if (random() < 0.5) move(1, 0);\n}\n"));
  await page.waitForTimeout(800); // the live check runs 400 ms after an edit
  await expect(page.locator("#editor .cm-lintRange-error")).toHaveCount(0);
  const ref = await refText(page);
  expect(ref).toContain("random()");
  expect(ref).toContain("neighbors()");
});
