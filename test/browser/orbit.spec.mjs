// The 3D camera: drag to orbit around the field's centre, right-drag to pan,
// wheel to zoom; drones stay pickable where the renderer draws them; a drag is
// not a click; Home and the reset button (and a level change) restore the view.
import { expect, test } from "./fixtures.mjs";

async function open3d(page, openApp, route) {
  await openApp(route);
  await page.waitForFunction(() => window.swarm.renderer.r3 && window.swarm.renderer.mode === "3d");
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
  await page.waitForTimeout(400);
}

/** Drag on the field canvas from (x, y) by (dx, dy), CSS px relative to the view. */
async function drag(page, x, y, dx, dy, button = "left") {
  const box = await page.locator("#view").boundingBox();
  await page.mouse.move(box.x + x, box.y + y);
  await page.mouse.down({ button });
  for (let i = 1; i <= 8; i++) await page.mouse.move(box.x + x + (dx * i) / 8, box.y + y + (dy * i) / 8);
  await page.mouse.up({ button });
}

const viewShot = async (page) => page.locator("#view").screenshot();

/** Each drone's drawn position (renderer's projection) and what the renderer picks there. */
const dronesOnScreen = (page) =>
  page.evaluate(() => {
    const r = window.swarm.renderer.r3;
    return window.swarm.state.snap.drones.map((d) => {
      const p = r.droneScreenPos(d.id);
      return { id: d.id, ...p, picked: r.droneAt(p.px, p.py) };
    });
  });

test.describe("3D camera", () => {
  test("drag rotates, right-drag pans, wheel zooms; drones stay clickable; Home and the button reset", async ({ page, openApp, shot }) => {
    await open3d(page, openApp, "first-light");
    const box = await page.locator("#view").boundingBox();
    await expect(page.locator("#viewReset")).toBeHidden();
    const home = await dronesOnScreen(page);
    const homeK = await page.evaluate(() => window.swarm.renderer.r3.cellPx);
    const before = await viewShot(page);

    // Rotate: a drag from the middle of the field. It must not select anything.
    await drag(page, box.width / 2, box.height / 2, 200, -20);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.swarm.renderer.r3.viewChanged)).toBe(true);
    expect(await page.evaluate(() => window.swarm.state.selected), "a drag is not a click").toBeNull();
    await expect(page.locator("#viewReset")).toBeVisible();
    const rotated = await viewShot(page);
    expect(rotated.equals(before), "the field render changed").toBe(false);
    await shot("3d-orbit-rotated");

    const turned = await dronesOnScreen(page);
    const moved = turned.filter((d, i) => Math.hypot(d.px - home[i].px, d.py - home[i].py) > 10);
    expect(moved.length, "drones moved on screen").toBe(turned.length);
    for (const d of turned) expect(d.picked, `drone ${d.id} picks under its drawn top`).toBe(d.id);
    // Clicking where the renderer draws a drone selects it.
    const pick = turned[Math.floor(turned.length / 2)];
    await page.mouse.click(box.x + pick.px, box.y + pick.py);
    await expect.poll(() => page.evaluate(() => window.swarm.state.selected)).toBe(pick.id);

    // Zoom in at the field's middle, then pan with the right button.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -600);
    await page.waitForTimeout(300);
    const zoomK = await page.evaluate(() => window.swarm.renderer.r3.cellPx);
    expect(zoomK, "wheel zooms in").toBeGreaterThan(homeK * 1.2);
    await drag(page, box.width / 2, box.height / 2, -120, -40, "right");
    await page.waitForTimeout(300);
    const panned = await dronesOnScreen(page);
    for (const d of panned) if (d.px > 0 && d.py > 0 && d.px < box.width && d.py < box.height) expect(d.picked).toBe(d.id);
    const onScreen = panned.find((d) => d.px > 40 && d.py > 80 && d.px < box.width - 40 && d.py < box.height - 80);
    expect(onScreen, "a drone still in view after pan").toBeTruthy();
    await page.mouse.click(box.x + onScreen.px, box.y + onScreen.py);
    await expect.poll(() => page.evaluate(() => window.swarm.state.selected)).toBe(onScreen.id);
    await shot("3d-orbit-zoomed-panned");

    // Home resets to the default framing (and the editor keeps Home for itself).
    await page.locator("#editor .cm-content").click();
    await page.keyboard.press("Home");
    expect(await page.evaluate(() => window.swarm.renderer.r3.viewChanged)).toBe(true);
    await page.locator("#brand").click();
    await page.keyboard.press("Home");
    await expect.poll(() => page.evaluate(() => window.swarm.renderer.r3.viewChanged)).toBe(false);
    await expect(page.locator("#viewReset")).toBeHidden();
    await page.waitForTimeout(200);
    const back = await dronesOnScreen(page);
    for (let i = 0; i < back.length; i++) {
      expect(back[i].px).toBeCloseTo(home[i].px, 3);
      expect(back[i].py).toBeCloseTo(home[i].py, 3);
    }
    expect(await page.evaluate(() => window.swarm.renderer.r3.cellPx)).toBeCloseTo(homeK, 6);

    // The button resets too.
    await drag(page, box.width / 2, box.height / 2, -150, 30);
    await expect(page.locator("#viewReset")).toBeVisible();
    await page.locator("#viewReset").click();
    await expect.poll(() => page.evaluate(() => window.swarm.renderer.r3.viewChanged)).toBe(false);
    await expect(page.locator("#viewReset")).toBeHidden();
  });

  test("the elevation stays between 20 degrees and top-down; a level change resets the view; 2D ignores drags", async ({ page, openApp, shot }) => {
    await open3d(page, openApp, "first-light");
    const box = await page.locator("#view").boundingBox();
    const elevation = () =>
      page.evaluate(() => {
        const r = window.swarm.renderer.r3;
        r.draw(performance.now());
        const p = r.camera.position.clone().sub(r.controls.target).normalize();
        return (Math.asin(p.y) * 180) / Math.PI;
      });
    await drag(page, box.width / 2, box.height * 0.75, 0, -box.height * 0.5); // drag up: tilt down towards the horizon
    expect(await elevation()).toBeGreaterThan(19.5);
    expect(await elevation()).toBeLessThan(21);
    await page.waitForTimeout(200);
    await shot("3d-orbit-low");
    await drag(page, box.width / 2, box.height * 0.2, 0, box.height * 0.55); // drag down: towards top-down
    expect(await elevation()).toBeGreaterThan(85);
    expect(await elevation()).toBeLessThanOrEqual(90);
    await page.waitForTimeout(200);
    await shot("3d-orbit-top");
    const drones = await dronesOnScreen(page);
    for (const d of drones) expect(d.picked).toBe(d.id);

    // In 2D the camera does not move.
    await page.locator("#viewToggle").click();
    await expect.poll(() => page.evaluate(() => window.swarm.renderer.mode)).toBe("2d");
    const pos = () => page.evaluate(() => window.swarm.renderer.r3.camera.position.toArray());
    const p0 = await pos();
    await drag(page, box.width / 2, box.height / 2, 200, 50);
    expect(await pos()).toEqual(p0);
    await page.locator("#viewToggle").click();
    await expect.poll(() => page.evaluate(() => window.swarm.renderer.mode)).toBe("3d");

    expect(await page.evaluate(() => window.swarm.renderer.r3.viewChanged)).toBe(true);
    await page.evaluate(() => window.swarm.navigate({ mode: "campaign", levelId: "crossing-paths", test: null }));
    await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
    await expect.poll(() => page.evaluate(() => window.swarm.renderer.r3.viewChanged)).toBe(false);
  });
});
