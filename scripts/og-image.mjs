// Generates the link-preview images (run by scripts/og-image.sh, inside the
// Playwright container): public/og.png (1200x630, OpenGraph / Twitter card) is
// a real 3D screenshot of a solved level with the title composited over it in
// the game's display font; public/apple-touch-icon.png (180x180) renders
// public/favicon.svg on the theme background.
//
// Container paths: /app (dist/, served on 127.0.0.1:4173 by the smoke tests'
// serve.mjs), /harness/solutions (reference solutions), /out (written files).
// OG_SCENES=all writes every candidate scene to /out/candidates/ instead.
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { crc32, deflateSync, inflateSync } from "node:zlib";
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";

const OUT = process.env.OG_OUT ?? "/out";
const BASE = "http://127.0.0.1:4173";
const W = 1200;
const H = 630;

/** Candidate scenes: a level, its solution, the camera (see the view below). */
const SCENES = {
  "first-light": { level: "first-light", solution: "first_light.js", view: [20, 48, 1.7, 0.2, -0.12] },
  // the clock face (1-12 Musical chairs; it was 1-12 Encore until the split of 2026-12-19)
  "musical-chairs": { level: "musical-chairs", solution: "musical_chairs.js", view: [20, 52, 2.05, 0.21, -0.17] },
};
const CHOSEN = "musical-chairs";

const server = spawn("node", ["/harness/tests/serve.mjs"], { env: { ...process.env, APP_DIR: "/app" }, stdio: "inherit" });
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
try {
  await waitForServer();
  const names = process.env.OG_SCENES === "all" ? Object.keys(SCENES) : [CHOSEN];
  for (const name of names) {
    const path = process.env.OG_SCENES === "all" ? `${OUT}/candidates/${name}.png` : `${OUT}/og.png`;
    mkdirSync(path.replace(/\/[^/]+$/, ""), { recursive: true });
    await ogImage(SCENES[name], path);
    console.log(`wrote ${path}`);
  }
  if (process.env.OG_SCENES !== "all") {
    await touchIcon(`${OUT}/apple-touch-icon.png`);
    console.log(`wrote ${OUT}/apple-touch-icon.png`);
  }
} finally {
  await browser.close();
  server.kill();
}

async function waitForServer() {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(BASE)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("dist server did not start");
}

async function ogImage(scene, path) {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => console.error(`pageerror: ${e.message}`));
  await page.goto(`${BASE}/#/${scene.level}`);
  await page.waitForFunction(() => window.swarm?.renderer?.r3 && window.swarm.renderer.mode === "3d");
  await page.waitForFunction(() => window.swarm.state.snap?.tick === 0);
  // Only the 3D view, filling the page: no top bar, code column or toolbar.
  await page.addStyleTag({
    content: `
      #topbar, #side, #splitter, #controls, #toasts, #viewToggle, #viewReset, #cellReadout { display: none !important; }
      body { grid-template-rows: 0 minmax(0, 1fr) !important; }
      main { grid-template-columns: 1fr !important; padding: 0 !important; height: 100vh; }
      #viewport { border-radius: 0 !important; box-shadow: none !important; }`,
  });
  await page.evaluate(() => window.dispatchEvent(new Event("resize")));
  await page.waitForTimeout(300);
  const solution = await readFile(`/harness/solutions/${scene.solution}`, "utf8");
  await page.evaluate((c) => {
    window.swarm.editor.setCode(c);
    const s = document.querySelector("#speed");
    s.value = "100";
    s.dispatchEvent(new Event("input"));
  }, solution);
  await page.evaluate(() => document.querySelector("#run").click());
  await page.waitForFunction(() => window.swarm.state.snap?.outcome?.kind === "goal", null, { timeout: 120_000 });
  // One tick before the verdict: the picture is complete, without the
  // "SOLVED!" floor sign over it.
  const goalTick = await page.evaluate(() => window.swarm.state.snap.tick);
  await page.evaluate((t) => window.swarm.rewind(t), goalTick - 1);
  await page.waitForFunction((t) => window.swarm.state.snap?.tick === t && !window.swarm.state.snap.outcome, goalTick - 1);
  await page.waitForTimeout(1500);
  // The camera: yaw / elevation (degrees) about the field, zoom, and a pan as a
  // fraction of the view (+x moves the field right, +y up).
  await page.evaluate(([yaw, elev, zoom, panX, panY]) => {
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
    cam.updateMatrixWorld();
    const m = cam.matrixWorld.elements;
    const dx = (-panX * (cam.right - cam.left)) / zoom;
    const dy = (-panY * (cam.top - cam.bottom)) / zoom;
    for (const v of [cam.position, c.target]) {
      v.x += m[0] * dx + m[4] * dy;
      v.y += m[1] * dx + m[5] * dy;
      v.z += m[2] * dx + m[6] * dy;
    }
    c.update();
    r.viewMoved();
    r.draw(performance.now());
  }, scene.view);
  // The title, in the game's display font (already loaded by the page).
  await page.evaluate(() => {
    const t = document.createElement("div");
    t.innerHTML = '<div class="og-title">SwarmGoals</div><div class="og-tag">A drone programming game</div>';
    t.style.cssText = "position:fixed;left:64px;top:56px;z-index:10;pointer-events:none";
    document.body.append(t);
    const st = document.createElement("style");
    st.textContent = `
      .og-title { font: 700 104px/1 var(--font-display); letter-spacing: 1px; color: #fff5fd;
        text-shadow: 0 0 8px var(--accent), 0 0 24px var(--accent), 0 0 48px color-mix(in srgb, var(--accent) 60%, transparent), 0 4px 0 #3a1458; }
      .og-tag { margin-top: 22px; font: 600 30px/1.3 var(--font-ui); color: var(--text);
        text-shadow: 0 2px 12px #1d1045, 0 0 2px #1d1045; }`;
    document.head.append(st);
  });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await writeFile(path, recompress(await page.screenshot({ animations: "disabled" })));
  await page.close();
}

/**
 * Re-encodes an 8-bit RGB(A) PNG losslessly and smaller than the browser does:
 * RGB when fully opaque, a per-row filter picked by the usual minimum-sum
 * heuristic, deflate level 9.
 */
function recompress(png) {
  const chunks = [];
  for (let o = 8; o < png.length; ) {
    const len = png.readUInt32BE(o);
    chunks.push({ type: png.toString("latin1", o + 4, o + 8), data: png.subarray(o + 8, o + 8 + len) });
    o += 12 + len;
  }
  const ihdr = chunks.find((c) => c.type === "IHDR").data;
  const [w, h, depth, colour, interlace] = [ihdr.readUInt32BE(0), ihdr.readUInt32BE(4), ihdr[8], ihdr[9], ihdr[12]];
  if (depth !== 8 || (colour !== 2 && colour !== 6) || interlace) return png;
  const bpp = colour === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(chunks.filter((c) => c.type === "IDAT").map((c) => c.data)));
  const stride = w * bpp;
  const px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? px[y * stride + i - bpp] : 0;
      const b = y ? px[(y - 1) * stride + i] : 0;
      const c = y && i >= bpp ? px[(y - 1) * stride + i - bpp] : 0;
      px[y * stride + i] = (src[i] + [0, a, b, (a + b) >> 1, paeth(a, b, c)][f]) & 255;
    }
  }
  let opaque = bpp === 4;
  for (let i = 3; opaque && i < px.length; i += 4) opaque = px[i] === 255;
  const outBpp = opaque ? 3 : bpp;
  const rgb = opaque ? Buffer.alloc(w * h * 3) : px;
  if (opaque) for (let i = 0, j = 0; i < px.length; i += 4, j += 3) px.copy(rgb, j, i, i + 3);
  const os = w * outBpp;
  const out = Buffer.alloc(h * (os + 1));
  const row = Buffer.alloc(os);
  for (let y = 0; y < h; y++) {
    let best = null;
    let bestSum = Infinity;
    for (let f = 0; f < 5; f++) {
      let sum = 0;
      for (let i = 0; i < os; i++) {
        const x = rgb[y * os + i];
        const a = i >= outBpp ? rgb[y * os + i - outBpp] : 0;
        const b = y ? rgb[(y - 1) * os + i] : 0;
        const c = y && i >= outBpp ? rgb[(y - 1) * os + i - outBpp] : 0;
        const v = (x - [0, a, b, (a + b) >> 1, paeth(a, b, c)][f]) & 255;
        row[i] = v;
        sum += v < 128 ? v : 256 - v;
      }
      if (sum < bestSum) [bestSum, best] = [sum, [f, Buffer.from(row)]];
    }
    out[y * (os + 1)] = best[0];
    best[1].copy(out, y * (os + 1) + 1);
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = 8;
  head[9] = opaque ? 2 : colour;
  return Buffer.concat([png.subarray(0, 8), chunk("IHDR", head), chunk("IDAT", deflateSync(out, { level: 9, memLevel: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

async function touchIcon(path) {
  const svg = await readFile("/app/favicon.svg", "utf8");
  const page = await browser.newPage({ viewport: { width: 180, height: 180 }, deviceScaleFactor: 1 });
  await page.setContent(`<body style="margin:0;background:#241457">${svg.replace("<svg", '<svg width="180" height="180"')}</body>`);
  await writeFile(path, recompress(await page.screenshot()));
  await page.close();
}
