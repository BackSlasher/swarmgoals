// The Drone tab while paused at a breakpoint: sections fold (and stay folded),
// big values open one level per click, constants sit apart, folded; the eval box
// runs an expression as the paused drone (read-only), and a pinned watch is
// evaluated again at the next pause.
import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures.mjs";

test("on-the-beat: paused at a breakpoint, eval, pin a watch, fold a section", async ({ page, openApp, shot }) => {
  const solution = await readFile("/harness/solutions/on_the_beat.js", "utf8");
  const line = solution.split("\n").findIndex((l) => l.includes("const s = mySlot(x);")) + 1;
  expect(line).toBeGreaterThan(0);
  await page.setViewportSize({ width: 1400, height: 1400 }); // a tall dock, for the screenshot
  await openApp("on-the-beat");
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe("on-the-beat");
  await page.evaluate(({ c, l }) => {
    window.swarm.editor.setCode(c, [{ line: l, drone: 2 }]);
    window.swarm.load();
    window.swarm.selectDrone(2);
  }, { c: solution, l: line });
  await page.locator("#run").click();
  await page.waitForFunction(() => window.swarm.state.runState === "break" && window.swarm.state.inspect?.paused);
  const pane = page.locator("#inspector");
  expect(await page.evaluate(() => window.swarm.state.pause)).toMatchObject({ tick: 1, droneId: 2, line });

  // constants apart and folded; the variables that change on top
  const consts = pane.locator('[data-sec="constants"]');
  await expect(consts).toHaveClass(/folded/);
  await expect(consts.locator("h4")).toHaveText(/Constants \(2\)/);
  await expect(pane.locator('[data-sec="globals"] th')).toHaveText(["frame", "t"]);
  await consts.locator("h4").click();
  await expect(consts).not.toHaveClass(/folded/);
  const frames = consts.locator('.tv-toggle[data-path="g/frames"]');
  await expect(frames).toHaveText("Array(3) ▸");
  await frames.click();
  await expect(consts.locator('.tv-toggle[data-path="g/frames/0"]')).toHaveText(/^Array\(\d+\) ▸$/);

  // eval as the paused drone: locals and the script's functions
  const input = pane.locator(".eval-input");
  await input.fill("mySlot(x)");
  await input.press("Enter");
  const out = pane.locator(".eval-out");
  await expect(out).toContainText("mySlot(x) = {x, y, r, g, b} ▸");
  await out.locator(".tv-toggle").click();
  const x = await page.evaluate(() => window.swarm.state.inspect.locals.find((v) => v.name === "x").value);
  await expect(out.locator(".tv-row").nth(1)).toHaveText(`x: ${x}`);
  // read-only: an action is refused, the run is untouched
  await input.fill("move(1, 0)");
  await input.press("Enter");
  await expect(out.locator(".eval-err")).toHaveText("eval is read-only: move() changes the world");
  await input.fill("frame = 2");
  await input.press("Enter");
  await expect(out.locator(".eval-err")).toHaveText("eval is read-only: `frame = 2` changes a variable");

  // pin a watch
  await input.fill("mySlot(x).y - y");
  await pane.getByRole("button", { name: "Pin" }).click();
  const watches = pane.locator('[data-sec="watches"]');
  await expect(watches.locator("th")).toHaveText(["mySlot(x).y - y"]);
  await expect(watches.locator("td").first()).toHaveText(/^-?\d+$/);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("swarmgoals.ui.v1")).watches["on-the-beat"])).toEqual(["mySlot(x).y - y"]);

  // typing survives the pane's re-renders (focus and text)
  await input.fill("frames.len");
  await pane.locator('[data-sec="tick"] h4').click(); // folds This tick: a re-render
  await expect(pane.locator('[data-sec="tick"]')).toHaveClass(/folded/);
  await expect(input).toHaveValue("frames.len");
  await pane.locator('[data-sec="tick"] h4').click();
  await input.fill("frames.length");
  await input.press("Enter");
  await expect(out).toContainText("frames.length = 3");
  await input.fill("mySlot(x)");
  await input.press("Enter");
  await expect(out.locator(".tv-row").nth(1)).toHaveText(`x: ${x}`); // still open: trees keep their paths

  // fold Neighbours
  await pane.locator('[data-sec="nb"] h4').click();
  await expect(pane.locator('[data-sec="nb"]')).toHaveClass(/folded/);
  await page.evaluate(() => window.swarm.showTab("inspector"));
  await shot("pane", { locator: page.locator("#dock") });

  // the next pause: the watch is evaluated again, the fold and the open tree stay, the old eval result goes
  const tick = await page.evaluate(() => window.swarm.state.pause.tick);
  await page.locator("#dbgContinue").click();
  await page.waitForFunction((t) => window.swarm.state.runState === "break" && window.swarm.state.pause?.tick === t + 1, tick);
  await expect.poll(() => page.evaluate(() => window.swarm.state.inspect?.watches?.[0]?.result?.ok)).toBe(true);
  await expect(watches.locator("td").first()).toHaveText(/^-?\d+$/);
  await expect(pane.locator('[data-sec="nb"]')).toHaveClass(/folded/);
  await expect(consts.locator('.tv-toggle[data-path="g/frames/0"]')).toBeVisible();
  await expect(out).toHaveCount(0);

  // the folds persist across a reload
  await page.reload();
  await page.waitForFunction(() => !!window.swarm?.editor);
  const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem("swarmgoals.ui.v1")));
  expect(prefs.collapsed).toMatchObject({ "insp.nb": true, "insp.constants": false });
  expect(prefs.watches["on-the-beat"]).toEqual(["mySlot(x).y - y"]);
});
