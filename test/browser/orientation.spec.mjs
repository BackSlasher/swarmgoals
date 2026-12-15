// The grid is a horizontal plane drawn from above: x to the right, y forward,
// so y grows upwards on screen for every level. Act 1 pads are row 0, the
// bottom row; the pictures lie ahead of them, higher on screen.
import { expect, test } from "./fixtures.mjs";

/** Screen geometry of the current snapshot: drone and goal-target centres in canvas CSS px. */
async function geometry(page) {
  return page.evaluate(() => {
    const { renderer, state } = window.swarm;
    const l = renderer.layout();
    const top = (y) => l.oy + (l.height - 1 - y) * l.cell;
    const centre = (c) => ({ x: l.ox + (c.x + 0.5) * l.cell, y: top(c.y) + 0.5 * l.cell });
    const s = state.snap;
    return {
      layout: l,
      tick: s.tick,
      drones: s.drones.map((d) => ({ id: d.id, cell: { x: d.x, y: d.y }, ...centre(d) })),
      targets: (s.goal.targets ?? []).map((t) => ({ cell: { x: t.x, y: t.y }, color: t.color, ...centre(t) })),
      obstacles: Array.from({ length: s.obstacles.length / 2 }, (_, i) => centre({ x: s.obstacles[2 * i], y: s.obstacles[2 * i + 1] })),
    };
  });
}

/** RGB of the canvas pixel at a canvas-relative CSS position. */
async function pixel(page, x, y) {
  return page.evaluate(
    ([x, y]) => {
      const c = document.querySelector("#view");
      const k = c.width / c.clientWidth;
      return Array.from(c.getContext("2d").getImageData(Math.floor(x * k), Math.floor(y * k), 1, 1).data.slice(0, 3));
    },
    [x, y],
  );
}

async function clickCanvas(page, x, y) {
  const box = await page.locator("#view").boundingBox();
  await page.mouse.click(box.x + x, box.y + y);
}

test.describe("y-up orientation", () => {
  // These checks read pixels of the 2D schematic canvas: start in the 2D view.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("swarmgoals.ui.v1", JSON.stringify({ view: "2d" })));
  });

  test("First light: drones start on the bottom row, the chevron lies above them", async ({ page, openApp, shot }) => {
    await openApp("first-light");
    await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe("first-light");
    await page.waitForFunction(() => window.swarm.state.snap?.tick === 0 && window.swarm.renderer.layout().cell > 2);
    await page.waitForTimeout(300); // a frame or two
    const g = await geometry(page);
    const { layout: l } = g;
    expect(g.drones).toHaveLength(8);
    expect(g.targets).toHaveLength(8);
    const padY = l.oy + (l.height - 0.5) * l.cell; // centre of the bottom row
    for (const d of g.drones) {
      expect(d.cell.y, `drone ${d.id} cell`).toBe(0);
      expect(d.y, `drone ${d.id} on screen`).toBeCloseTo(padY, 5);
    }
    const lowestTarget = Math.max(...g.targets.map((t) => t.y));
    expect(lowestTarget, "every chevron pixel is above the pad on screen").toBeLessThan(padY);
    // The chevron's peak (largest y) is its highest point on screen.
    const peak = g.targets.reduce((a, b) => (b.cell.y > a.cell.y ? b : a));
    expect(peak.y).toBe(Math.min(...g.targets.map((t) => t.y)));

    // What is drawn agrees: drone bodies at the bottom, ghost pixels above.
    const board = await pixel(page, l.ox + 0.5 * l.cell, l.oy + 0.5 * l.cell);
    for (const d of g.drones) {
      const p = await pixel(page, d.x, d.y);
      expect(p, `drone ${d.id} is drawn at its cell`).not.toEqual(board);
    }
    for (const t of g.targets) {
      const [r, gr] = await pixel(page, t.x, t.y);
      // a faint tint of the target colour over the board: red rises clearly, green follows the colour
      expect(r - board[0], `ghost pixel at (${t.cell.x}, ${t.cell.y}) is drawn`).toBeGreaterThan(20);
      expect(gr, `ghost pixel at (${t.cell.x}, ${t.cell.y}) has its own colour`).toBeGreaterThanOrEqual(board[1]);
    }
    // The cell above each pad drone is plain board (nothing drawn there).
    expect(await pixel(page, g.drones[0].x, g.drones[0].y - l.cell)).toEqual(board);
    await shot("first-light-start");
  });

  test("clicking a drone selects that drone", async ({ page, openApp, shot }) => {
    await openApp("first-light");
    await expect.poll(() => page.evaluate(() => window.swarm.ctx?.level?.id)).toBe("first-light");
    await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
    // Step a few ticks with the starter code so the drones fan out over several rows.
    for (let i = 0; i < 6; i++) {
      const t = await page.evaluate(() => window.swarm.state.snap.tick);
      await page.locator("#step").click();
      await page.waitForFunction((t) => window.swarm.state.snap?.tick > t, t);
    }
    await page.waitForTimeout(400); // let the glide finish
    const g = await geometry(page);
    const rows = new Set(g.drones.map((d) => d.cell.y));
    expect(rows.size, "drones are on different rows").toBeGreaterThan(1);
    for (const d of g.drones) {
      await clickCanvas(page, d.x, d.y);
      await expect.poll(() => page.evaluate(() => window.swarm.state.selected), `click on drone ${d.id} at (${d.cell.x}, ${d.cell.y})`).toBe(d.id);
    }
    // Pick one off the pad, then check the inspector agrees.
    const far = g.drones.reduce((a, b) => (b.cell.y > a.cell.y ? b : a));
    await clickCanvas(page, far.x, far.y);
    await expect.poll(() => page.evaluate(() => window.swarm.state.inspect?.id)).toBe(far.id);
    await page.waitForTimeout(200);
    await shot("first-light-selected");
    // An empty cell clears the selection.
    const l = g.layout;
    await clickCanvas(page, l.ox + 0.5 * l.cell, l.oy + 0.5 * l.cell);
    await expect.poll(() => page.evaluate(() => window.swarm.state.selected)).toBe(null);
  });

  test("a sandbox premade renders with y up and runs", async ({ page, openApp, shot }) => {
    test.setTimeout(120_000); // per-pixel checks are slow under software WebGL when the whole suite runs in parallel
    await openApp("sandbox/walls");
    await page.waitForFunction(() => window.swarm.state.snap?.tick === 0 && window.swarm.state.snap.obstacles.length > 0);
    await page.waitForTimeout(300);
    const g = await geometry(page);
    const l = g.layout;
    // Walls are drawn at their cells: wall (14, 0) sits on the bottom row.
    const wallColour = [0x4a, 0x3a, 0x86]; // scene.obstacle of the neon-night theme (src/ui/theme/neonNight.ts)
    const bottomWall = g.obstacles.find((o) => Math.abs(o.y - (l.oy + (l.height - 0.5) * l.cell)) < 1e-6);
    expect(bottomWall, "a wall cell on row 0 is drawn on the bottom row").toBeDefined();
    for (const o of g.obstacles) expect(await pixel(page, o.x, o.y)).toEqual(wallColour);
    for (const d of g.drones) expect(await pixel(page, d.x, d.y)).not.toEqual(wallColour);
    await shot("sandbox-walls-start");

    await page.locator("#run").click();
    await page.waitForFunction(() => window.swarm.state.snap?.tick >= 30 || window.swarm.state.snap?.outcome, null, { timeout: 30_000 });
    const after = await page.evaluate(() => ({ tick: window.swarm.state.snap.tick, outcome: window.swarm.state.snap.outcome?.kind ?? null }));
    test.info().annotations.push({ type: "walls run", description: JSON.stringify(after) });
    expect(after.tick).toBeGreaterThan(0);
    await page.locator("#pause").click();
    await page.waitForTimeout(300);
    await shot("sandbox-walls-running");
  });

  test("the gather premade renders and reaches its goal", async ({ page, openApp, shot }) => {
    await openApp("sandbox/gather-20");
    await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
    await page.locator("#run").click();
    await page.waitForFunction(() => window.swarm.state.snap?.outcome, null, { timeout: 45_000 });
    const outcome = await page.evaluate(() => window.swarm.state.snap.outcome.kind);
    expect(outcome).toBe("goal");
    await page.waitForTimeout(300);
    await shot("sandbox-gather-done");
  });
});
