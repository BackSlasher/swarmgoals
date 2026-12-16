// The 3D view (default): renders, hit-tests clicks, shows crash and solved
// effects, toggles to the 2D schematic and back, and copes with 500 drones.
// WebGL runs on SwiftShader in the container, so frame times are software ones.
import { expect, test } from "./fixtures.mjs";

const FIRST_LIGHT_SOLUTION = `
function step() {
  const me = plan()[id()];
  const { x, y } = pos();
  light(me.r, me.g, me.b);
  if (y < me.y) {
    move(0, 1);
  } else if (x < me.x) {
    move(1, 0);
  } else if (x > me.x) {
    move(-1, 0);
  }
}
`;

async function open3d(page, openApp, route) {
  await openApp(route);
  await page.waitForFunction(() => window.swarm.renderer.r3 && window.swarm.renderer.mode === "3d");
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
  await page.waitForTimeout(400);
}

async function clickCanvas(page, x, y) {
  const box = await page.locator("#view").boundingBox();
  await page.mouse.click(box.x + x, box.y + y);
}

async function stepTicks(page, n) {
  for (let i = 0; i < n; i++) {
    const t = await page.evaluate(() => window.swarm.state.snap.tick);
    await page.locator("#step").click();
    await page.waitForFunction((t) => window.swarm.state.snap?.tick > t, t);
  }
}

test.describe("3D view", () => {
  test("First light in 3D: start, renders on demand, mid-run", async ({ page, openApp, shot }) => {
    await open3d(page, openApp, "first-light");
    await expect(page.locator("#viewToggle")).toHaveAttribute("data-mode", "3d");
    await expect(page.locator("canvas.view3d")).toBeVisible();
    const info = await page.evaluate(() => {
      const r = window.swarm.renderer.r3;
      return { cellPx: r.cellPx, stats: { ...r.stats } };
    });
    test.info().annotations.push({ type: "3d start", description: JSON.stringify(info) });
    expect(info.stats.rendered).toBeGreaterThan(0);
    // Idle: nothing animates, so no frames are rendered.
    const before = await page.evaluate(() => window.swarm.renderer.r3.stats.rendered);
    await page.waitForTimeout(1000);
    const after = await page.evaluate(() => ({ ...window.swarm.renderer.r3.stats }));
    test.info().annotations.push({ type: "idle 1s", description: JSON.stringify({ before, after }) });
    expect(after.rendered - before, "idle frames rendered in 1 s").toBeLessThanOrEqual(1);
    await shot("3d-first-light-start");

    await page.evaluate((code) => window.swarm.editor.setCode(code), FIRST_LIGHT_SOLUTION);
    await page.locator("#run").click();
    await page.waitForFunction(() => window.swarm.state.snap?.tick >= 6);
    await page.locator("#pause").click();
    await page.waitForTimeout(400);
    await shot("3d-first-light-mid");
  });

  test("clicking a drone in 3D selects it, and the inspector agrees", async ({ page, openApp, shot }) => {
    await open3d(page, openApp, "first-light");
    await page.evaluate((code) => window.swarm.editor.setCode(code), FIRST_LIGHT_SOLUTION);
    await page.evaluate(() => window.swarm.load());
    await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
    await stepTicks(page, 7);
    await page.waitForTimeout(400);
    const drones = await page.evaluate(() => {
      const r = window.swarm.renderer.r3;
      return window.swarm.state.snap.drones.map((d) => ({ id: d.id, x: d.x, y: d.y, ...r.droneScreenPos(d.id) }));
    });
    expect(new Set(drones.map((d) => d.y)).size, "drones on several rows").toBeGreaterThan(1);
    for (const d of drones) {
      await clickCanvas(page, d.px, d.py);
      await expect.poll(() => page.evaluate(() => window.swarm.state.selected), `click on drone ${d.id} at (${d.x}, ${d.y})`).toBe(d.id);
    }
    const far = drones.reduce((a, b) => (b.y > a.y ? b : a));
    await clickCanvas(page, far.px, far.py);
    await expect.poll(() => page.evaluate(() => window.swarm.state.inspect?.id)).toBe(far.id);
    await expect(page.locator("#inspectorHint")).toHaveText(`#${far.id}`);
    // The cell picked under a ground point agrees with cellAt.
    const cell = await page.evaluate(() => window.swarm.renderer.cellAt(10, 10));
    expect(cell).toBeNull();
    await page.waitForTimeout(200);
    await shot("3d-selected");
    // Clicking empty floor clears the selection.
    const empty = await page.evaluate(() => {
      const r = window.swarm.renderer.r3;
      const s = window.swarm.state.snap;
      // an empty cell of the field, far from the drones
      for (let py = 0; py < 900; py += 6)
        for (let px = 0; px < 1400; px += 6) {
          const c = r.cellAt(px, py);
          if (c && c.y >= s.height - 2 && !s.drones.some((d) => d.x === c.x && d.y === c.y) && r.droneAt(px, py) === null) return { px, py };
        }
      return null;
    });
    expect(empty).not.toBeNull();
    await clickCanvas(page, empty.px, empty.py);
    await expect.poll(() => page.evaluate(() => window.swarm.state.selected)).toBe(null);
  });

  test("a crash in 3D", async ({ page, openApp, shot }) => {
    await open3d(page, openApp, "crossing-paths");
    await page.locator("#run").click();
    await page.waitForFunction(() => window.swarm.state.snap?.outcome?.kind === "crash", null, { timeout: 30_000 });
    await page.waitForTimeout(450);
    await shot("3d-crash-burst");
    await page.waitForTimeout(1600);
    await shot("3d-crash");
  });

  test("the solved state in 3D", async ({ page, openApp, shot }) => {
    await open3d(page, openApp, "first-light");
    await page.evaluate((code) => window.swarm.editor.setCode(code), FIRST_LIGHT_SOLUTION);
    await page.locator("#run").click();
    await page.waitForFunction(() => window.swarm.state.snap?.outcome?.kind === "goal", null, { timeout: 30_000 });
    await page.waitForTimeout(900);
    await shot("3d-solved");
  });

  test("V and the corner button toggle 2D and back; typing V in the editor does not", async ({ page, openApp, shot }) => {
    await open3d(page, openApp, "first-light");
    const prefView = () => page.evaluate(() => JSON.parse(localStorage.getItem("swarmgoals.ui.v1") ?? "{}").view ?? null);
    await page.locator("#editor .cm-content").click();
    await page.keyboard.type("v");
    await expect.poll(() => page.evaluate(() => window.swarm.renderer.mode)).toBe("3d");
    await page.keyboard.press("Backspace");
    await page.locator("#brand").click();
    await page.keyboard.press("v");
    await expect.poll(() => page.evaluate(() => window.swarm.renderer.mode)).toBe("2d");
    await expect(page.locator("#viewToggle")).toHaveAttribute("data-mode", "2d");
    await expect(page.locator("canvas.view3d")).toBeHidden();
    expect(await prefView()).toBe("2d");
    await page.waitForTimeout(200);
    await shot("2d-toggled");
    // Remembered across a reload.
    await page.reload();
    await page.waitForFunction(() => !!window.swarm?.editor);
    await expect.poll(() => page.evaluate(() => window.swarm.renderer.mode)).toBe("2d");
    await page.locator("#viewToggle").click();
    await expect.poll(() => page.evaluate(() => window.swarm.renderer.mode)).toBe("3d");
    await expect(page.locator("canvas.view3d")).toBeVisible();
    expect(await prefView()).toBe("3d");
    await page.waitForTimeout(400);
    await shot("3d-toggled-back");
  });

  test("Gather (500) in 3D, with frame times", async ({ page, openApp, shot }) => {
    test.setTimeout(120_000);
    await open3d(page, openApp, "sandbox/gather-500");
    await shot("3d-gather-500-start");
    await page.locator("#run").click();
    await page.waitForFunction(() => window.swarm.state.snap?.tick >= 3, null, { timeout: 60_000 });
    const measure = () =>
      page.evaluate(async () => {
        const r = window.swarm.renderer.r3;
        r.forceContinuous = true;
        const s0 = { ...r.stats };
        const times = [];
        await new Promise((done) => {
          let last = performance.now();
          const t0 = last;
          const tick = (now) => {
            times.push(now - last);
            last = now;
            if (now - t0 < 4000) requestAnimationFrame(tick);
            else done();
          };
          requestAnimationFrame(tick);
        });
        r.forceContinuous = false;
        const s1 = { ...r.stats };
        times.sort((a, b) => a - b);
        const mean = times.reduce((a, b) => a + b, 0) / times.length;
        const c = document.querySelector("canvas.view3d");
        const g = c.getContext("webgl2");
        const ext = g?.getExtension("WEBGL_debug_renderer_info");
        return {
          drones: window.swarm.state.snap.drones.length,
          runState: window.swarm.state.runState,
          tick: window.swarm.state.snap.tick,
          frames: times.length,
          fps: +(1000 / mean).toFixed(1),
          frameMsMean: +mean.toFixed(1),
          frameMsP50: +times[Math.floor(times.length / 2)].toFixed(1),
          frameMsP95: +times[Math.floor(times.length * 0.95)].toFixed(1),
          rendered: s1.rendered - s0.rendered,
          cpuMsAvg: +s1.avgMs.toFixed(2),
          cellPx: +r.cellPx.toFixed(2),
          canvas: `${c.width}x${c.height}`,
          gl: ext ? g.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "unknown",
        };
      });
    const running = await measure();
    await page.locator("#pause").click();
    await page.waitForFunction(() => window.swarm.state.runState === "paused");
    const paused = await measure();
    const perf = { running, paused };
    console.log(`GATHER500 ${JSON.stringify(perf)}`);
    test.info().annotations.push({ type: "gather-500 perf", description: JSON.stringify(perf) });
    expect(running.drones).toBe(500);
    await page.waitForTimeout(300);
    await shot("3d-gather-500-running");
  });
});
