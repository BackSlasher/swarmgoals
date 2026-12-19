// The look: self-hosted fonts load, nothing is requested from other hosts, and
// screenshots of the main states for a visual check against the style mockups
// (workbench mid-run, crash toast, solved toast, sandbox, editor tooltips).
import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures.mjs";

/** Requests to anything but the local test server (fonts.googleapis.com, CDNs...). */
function watchExternal(page) {
  const external = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.protocol === "data:" || u.protocol === "blob:") return;
    if (u.hostname !== "127.0.0.1" && u.hostname !== "localhost") external.push(r.url());
  });
  return external;
}

async function openLevel(page, openApp, id) {
  await openApp(id);
  await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe(id);
  await page.waitForFunction(() => window.swarm.state.snap && window.swarm.renderer.layout().cell > 2);
}

/** Replace the code, load it (tick 0) and wait for the world. */
async function setCode(page, code) {
  await page.evaluate((c) => {
    window.swarm.editor.setCode(c);
    window.swarm.load();
  }, code);
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0 && window.swarm.state.runState !== "running");
}

test("theme: fonts are self-hosted and load, no external requests", async ({ page, openApp }) => {
  const external = watchExternal(page);
  await openLevel(page, openApp, "first-light");
  await page.evaluate(() => document.fonts.ready);
  const fonts = await page.evaluate(async () => {
    const families = ["Fredoka", "Outfit", "JetBrains Mono"];
    await Promise.all(families.map((f) => document.fonts.load(`600 16px "${f}"`)));
    return families.map((f) => ({
      family: f,
      check: document.fonts.check(`600 16px "${f}"`),
      loaded: [...document.fonts].some((face) => face.family.replace(/"/g, "") === f && face.status === "loaded"),
    }));
  });
  test.info().annotations.push({ type: "fonts", description: JSON.stringify(fonts) });
  for (const f of fonts) {
    expect(f.check, `${f.family} check`).toBe(true);
    expect(f.loaded, `${f.family} loaded from a local @font-face`).toBe(true);
  }
  // The UI actually uses them.
  const used = await page.evaluate(() => ({
    brand: getComputedStyle(document.querySelector("#brand")).fontFamily,
    body: getComputedStyle(document.body).fontFamily,
    code: getComputedStyle(document.querySelector("#editor .cm-scroller")).fontFamily,
    theme: document.documentElement.dataset.theme,
    text: getComputedStyle(document.documentElement).getPropertyValue("--text").trim(),
  }));
  expect(used.brand).toMatch(/Fredoka/);
  expect(used.body).toMatch(/Outfit/);
  expect(used.code).toMatch(/JetBrains Mono/);
  expect(used.theme).toBe("neon-night");
  expect(used.text).toBe("#EFE9FF");
  // The licences ship next to the fonts.
  for (const dir of ["fredoka", "outfit", "jetbrains-mono"]) {
    const r = await page.request.get(`/fonts/${dir}/OFL.txt`);
    expect(await r.text(), `${dir}/OFL.txt`).toContain("SIL Open Font License");
  }
  expect(external, "requests to external hosts").toEqual([]);
});

test("look: workbench on level 1 mid-run", async ({ page, openApp, shot }) => {
  const external = watchExternal(page);
  await openLevel(page, openApp, "first-light");
  await page.locator("#run").click();
  await page.waitForFunction(() => (window.swarm.state.snap?.tick ?? 0) >= 4);
  await page.locator("#pause").click();
  await page.waitForFunction(() => window.swarm.state.runState === "paused");
  await page.evaluate(() => window.swarm.selectDrone(3));
  await page.waitForFunction(() => window.swarm.state.inspect?.id === 3);
  await page.waitForTimeout(250);
  await shot("look-workbench-midrun");
  // and while it runs, with the pause button active
  await page.locator("#run").click();
  await page.waitForTimeout(200);
  await shot("look-workbench-running");
  expect(external).toEqual([]);
});

test("look: crash toast", async ({ page, openApp, shot }) => {
  await openLevel(page, openApp, "first-light");
  await setCode(page, `// drone 1 flies into drone 2, which stays put
function step() {
  light(255, 120, 60);
  if (id() === 1) {
    move(1, 0);
  }
}
`);
  await page.locator("#run").click();
  const toast = page.locator('[data-toast="crash"]');
  await expect(toast).toBeVisible();
  await expect(toast.locator(".toast-kicker")).toHaveText("Lights out");
  await expect(toast.getByRole("button", { name: /Rewind 5 ticks/ })).toBeVisible();
  await page.waitForTimeout(1600); // past the burst
  await shot("look-crash-toast");
});

test("look: solved toast", async ({ page, openApp, shot }) => {
  const solution = await readFile("/harness/solutions/first_light.js", "utf8");
  await openLevel(page, openApp, "first-light");
  await setCode(page, solution);
  await page.evaluate(() => {
    const s = document.querySelector("#speed");
    s.value = "100";
    s.dispatchEvent(new Event("input"));
  });
  await page.locator("#run").click();
  const toast = page.locator('[data-toast="verdict"].success');
  await expect(toast).toBeVisible({ timeout: 30_000 });
  await expect(toast.locator(".toast-title")).toHaveText("Solved!");
  // the toast announces; the score pills are in the Results tab's verdict card
  await expect(toast).toContainText("Scores are in Results");
  await expect(page.locator('[data-role="results"] [data-role="verdict"] .score-pill')).toHaveCount(3); // no Drones score: it can't vary here
  await page.waitForTimeout(300);
  await shot("look-solved-toast");
});

test("look: sandbox mode", async ({ page, openApp, shot }) => {
  await openApp("sandbox");
  await page.waitForFunction(() => document.body.dataset.mode === "sandbox" && window.swarm.state.snap);
  await page.locator("#run").click();
  await page.waitForFunction(() => (window.swarm.state.snap?.tick ?? 0) >= 6);
  await page.locator("#pause").click();
  await page.waitForTimeout(250);
  await shot("look-sandbox");
});

test("look: editor hover tooltip and autocomplete", async ({ page, openApp, shot }) => {
  await openLevel(page, openApp, "first-light");
  await setCode(page, `// First light
function step() {
  const me = plan()[id()];
  const { x, y } = pos();
  light(me.r, me.g, me.b);
  if (y < me.y) {
    move(0, 1);
  }

}
`);
  // autocomplete: type on the empty line 9
  const line9 = page.locator("#editor .cm-line").nth(8);
  await line9.click();
  await page.keyboard.press("End");
  await page.keyboard.type("mo");
  await expect(page.locator(".cm-tooltip-autocomplete")).toBeVisible();
  await page.waitForTimeout(400); // the info panel
  await shot("look-editor-autocomplete", { locator: page.locator("#side") });
  await page.keyboard.press("Escape");
  // hover tooltip over light(...)
  const light = page.locator("#editor .cm-line").nth(4).locator(".cm-call", { hasText: /^light$/ });
  const box = await light.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator(".cm-tooltip-hover")).toBeVisible();
  await page.waitForTimeout(200);
  await shot("look-editor-hover", { locator: page.locator("#side") });
  await shot("look-editor-hover-full");
});
