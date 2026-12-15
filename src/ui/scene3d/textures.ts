// Canvas-generated textures: the digit atlas for drone ids and the neon
// "SOLVED!" floor sign. Built once per renderer.

import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter } from "three";
import { animalAtlas } from "../animals";

const FONT_STACK = `"Fredoka", "Outfit", "Nunito", system-ui, -apple-system, "Segoe UI", sans-serif`;

/** Resolves when the display font has loaded (or right away if there is none to load). */
export async function displayFontReady(): Promise<void> {
  try {
    await Promise.all([document.fonts.load(`800 100px ${FONT_STACK}`, "0123456789"), document.fonts.load(`900 100px ${FONT_STACK}`, "SOLVED!")]);
  } catch {
    /* no font loading API: keep the fallback glyphs */
  }
}

/** Ten glyphs 0-9 side by side, white on transparent (only alpha is used). */
export function digitAtlas(): CanvasTexture {
  const cw = 96;
  const ch = 128;
  const c = document.createElement("canvas");
  c.width = cw * 10;
  c.height = ch;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = `800 ${Math.round(ch * 0.98)}px ${FONT_STACK}`;
  for (let i = 0; i < 10; i++) g.fillText(String(i), cw * i + cw / 2, ch * 0.54, cw * 0.96);
  const t = new CanvasTexture(c);
  t.generateMipmaps = true;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.anisotropy = 4;
  t.flipY = true;
  return t;
}

/** "SOLVED!" as a two-channel mask: red = crisp glyphs, green = blurred glow. Aspect 4:1. */
export function solvedTexture(text = "SOLVED!"): CanvasTexture {
  const w = 1024;
  const h = 256;
  const draw = (blur: number) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d")!;
    g.fillStyle = "#fff";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = `900 ${Math.round(h * 0.62)}px ${FONT_STACK}`;
    if (blur) g.filter = `blur(${blur}px)`;
    g.fillText(text, w / 2, h * 0.54, w * 0.9);
    return g.getImageData(0, 0, w, h).data;
  };
  const core = draw(0);
  const glow = draw(18);
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const og = out.getContext("2d")!;
  const img = og.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    img.data[i * 4] = core[i * 4 + 3]!;
    img.data[i * 4 + 1] = Math.min(255, glow[i * 4 + 3]! * 1.6);
    img.data[i * 4 + 2] = 0;
    img.data[i * 4 + 3] = 255;
  }
  og.putImageData(img, 0, 0);
  const t = new CanvasTexture(out);
  t.minFilter = LinearMipmapLinearFilter;
  t.anisotropy = 4;
  return t;
}

/** The animal stickers (src/ui/animals.ts) as a texture. */
export function animalTexture(): CanvasTexture {
  const t = new CanvasTexture(animalAtlas()!);
  t.generateMipmaps = true;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.anisotropy = 4;
  t.premultiplyAlpha = false;
  return t;
}
