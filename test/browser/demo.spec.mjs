// Demo mode (src/demo/): a phone gets the attract loop instead of the editor,
// scenes change on their own, and "Open the full game anyway" opens the game
// (and is remembered). A desktop gets the game, unless ?demo=1.
// Screenshots: demo-<W>x<H>-<scene>.png.
import { expect, test } from "./fixtures.mjs";

const PHONE = { width: 390, height: 844 };
const PHONE_LANDSCAPE = { width: 844, height: 390 };

async function openDemo(page, query = "") {
  await page.goto(`/${query}`);
  await page.waitForFunction(() => ["3d", "2d"].includes(window.swarmDemo?.view) && window.swarmDemo.frames > 0);
}

const sceneId = (page) => page.evaluate(() => window.swarmDemo.scene.id);

test.describe("demo mode on a phone", () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true });

  test("shows the demo without the editor, changes scene, and the escape link opens the full game", async ({ page }) => {
    await openDemo(page, "?demoCycle=3000");
    await expect(page.locator("#demo")).toBeVisible();
    await expect(page.locator(".demo-title")).toHaveText("SwarmGoals");
    await expect(page.locator(".demo-pitch")).toHaveText("A drone programming game. Best on a bigger screen.");
    expect(await page.evaluate(() => window.swarmDemo.view)).toBe("3d");
    // none of the game: no editor, no top bar, no game code loaded
    await expect(page.locator("#editorPane")).toBeHidden();
    await expect(page.locator("#topbar")).toBeHidden();
    await expect(page.locator(".cm-editor")).toHaveCount(0);
    expect(await page.evaluate(() => "swarm" in window)).toBe(false);

    // the drones run, and the scene changes by itself (the cycle shortened to 3 s)
    await page.waitForFunction(() => window.swarmDemo.scene.tick > 3);
    const first = await sceneId(page);
    const firstTitle = await page.locator(".demo-scene-title").textContent();
    await expect.poll(() => sceneId(page), { timeout: 15_000 }).not.toBe(first);
    await expect(page.locator(".demo-scene-title")).not.toHaveText(firstTitle);
    await expect(page.locator("#demo")).toHaveAttribute("data-scene", await sceneId(page));

    // the way out
    const escape = page.getByRole("link", { name: "Open the full game anyway" });
    await expect(escape).toBeVisible();
    await escape.click();
    await page.waitForFunction(() => !!window.swarm?.editor);
    await expect(page.locator("#demo")).toHaveCount(0);
    await expect(page.locator("#editorPane")).toBeVisible();
    expect(new URL(page.url()).searchParams.has("demo")).toBe(false);
    expect(await page.evaluate(() => "swarmDemo" in window)).toBe(false);

    // remembered: a reload opens the game straight away
    await page.reload();
    await page.waitForFunction(() => !!window.swarm?.editor);
    await expect(page.locator("#demo")).toHaveCount(0);
  });

  test("the camera is the player's: a drag or the wheel stops the sway; the page itself doesn't zoom over the field", async ({ page }) => {
    await openDemo(page);
    const canvas = page.locator(".demo-canvas");
    expect(await canvas.evaluate((c) => getComputedStyle(c).touchAction)).toBe("none");
    expect(await page.locator(".demo-escape").evaluate((e) => getComputedStyle(e).pointerEvents)).toBe("auto");
    expect(await page.evaluate(() => window.swarmDemo.interacting)).toBe(false);
    const box = await canvas.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2, { steps: 5 });
    expect(await page.evaluate(() => window.swarmDemo.interacting)).toBe(true);
    await page.mouse.up();
    await page.mouse.wheel(0, -200);
    expect(await page.evaluate(() => window.swarmDemo.interacting)).toBe(true);
    // a new scene hands the camera back to the sway at once
    await page.evaluate(() => window.swarmDemo.next());
    await expect.poll(() => page.evaluate(() => window.swarmDemo.interacting)).toBe(false);
  });

  test("the arrow buttons switch scene, both ways, by tap", async ({ page }) => {
    await openDemo(page, "?demoCycle=600000");
    const first = await sceneId(page);
    await page.locator(".demo-next").tap();
    await expect.poll(() => sceneId(page)).not.toBe(first);
    await page.locator(".demo-prev").tap();
    await expect.poll(() => sceneId(page)).toBe(first);
    await page.locator(".demo-prev").tap(); // wraps to the last scene
    await expect.poll(() => sceneId(page)).not.toBe(first);
  });

  test("pauses while the tab is hidden", async ({ page }) => {
    await openDemo(page);
    await page.waitForFunction(() => window.swarmDemo.scene.tick > 1);
    const hide = (hidden) =>
      page.evaluate((h) => {
        Object.defineProperty(document, "hidden", { configurable: true, get: () => h });
        document.dispatchEvent(new Event("visibilitychange"));
      }, hidden);
    await hide(true);
    expect(await page.evaluate(() => window.swarmDemo.paused)).toBe(true);
    const tick = await page.evaluate(() => window.swarmDemo.scene.tick);
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => window.swarmDemo.scene.tick)).toBe(tick);
    await hide(false);
    expect(await page.evaluate(() => window.swarmDemo.paused)).toBe(false);
    await page.waitForFunction((t) => window.swarmDemo.scene.tick > t, tick);
  });

  test("with reduced motion: still the drones, no fade", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openDemo(page);
    await page.waitForFunction(() => window.swarmDemo.scene.tick > 2);
    const first = await sceneId(page);
    await page.evaluate(() => window.swarmDemo.next());
    expect(await sceneId(page)).not.toBe(first);
    await expect(page.locator(".demo-veil")).not.toHaveClass(/\bon\b/);
  });
});

for (const size of [PHONE, PHONE_LANDSCAPE]) {
  test.describe(`demo screenshots ${size.width}x${size.height}`, () => {
    test.use({ viewport: size, isMobile: true, hasTouch: true });

    test("every scene: the light show's logo, the carousel, firefly, walls, gather", async ({ page, shot }) => {
      test.setTimeout(90_000);
      await openDemo(page, "?demoCycle=600000");
      expect(await sceneId(page)).toBe("lightshow");
      // the logo has swept in by tick ~170
      await page.waitForFunction(() => window.swarmDemo.scene.tick >= 185, null, { timeout: 45_000 });
      await shot(`demo-${size.width}x${size.height}-lightshow`);
      // skip to a scene and let it play a little (past the fade)
      const play = async (id, ticks) => {
        while ((await sceneId(page)) !== id) {
          const before = await sceneId(page);
          await page.evaluate(() => window.swarmDemo.next());
          await expect.poll(() => sceneId(page)).not.toBe(before);
        }
        await page.waitForFunction((t) => window.swarmDemo.scene.tick >= t, ticks, { timeout: 20_000 });
        await expect(page.locator(".demo-veil")).not.toHaveClass(/\bon\b/);
        await page.waitForTimeout(500); // the veil's fade
      };
      await play("carousel", 12);
      await shot(`demo-${size.width}x${size.height}-carousel`);
      for (const id of ["firefly", "walls", "gather"]) {
        await play(id, 30);
        await shot(`demo-${size.width}x${size.height}-${id}`);
      }
    });
  });
}

test.describe("demo mode in 2D", () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true });

  test("without the 3D view (no WebGL), the 2D schematic", async ({ page, shot }) => {
    await openDemo(page, "?demoView=2d");
    expect(await page.evaluate(() => window.swarmDemo.view)).toBe("2d");
    await page.waitForFunction(() => window.swarmDemo.scene.tick >= 30, null, { timeout: 20_000 });
    await shot("demo-390x844-2d-lightshow");
  });
});

test.describe("desktop", () => {
  test("the normal app, no demo", async ({ page, openApp }) => {
    await openApp();
    await expect(page.locator("#editorPane")).toBeVisible();
    await expect(page.locator("#demo")).toHaveCount(0);
    expect(await page.evaluate(() => "swarmDemo" in window)).toBe(false);
  });

  test("?demo=1 forces demo mode; the escape link drops it from the URL", async ({ page }) => {
    await openDemo(page, "?demo=1");
    await expect(page.locator("#demo")).toBeVisible();
    await expect(page.locator("#editorPane")).toBeHidden();
    await page.getByRole("link", { name: "Open the full game anyway" }).click();
    await page.waitForFunction(() => !!window.swarm?.editor);
    expect(new URL(page.url()).searchParams.has("demo")).toBe(false);
  });
});
