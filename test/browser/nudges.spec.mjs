// The Briefing's "How to proceed" box: the first nudge is shown, the rest are
// revealed one click at a time, and the count is remembered across reloads.
import { test, expect } from "./fixtures.mjs";

test("nudges reveal one at a time and are remembered", async ({ page, openApp, shot }) => {
  await openApp("crossing-paths");
  const box = page.locator('[data-role="nudges"]');
  await expect(box.locator("li")).toHaveCount(1);
  await expect(box).toContainText("launch them one at a time");
  await expect(box).toContainText("hint 1 of 3");
  await box.locator('[data-role="nudge-more"]').click();
  await expect(box.locator("li")).toHaveCount(2);
  await expect(box.locator("code").first()).toBeVisible();
  await shot("nudges-two-shown");
  await page.reload();
  await expect(page.locator('[data-role="nudges"] li')).toHaveCount(2);
  await page.locator('[data-role="nudge-more"]').click();
  await expect(page.locator('[data-role="nudges"] li')).toHaveCount(3);
  await expect(page.locator('[data-role="nudge-more"]')).toHaveCount(0);
});

test("the top bar names the build", async ({ page, openApp, shot }) => {
  await openApp("first-light");
  await expect(page.locator("#build")).toHaveText("dev build"); // CI builds show the commit and link to it
  await shot("build-badge", { locator: page.locator("#topbar") });
});
