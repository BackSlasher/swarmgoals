// Assigned picture cells, toy animals and errors ending the run:
// - Crossing paths in 3D and 2D shows an animal on every drone and on every assigned tile;
// - a drone on someone else's pixel doesn't count (goal progress and status say so);
// - a runtime error ends the run with the crash toast, and Inspect points at the drone and line;
// - a failed assert() does the same, quoting its message;
// - frame times at 500 drones with the animals forced on.
import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures.mjs";

// The loophole Crossing paths had before pixels were assigned (src/levels/decoys/crossing-paths/reassign-by-pad-order.js).
const REASSIGN = `
let target = null;

function before(a, b) {
  return a.x < b.x || (a.x === b.x && a.y < b.y);
}

function step() {
  const { x, y } = pos();
  if (target === null) {
    const k = x - 2;
    for (const p of plan()) {
      if (plan().filter((q) => before(q, p)).length === k) target = p;
    }
  }
  if (y < target.y) {
    move(0, 1);
  } else if (x < target.x) {
    move(1, 0);
  } else if (x > target.x) {
    move(-1, 0);
  }
}
`;

async function open(page, openApp, route, mode = "3d") {
  await openApp(route);
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
  const now = await page.evaluate(() => window.swarm.renderer.mode);
  if (now !== mode) await page.locator("#viewToggle").click();
  await expect.poll(() => page.evaluate(() => window.swarm.renderer.mode)).toBe(mode);
  await page.waitForTimeout(400);
}

async function setCode(page, code) {
  await page.evaluate((c) => {
    window.swarm.editor.setCode(c);
    window.swarm.load();
  }, code);
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
}

// Slider 70 is about 126 ticks/s, 50 about 32 (log scale).
async function fast(page, value = "70") {
  await page.evaluate((v) => {
    const s = document.querySelector("#speed");
    s.value = v;
    s.dispatchEvent(new Event("input"));
  }, value);
}

async function runUntil(page, tick) {
  await page.locator("#run").click();
  await page.waitForFunction((t) => (window.swarm.state.snap?.tick ?? 0) >= t || window.swarm.state.snap?.outcome, tick, { timeout: 30_000 });
  if (await page.locator("#pause").isEnabled()) await page.locator("#pause").click();
  await page.waitForFunction(() => window.swarm.state.runState !== "running");
  await page.waitForTimeout(500);
}

test.describe("animals and assigned cells", () => {
  test("Crossing paths: animals on drones and tiles, in 3D and 2D", async ({ page, openApp, shot }) => {
    await open(page, openApp, "crossing-paths", "3d");
    const g = await page.evaluate(() => window.swarm.state.snap.goal);
    expect(g.targets.every((c) => typeof c.drone === "number")).toBe(true);
    expect(g.filled).toBe(0);
    await shot("animals-3d-crossing-start");
    const solution = await readFile("/harness/solutions/crossing_paths.js", "utf8");
    await setCode(page, solution);
    // Slower than fast(): the solution finishes at tick 99, and at full speed it can get there before Pause is clicked.
    await fast(page, "50");
    await runUntil(page, 70);
    expect(await page.evaluate(() => window.swarm.state.snap.outcome)).toBeNull(); // still mid-run
    const mid = await page.evaluate(() => window.swarm.state.snap.goal);
    test.info().annotations.push({ type: "mid-run goal", description: JSON.stringify({ filled: mid.filled, wrong: mid.wrongDrone }) });
    expect(mid.wrongDrone).toEqual([]);
    await shot("animals-3d-crossing-mid");
    await page.locator("#viewToggle").click();
    await expect.poll(() => page.evaluate(() => window.swarm.renderer.mode)).toBe("2d");
    await page.waitForTimeout(300);
    await shot("animals-2d-crossing-mid");
  });

  test("a wrong drone on an assigned pixel doesn't count", async ({ page, openApp, shot }) => {
    await open(page, openApp, "crossing-paths", "3d");
    await setCode(page, REASSIGN);
    await fast(page);
    await runUntil(page, 25);
    const s = await page.evaluate(() => {
      const snap = window.swarm.state.snap;
      return { tick: snap.tick, outcome: snap.outcome, filled: snap.goal.filled, met: snap.goal.met, wrong: snap.goal.wrongDrone };
    });
    test.info().annotations.push({ type: "wrong drones", description: JSON.stringify(s) });
    expect(s.outcome).toBeNull(); // no crash, no goal: the picture looks right but isn't
    expect(s.met).toBe(false);
    expect(s.wrong.length).toBeGreaterThan(5);
    expect(s.filled).toBeLessThan(12);
    // the Results tab's live card names the first wrong pixel
    await page.getByRole("tab", { name: /Results/ }).click();
    const status = page.locator(".wrong-drone");
    await expect(status).toBeVisible();
    await expect(status).toHaveText(/^\(\d+, \d+\) wants the \w+ \(drone \d+\), not the \w+ \(drone \d+\)/);
    // the inspector words it for the drone on the first wrong cell
    const w = s.wrong[0];
    await page.evaluate((id) => window.swarm.selectDrone(id), w.have);
    await expect(page.locator("#inspector")).toContainText(`now on (${w.x}, ${w.y}), which wants the`);
    await page.waitForTimeout(400);
    await shot("animals-3d-wrong-drone");
    await page.locator("#viewToggle").click();
    await expect.poll(() => page.evaluate(() => window.swarm.renderer.mode)).toBe("2d");
    await page.waitForTimeout(300);
    await shot("animals-2d-wrong-drone");
  });

  test("a runtime error ends the run with the crash toast", async ({ page, openApp, shot }) => {
    await open(page, openApp, "first-light", "3d");
    await setCode(page, `// plan is a function: plan[id()] reads a property it doesn't have, a runtime error
function step() {
  const { x, y } = pos();
  if (y >= 2) {
    const me = plan[id()];
    light(me.r, me.g, me.b);
  }
  move(0, 1);
}
`);
    await page.locator("#run").click();
    const toast = page.locator('[data-toast="crash"]');
    await expect(toast).toBeVisible();
    await expect(toast.locator(".toast-title")).toHaveText(/^Crash at tick 3: drone 0's code failed at line 5: `plan` is a function: it has no property `0`.*\(and 7 more crashes\)$/);
    const o = await page.evaluate(() => window.swarm.state.snap.outcome);
    expect(o.kind).toBe("crash");
    expect(o.crashes.every((c) => c.reason === "error" && c.line === 5)).toBe(true);
    expect(await page.evaluate(() => window.swarm.state.runState)).toBe("ended");
    await page.waitForTimeout(1600); // past the burst
    await shot("error-crash-toast");
    await toast.getByRole("button", { name: "Inspect" }).click();
    await expect.poll(() => page.evaluate(() => window.swarm.state.inspect?.id)).toBe(0);
    await expect(page.locator("#inspector")).toContainText("line 5");
    await page.waitForTimeout(300);
    await shot("error-crash-inspect");
  });

  test("a failed assert() ends the run, and the toast and Results quote its message", async ({ page, openApp, shot }) => {
    await open(page, openApp, "first-light", "3d");
    await setCode(page, `// drone 3 checks itself: on tick 4 its assert fails
let t = 0;

function step() {
  t++;
  assert(id() !== 3 || t < 4, "lost my berth");
  move(0, 1);
}
`);
    await page.locator("#run").click();
    const toast = page.locator('[data-toast="crash"]');
    await expect(toast).toBeVisible();
    await expect(toast.locator(".toast-title")).toHaveText("Crash at tick 4: drone 3's code failed at line 6: assert failed: lost my berth");
    const o = await page.evaluate(() => window.swarm.state.snap.outcome);
    expect(o.crashes).toEqual([expect.objectContaining({ reason: "error", drones: [3], line: 6 })]);
    await page.getByRole("tab", { name: /Results/ }).click();
    await expect(page.locator("#results")).toContainText("Drone 3's code failed at line 6: assert failed: lost my berth.");
    await expect(page.locator("#results")).toContainText("stopped: its own assert() failed");
    await page.waitForTimeout(1600); // past the burst
    await shot("assert-failure");
  });

  for (const animals of ["on", "off"]) {
    test(`perf: Gather (500) in 3D with animals ${animals}`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.goto(`/?animals=${animals}#/sandbox/gather-500`);
      await page.waitForFunction(() => window.swarm?.renderer?.r3 && window.swarm.state.snap?.tick === 0);
      await page.waitForTimeout(500);
      const r = await page.evaluate(async () => {
        const r3 = window.swarm.renderer.r3;
        r3.forceContinuous = true;
        const times = [];
        await new Promise((done) => {
          let last = performance.now();
          const t0 = last;
          const f = (now) => {
            times.push(now - last);
            last = now;
            if (now - t0 < 4000) requestAnimationFrame(f);
            else done();
          };
          requestAnimationFrame(f);
        });
        r3.forceContinuous = false;
        const mean = times.reduce((a, b) => a + b, 0) / times.length;
        return { fps: +(1000 / mean).toFixed(1), frameMs: +mean.toFixed(1), cpuMs: +r3.stats.avgMs.toFixed(2), toppers: r3.toppers?.count ?? null };
      });
      console.log(`ANIMALS500 animals=${animals} ${JSON.stringify(r)}`);
      test.info().annotations.push({ type: `gather-500 animals=${animals}`, description: JSON.stringify(r) });
      if (animals === "on") expect(r.toppers).toBe(500);
      else expect(r.toppers).toBe(0);
    });
  }
});
