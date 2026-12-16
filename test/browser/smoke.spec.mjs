// Browser smoke checks, run in a container by scripts/browser-smoke.sh.
// Add a check: add a `test(...)` here (or a new *.spec.mjs file in this folder)
// using the fixtures from ./fixtures.mjs. window.swarm (end of src/main.ts)
// exposes state, editor, selectDrone, debugReport and more for assertions.
import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures.mjs";

test("app loads the campaign without errors", async ({ page, openApp, shot }) => {
  await openApp();
  await expect(page.locator("#brand")).toHaveText("SwarmGoals");
  await expect(page.locator("#editor .cm-content")).toBeVisible();
  await shot("home");
});

// The designer's original 1-2 code (ported to JS): `me` is a local of step(), so the inspector lists it.
const FLY_OUT_THEN_SLIDE = `// Crossing paths
// fly out, then slide across
//
//
//

function step() {
  const me = plan()[id()];
  const [x, y] = pos();
  if (y < me.y) {
    move(0, 1);
  } else if (x < me.x) {
    move(1, 0);
  } else if (x > me.x) {
    move(-1, 0);
  }
}
`;

test.describe("crossing-paths debugger (wpsskrmo)", () => {
  test.use({ permissions: ["clipboard-read", "clipboard-write"] });

  test("inspector shows plan() data at a breakpoint, and the debug report works", async ({ page, openApp, shot }) => {
    await openApp("crossing-paths");
    await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe("crossing-paths");
    await page.evaluate((c) => { window.swarm.editor.setCode(c); window.swarm.load(); }, FLY_OUT_THEN_SLIDE);
    const line9 = page.locator("#editor .cm-line").nth(8);
    await expect(line9).toHaveText("  const [x, y] = pos();");
    await expect(page.locator("#editor .cm-line").nth(7)).toHaveText("  const me = plan()[id()];");

    // Breakpoint on line 9 with a real gutter click...
    const box = await line9.boundingBox();
    const gutter = await page.locator("#editor .cm-bp-gutter").boundingBox();
    await page.mouse.click(gutter.x + gutter.width / 2, box.y + box.height / 2);
    await expect.poll(() => page.evaluate(() => window.swarm.editor.breakpoints)).toEqual([9]);
    // ...and F9 with the cursor on line 9 toggles it off and on again.
    await line9.click();
    await page.keyboard.press("F9");
    await expect.poll(() => page.evaluate(() => window.swarm.editor.breakpoints)).toEqual([]);
    await page.keyboard.press("F9");
    await expect.poll(() => page.evaluate(() => window.swarm.editor.breakpoints)).toEqual([9]);

    await page.locator("#run").click();
    await page.waitForFunction(() => window.swarm.state.runState === "break" && window.swarm.state.pause?.line === 9);
    const pause = await page.evaluate(() => window.swarm.state.pause);
    test.info().annotations.push({ type: "pause", description: JSON.stringify(pause) });

    // Inspector: "Call stack and locals" lists `me` with numeric x and y (1-2's plan is colourless).
    const inspector = page.locator("#inspector");
    const checkMe = async (label) => {
      await expect(inspector).toContainText("Call stack and locals");
      const meCell = inspector.locator("table.vars tr", { has: page.locator("th", { hasText: /^me$/ }) }).locator("td");
      await expect(meCell).toHaveCount(1);
      const meText = await meCell.textContent();
      test.info().annotations.push({ type: `me (${label})`, description: meText });
      expect(meText).not.toBe("{}");
      for (const k of ["x", "y"]) expect(meText).toMatch(new RegExp(`\\b${k}\\s*[:=]\\s*-?\\d+`)); // Lua-style `x = 7` or JS-style `x: 7`
      // The structured locals agree.
      const me = await page.evaluate(() => window.swarm.state.inspect?.locals?.find((v) => v.name === "me")?.value);
      for (const k of ["x", "y"]) expect(typeof me?.[k], `me.${k}`).toBe("number");
    };
    await checkMe(`drone ${pause.droneId}, tick ${pause.tick}`);

    // The designer's exact case: continue (F5) until drone 9 (drone 10 when ids counted from 1) pauses at tick 4.
    for (let i = 0; i < 80; i++) {
      const p = await page.evaluate(() => window.swarm.state.pause);
      if (p?.droneId === 9 && p.tick === 4) break;
      await page.keyboard.press("F5");
      await page.waitForFunction((prev) => {
        const q = window.swarm.state.pause;
        return window.swarm.state.runState === "break" && q && (q.tick !== prev.tick || q.droneId !== prev.droneId);
      }, p);
    }
    const pause4 = await page.evaluate(() => window.swarm.state.pause);
    expect(pause4).toMatchObject({ droneId: 9, tick: 4, line: 9 });
    await expect.poll(() => page.evaluate(() => window.swarm.state.inspect?.id)).toBe(9);
    await checkMe("drone 9, tick 4");
    await shot("paused-inspector");
    await shot("paused-inspector-panel", { locator: inspector });

    // Debug report button: toast + clipboard + download.
    await page.locator("#debugReport").click();
    const toast = page.locator('[data-toast="debug-report"]');
    await expect(toast).toBeVisible();
    await expect(toast.locator(".toast-title")).toHaveText(/Debug report copied to the clipboard|Couldn't copy the debug report/);
    const title = await toast.locator(".toast-title").textContent();
    test.info().annotations.push({ type: "toast", description: title });
    await shot("debug-report-toast");
    expect(title, "clipboard permission was granted, so the copy should succeed").toBe("Debug report copied to the clipboard");

    const clip = await page.evaluate(() => navigator.clipboard.readText());
    const report = JSON.parse(clip);
    expect(report.kind).toBe("swarmgoals-debug-report");
    expect(report.context.id).toBe("crossing-paths");
    expect(report.code).toContain("const me = plan()[id()];");
    expect(report.runState).toBe("break");
    expect(report.pause).toMatchObject({ line: 9, droneId: 9, tick: 4 });
    expect(report.breakpoints).toEqual([9]);

    const [download] = await Promise.all([page.waitForEvent("download"), toast.getByRole("button", { name: "Download" }).click()]);
    expect(download.suggestedFilename()).toMatch(/^swarmgoals-report-crossing-paths-t\d+\.json$/);
    const file = await readFile(await download.path(), "utf8");
    expect(JSON.parse(file)).toEqual(report);
  });
});
