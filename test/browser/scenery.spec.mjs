// The fairground around the field (src/ui/scene3d/scenery.ts): a 3D backdrop
// that never moves the default framing, shows from every angle, keeps off the
// field and is ignored by picking. Saves screenshots from several angles.
import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures.mjs";

async function open3d(page, openApp, route) {
  await openApp(route);
  await page.waitForFunction(() => window.swarm.renderer.r3 && window.swarm.renderer.mode === "3d");
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
  await page.waitForTimeout(500);
}

/** Put the camera at a yaw / elevation (degrees) about the orbit target, with a zoom, and draw. */
const setView = (page, yaw, elev, zoom = 1) =>
  page.evaluate(
    ([yaw, elev, zoom]) => {
      const r = window.swarm.renderer.r3;
      const c = r.controls;
      const cam = r.camera;
      const d = cam.position.distanceTo(c.target);
      const y = (yaw * Math.PI) / 180;
      const e = (elev * Math.PI) / 180;
      cam.position.set(c.target.x - Math.sin(y) * Math.cos(e) * d, c.target.y + Math.sin(e) * d, c.target.z + Math.cos(y) * Math.cos(e) * d);
      cam.zoom = zoom;
      cam.updateProjectionMatrix();
      c.update();
      r.viewMoved();
      r.draw(performance.now());
    },
    [yaw, elev, zoom],
  );

/** The field's drawn bounds: the extent of the canvas px that pick a field cell. */
const fieldBounds = (page) =>
  page.evaluate(() => {
    const r = window.swarm.renderer.r3;
    const c = document.querySelector("#view").getBoundingClientRect();
    let [x0, y0, x1, y1] = [1e9, 1e9, -1e9, -1e9];
    for (let py = 0; py < c.height; py += 2)
      for (let px = 0; px < c.width; px += 2)
        if (r.cellAt(px, py)) {
          x0 = Math.min(x0, px);
          x1 = Math.max(x1, px);
          y0 = Math.min(y0, py);
          y1 = Math.max(y1, py);
        }
    return { x0, y0, x1, y1, view: [c.width, c.height] };
  });

/** Props whose box shows on screen (projected corners overlap the view) and that are not faded out. */
const propsInView = (page) =>
  page.evaluate(() => {
    const r = window.swarm.renderer.r3;
    const sc = r.scenery;
    const V = r.camera.position.constructor;
    const c = document.querySelector("#view").getBoundingClientRect();
    r.camera.updateMatrixWorld();
    const out = [];
    for (const b of sc.propBoxes) {
      let [x0, y0, x1, y1] = [1e9, 1e9, -1e9, -1e9];
      for (const x of [b.min[0], b.max[0]])
        for (const y of [b.min[1], b.max[1]])
          for (const z of [b.min[2], b.max[2]]) {
            const p = new V(x, y, z).project(r.camera);
            const px = ((p.x + 1) / 2) * c.width;
            const py = ((1 - p.y) / 2) * c.height;
            x0 = Math.min(x0, px);
            x1 = Math.max(x1, px);
            y0 = Math.min(y0, py);
            y1 = Math.max(y1, py);
          }
      const cx = (b.min[0] + b.max[0]) / 2;
      const cz = (b.min[2] + b.max[2]) / 2;
      const fade = sc.fade(cx, cz, (b.max[0] - b.min[0]) / 2);
      if (x1 > 0 && x0 < c.width && y1 > 0 && y0 < c.height && fade > 0.3) out.push(b.kind);
    }
    return out;
  });

// The default framing before the fairground went 3D (measured on main at 1400x900): the field must frame the same.
const BEFORE = {
  "first-light": { x0: 100, y0: 180, x1: 856, y1: 722 },
  "crossing-paths": { x0: 70, y0: 184, x1: 886, y1: 720 },
  "sandbox/gather-500": { x0: 78, y0: 152, x1: 878, y1: 726 },
};

test.describe("3D fairground", () => {
  for (const [route, want] of Object.entries(BEFORE)) {
    test(`the field frames as before: ${route}`, async ({ page, openApp }) => {
      await open3d(page, openApp, route);
      const b = await fieldBounds(page);
      test.info().annotations.push({ type: "bounds", description: JSON.stringify(b) });
      for (const k of ["x0", "y0", "x1", "y1"]) expect(Math.abs(b[k] - want[k]), `${route} ${k}: ${b[k]} vs ${want[k]}`).toBeLessThanOrEqual(3);
    });
  }

  test("scenery shows from every angle, stays off the field, and picking ignores it", async ({ page, openApp, shot }) => {
    await open3d(page, openApp, "first-light");
    // nothing stands on the field (or its rim), with room to spare
    const feet = await page.evaluate(() => {
      const r = window.swarm.renderer.r3;
      const s = window.swarm.state.snap;
      const hw = s.width / 2 + 0.2;
      const hh = s.height / 2 + 0.2;
      return r.scenery.footprints.map((f) => {
        const dx = Math.max(Math.abs(f.x) - hw, 0);
        const dz = Math.max(Math.abs(f.z) - hh, 0);
        return { ...f, gap: Math.hypot(dx, dz) - f.r, cell: r.cellAt(0, 0) };
      });
    });
    expect(feet.length).toBeGreaterThan(20);
    for (const f of feet) expect(f.gap, `${f.kind} at (${f.x.toFixed(1)}, ${f.z.toFixed(1)}) clears the field`).toBeGreaterThan(1);

    const views = [
      ["default", 20, 55, 1],
      ["rot90", 110, 55, 1],
      ["rot180", 200, 55, 1],
      ["rot270", 290, 55, 1],
      ["low", 20, 20, 1],
      ["low-rot180", 200, 20, 1],
      ["top", 20, 89.5, 1],
      ["zoomed", 20, 55, 2.2],
      ["zoomed-out", 20, 40, 0.5],
    ];
    for (const [name, yaw, elev, zoom] of views) {
      await setView(page, yaw, elev, zoom);
      const seen = await propsInView(page);
      test.info().annotations.push({ type: `props ${name}`, description: seen.join(",") });
      expect(seen.length, `props in view at ${name}`).toBeGreaterThanOrEqual(name === "zoomed" ? 0 : 2);
      // the bulbs never stand in front of the field: none drawn over the field's screen area at full strength
      const picks = await page.evaluate(() => {
        const r = window.swarm.renderer.r3;
        return window.swarm.state.snap.drones.map((d) => {
          const p = r.droneScreenPos(d.id);
          return { id: d.id, picked: r.droneAt(p.px, p.py) };
        });
      });
      for (const d of picks) expect(d.picked, `${name}: drone ${d.id} picks`).toBe(d.id);
    }

    // a click on the wheel neither selects nor picks a cell
    await setView(page, 20, 30, 1);
    const wheel = await page.evaluate(() => {
      const r = window.swarm.renderer.r3;
      const b = r.scenery.propBoxes.find((q) => q.kind === "wheel");
      const V = r.camera.position.constructor;
      const p = new V((b.min[0] + b.max[0]) / 2, b.max[1] - (b.max[0] - b.min[0]) / 2, (b.min[2] + b.max[2]) / 2).project(r.camera);
      const c = document.querySelector("#view").getBoundingClientRect();
      const px = ((p.x + 1) / 2) * c.width;
      const py = ((1 - p.y) / 2) * c.height;
      return { px, py, cell: r.cellAt(px, py), drone: r.droneAt(px, py), inView: px > 0 && py > 0 && px < c.width && py < c.height };
    });
    test.info().annotations.push({ type: "wheel", description: JSON.stringify(wheel) });
    expect(wheel.inView, "the wheel is on screen").toBe(true);
    expect(wheel.cell).toBeNull();
    expect(wheel.drone).toBeNull();
    const box = await page.locator("#view").boundingBox();
    await page.mouse.click(box.x + wheel.px, box.y + wheel.py);
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => window.swarm.state.selected)).toBeNull();
    await shot("scenery-wheel-click");
  });

  test("screenshots: First light from several angles, idle and mid-run", async ({ page, openApp, shot }) => {
    test.setTimeout(120_000);
    await open3d(page, openApp, "first-light");
    await shot("scenery-first-light-default");
    const solution = await readFile("/harness/solutions/first_light.js", "utf8");
    await page.evaluate((c) => window.swarm.editor.setCode(c), solution);
    await page.locator("#run").click();
    await page.waitForFunction(() => window.swarm.state.snap?.tick >= 7);
    await page.locator("#pause").click();
    await page.waitForFunction(() => window.swarm.state.runState === "paused");
    await page.waitForTimeout(500);
    await shot("scenery-first-light-midrun");
    const sel = await page.evaluate(() => window.swarm.state.snap.drones[3].id);
    const pos = await page.evaluate((id) => window.swarm.renderer.r3.droneScreenPos(id), sel);
    const box = await page.locator("#view").boundingBox();
    await page.mouse.click(box.x + pos.px, box.y + pos.py);
    await expect.poll(() => page.evaluate(() => window.swarm.state.selected)).toBe(sel);
    await page.waitForTimeout(300);
    await shot("scenery-first-light-midrun-selected");
    for (const [name, yaw, elev, zoom] of [
      ["rot90", 110, 55, 1],
      ["rot180", 200, 55, 1],
      ["low", 20, 20, 1],
      ["low-rot180", 200, 20, 1],
      ["top", 20, 89.5, 1],
      ["zoomed", 20, 55, 2.2],
      ["zoomed-out", 20, 40, 0.5],
    ]) {
      await setView(page, yaw, elev, zoom);
      await page.waitForTimeout(150);
      await shot(`scenery-first-light-${name}`);
    }
  });

  test("screenshots: On the beat mid-run, and the solved fireworks", async ({ page, openApp, shot }) => {
    test.setTimeout(120_000);
    await open3d(page, openApp, "on-the-beat");
    const solution = await readFile("/harness/solutions/on_the_beat.js", "utf8");
    await page.evaluate((c) => window.swarm.editor.setCode(c), solution);
    await page.locator("#run").click();
    await page.waitForFunction(() => window.swarm.state.snap?.tick >= 12, null, { timeout: 30_000 });
    await page.locator("#pause").click();
    await page.waitForFunction(() => window.swarm.state.runState === "paused");
    await page.waitForTimeout(500);
    await shot("scenery-on-the-beat-midrun");
    await setView(page, 140, 32, 1);
    await page.waitForTimeout(150);
    await shot("scenery-on-the-beat-midrun-orbited");

    await page.evaluate(() => window.swarm.navigate({ mode: "campaign", levelId: "first-light", test: null }));
    await page.waitForFunction(() => window.swarm.state.level?.id === "first-light" || window.swarm.state.snap?.width !== undefined);
    await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
    await page.waitForTimeout(400);
    const fl = await readFile("/harness/solutions/first_light.js", "utf8");
    await page.evaluate((c) => window.swarm.editor.setCode(c), fl);
    await page.locator("#run").click();
    await page.waitForFunction(() => window.swarm.state.snap?.outcome?.kind === "goal", null, { timeout: 30_000 });
    await page.waitForTimeout(1300);
    await shot("scenery-solved-fireworks");
  });

  test("screenshots: Musical chairs, the clock face: the heap, mid-run, and the finished face", async ({ page, openApp, shot }) => {
    test.setTimeout(120_000);
    await open3d(page, openApp, "musical-chairs");
    await shot("scenery-musical-chairs-start");
    const solution = await readFile("/harness/solutions/musical_chairs.js", "utf8");
    await page.evaluate((c) => window.swarm.editor.setCode(c), solution);
    await page.evaluate(() => {
      const s = document.querySelector("#speed");
      s.value = "60"; // about 63 ticks/s
      s.dispatchEvent(new Event("input"));
    });
    await page.locator("#run").click();
    await page.waitForFunction(() => window.swarm.state.snap?.outcome?.kind === "goal", null, { timeout: 30_000 });
    expect(await page.evaluate(() => window.swarm.state.snap.goal.filled)).toBe(12);
    const end = await page.evaluate(() => window.swarm.state.snap.tick);
    await page.waitForTimeout(1300);
    await shot("scenery-musical-chairs-solved");
    // the greedy fill is quick (goal at tick 51): rewind to see it mid-run
    await page.evaluate(() => window.swarm.rewind(25));
    await page.waitForFunction(() => window.swarm.state.snap?.tick === 25, null, { timeout: 30_000 });
    const mid = await page.evaluate(() => ({ outcome: window.swarm.state.snap.outcome, filled: window.swarm.state.snap.goal.filled }));
    expect(mid.outcome).toBeNull();
    expect(mid.filled).toBeGreaterThan(0);
    expect(mid.filled).toBeLessThan(12);
    await page.waitForTimeout(500);
    await shot("scenery-musical-chairs-midrun");
    await page.evaluate((t) => window.swarm.rewind(t), end);
    await page.waitForFunction((t) => window.swarm.state.snap?.tick === t, end, { timeout: 30_000 });
    await setView(page, 20, 89.5, 1);
    await page.waitForTimeout(150);
    await shot("scenery-musical-chairs-solved-top");
  });
});
