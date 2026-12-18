// The level picker (main.ts openPicker): the level title in the top bar opens a
// popover with the Campaign / Sandbox switch and the level (or sandbox) list.
// It closes on a selection, on Escape (focus back on the title) and on a click
// outside; the switch keeps it open on the other mode's list.
import { expect, test } from "./fixtures.mjs";

test("the title opens the level picker; a level row navigates and closes it", async ({ page, openApp, shot }) => {
  await openApp("crossing-paths");
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe("crossing-paths");
  const where = page.locator("#where");
  const picker = page.locator("#levelPicker");
  await expect(where).toContainText("1-2");
  await expect(where).toContainText("Crossing paths");
  await expect(picker).toBeHidden();
  await where.click();
  await expect(picker).toBeVisible();
  await expect(where).toHaveAttribute("aria-expanded", "true");
  await expect(picker.locator(".picker-act").first()).toContainText("Act 1 · Light shows");
  await expect(picker.locator(".picker-act").nth(1)).toContainText("Act 2 · Warehouse");
  await expect(picker.locator("[data-level]")).toHaveCount(await page.evaluate(() => window.swarm.puzzles.length)); // every registered level
  await expect(picker.locator('[data-level="crossing-paths"]')).toHaveClass(/active/);
  await expect(picker.locator('[data-level="crossing-paths"]')).toBeFocused();
  await expect(page.locator("#modeSwitch")).toHaveAttribute("aria-checked", "false");
  await expect(page.locator("#modeSwitch")).toContainText("Campaign");
  await page.waitForTimeout(250);
  await shot("picker-open");
  // Up / Down move along the rows
  await page.keyboard.press("ArrowDown");
  await expect(picker.locator('[data-level="out-of-the-van"]')).toBeFocused();

  // Escape closes and gives the focus back to the title
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(where).toBeFocused();
  // a click outside closes it
  await where.click();
  await expect(picker).toBeVisible();
  await page.locator("#editor .cm-content").click();
  await expect(picker).toBeHidden();

  // a row navigates and closes the picker; the Brief comes forward
  await page.getByRole("tab", { name: /Drone/ }).click();
  await where.click();
  await picker.locator('[data-level="count-off"]').click();
  await expect(picker).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe("count-off");
  await expect(where).toContainText("Count off");
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("#/count-off");
  await expect.poll(() => page.evaluate(() => window.swarm.dockTab)).toBe("level");
});

test("the mode switch flips to the sandbox list and back; a sandbox can be saved from the picker", async ({ page, openApp }) => {
  await openApp("first-light");
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe("first-light");
  const picker = page.locator("#levelPicker");
  await page.locator("#where").click();
  await page.locator("#modeSwitch").click();
  await page.waitForFunction(() => document.body.dataset.mode === "sandbox");
  await expect(picker).toBeVisible(); // stays open on the sandbox list
  await expect(page.locator("#modeSwitch")).toHaveAttribute("aria-checked", "true");
  await expect(picker.locator("[data-sandbox]").first()).toBeVisible();
  await expect(picker.locator("#levelList")).toBeHidden();
  await expect(page.locator("#where")).toContainText("Sandbox");
  // no Brief tab or test chips in sandbox mode
  await expect(page.getByRole("tab", { name: /Brief/ })).toBeHidden();
  await expect(page.locator("#tests")).toBeHidden();

  // Save as new, from inside the picker
  await picker.locator('[data-role="save-as"]').click();
  await picker.locator('[data-role="sandbox-name"]').fill("My test world");
  await picker.locator('[data-role="confirm-name"]').click();
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.kind)).toBe("mine");
  await expect(page.locator("#where")).toContainText("My test world");
  await expect(picker).toBeHidden();

  // and back to the campaign, where the player was
  await page.locator("#where").click();
  await page.locator("#modeSwitch").click();
  await page.waitForFunction(() => document.body.dataset.mode === "campaign");
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe("first-light");
  await expect(picker.locator("[data-level]")).toHaveCount(await page.evaluate(() => window.swarm.puzzles.length)); // every registered level
});
