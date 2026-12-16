// Breakpoints in top-level code: setup (every drone's top-level code, before
// tick 1) runs at Reset through the debugger, so a top-level breakpoint leaves
// the reset paused there, drone 0 first, with the Drone tab showing it.
import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures.mjs";

test("head-count: a top-level breakpoint pauses the reset in setup, drone by drone", async ({ page, openApp, shot }) => {
  const solution = await readFile("/harness/solutions/head_count.js", "utf8");
  const line = solution.split("\n").findIndex((l) => l.includes("const me = plan()[rank];")) + 1;
  expect(line).toBeGreaterThan(0);
  await openApp("head-count");
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe("head-count");
  await page.evaluate((c) => { window.swarm.editor.setCode(c); window.swarm.load(); }, solution);
  // Setup ran at load: top-level variables are already visible.
  await page.evaluate(() => window.swarm.selectDrone(0));
  await expect.poll(() => page.evaluate(() => Object.keys(window.swarm.state.inspect?.globals ?? {}))).toEqual(expect.arrayContaining(["me", "rank"]));

  // A breakpoint on a top-level line once setup has run: a hint says to Reset.
  const target = page.locator("#editor .cm-line").nth(line - 1);
  await expect(target).toHaveText("const me = plan()[rank];");
  const box = await target.boundingBox();
  const gutter = await page.locator("#editor .cm-bp-gutter").boundingBox();
  await page.mouse.click(gutter.x + gutter.width / 2, box.y + box.height / 2);
  await expect.poll(() => page.evaluate(() => window.swarm.editor.breakpoints)).toEqual([line]);
  await expect(page.locator('[data-toast="setup-breakpoint"]')).toContainText("Top-level code already ran");

  // Reset: setup runs again and pauses at the breakpoint in drone 0.
  await page.locator("#reset").click();
  await page.waitForFunction(() => window.swarm.state.runState === "break" && window.swarm.state.pause?.droneId === 0);
  expect(await page.evaluate(() => window.swarm.state.pause)).toMatchObject({ tick: 0, droneId: 0, line, reason: "breakpoint" });
  await expect(page.locator("#debugLocation")).toHaveText(`setup · line ${line} · drone #0`);
  await expect(page.locator("#status")).toContainText("tick 0 (setup)");
  const inspector = page.locator("#inspector");
  await expect(inspector).toContainText("Drone #0");
  await expect(inspector).toContainText("Call stack and locals");
  await expect(inspector.locator(".frame-head.top")).toHaveText(`▶ (top level) line ${line}`);
  await expect(page.locator('[data-toast="setup-breakpoint"]')).toHaveCount(0); // the Reset it asked for happened
  await expect(inspector).toContainText("Setup (before tick 1)");
  await expect(inspector).toContainText(/rank/);
  await shot("setup-paused");
  await shot("setup-paused-inspector", { locator: inspector });

  // Continue: the same line in drone 1.
  await page.locator("#dbgContinue").click();
  await page.waitForFunction(() => window.swarm.state.pause?.droneId === 1);
  await expect(page.locator("#debugLocation")).toHaveText(`setup · line ${line} · drone #1`);
  await expect.poll(() => page.evaluate(() => window.swarm.state.inspect?.id)).toBe(1);

  // Without the breakpoint, continue runs on into the ticks.
  await page.mouse.click(gutter.x + gutter.width / 2, box.y + box.height / 2);
  await expect.poll(() => page.evaluate(() => window.swarm.editor.breakpoints)).toEqual([]);
  await page.locator("#dbgContinue").click();
  await expect.poll(() => page.evaluate(() => window.swarm.state.snap?.tick ?? 0)).toBeGreaterThan(0);
  await expect(page.locator("#status")).not.toContainText("setup");
});
