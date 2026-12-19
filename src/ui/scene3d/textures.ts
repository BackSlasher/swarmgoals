// Canvas-generated textures: the digit atlas for drone ids, the axis glyphs and the neon
// "SOLVED!" floor sign. Built once per renderer.

import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter } from "three";
import { animalAtlas } from "../animals";
import type { Decal } from "../../levels/schema";
import { paintDecals } from "../decals";
import { AXIS_GLYPHS } from "./axes3d";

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
  return glyphAtlas("0123456789", () => `800 ${Math.round(128 * 0.98)}px ${FONT_STACK}`, 0.96);
}

/** The axis glyphs (AXIS_GLYPHS: an italic x and y, then the characters of "(0, 0)") side by side, white on transparent, lighter than the drone ids. */
export function axisAtlas(): CanvasTexture {
  return glyphAtlas(AXIS_GLYPHS, (ch) => `${/[xy]/.test(ch) ? "italic 700" : "600"} ${Math.round(128 * 0.78)}px ${FONT_STACK}`, 0.9);
}

/** `chars` in 96 x 128 px cells side by side, white on transparent, mipmapped. */
function glyphAtlas(chars: string, font: (ch: string) => string, maxWidth: number): CanvasTexture {
  const cw = 96;
  const ch = 128;
  const c = document.createElement("canvas");
  c.width = cw * chars.length;
  c.height = ch;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.textAlign = "center";
  g.textBaseline = "middle";
  for (let i = 0; i < chars.length; i++) {
    g.font = font(chars[i]!);
    g.fillText(chars[i]!, cw * i + cw / 2, ch * 0.54, cw * maxWidth);
  }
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

/**
 * The level's floor scenery (src/ui/decals.ts) for a width x height field, as a
 * two-channel mask like solvedTexture's (red = crisp paint, green = blurred
 * glow), laid over the whole field. Null when there is nothing to paint.
 */
export function decalTexture(decals: readonly Decal[], width: number, height: number): CanvasTexture | null {
  if (decals.length === 0) return null;
  const S = Math.max(16, Math.min(96, Math.floor(2048 / Math.max(width, height)))); // px per cell
  const w = width * S;
  const h = height * S;
  const draw = (blur: number) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d")!;
    if (blur) g.filter = `blur(${blur}px)`;
    paintDecals(g, decals, { at: (x, y) => [(x + 0.5) * S, (height - 0.5 - y) * S], cell: S, width, height, font: FONT_STACK }, { color: "#fff", alpha: 1, glow: 0 });
    return g.getImageData(0, 0, w, h).data;
  };
  const core = draw(0);
  const glow = draw(Math.round(S * 0.12));
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const og = out.getContext("2d")!;
  const img = og.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    img.data[i * 4] = core[i * 4 + 3]!;
    img.data[i * 4 + 1] = Math.min(255, glow[i * 4 + 3]! * 1.4);
    img.data[i * 4 + 3] = 255;
  }
  og.putImageData(img, 0, 0);
  const t = new CanvasTexture(out);
  t.generateMipmaps = true;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.anisotropy = 4;
  return t;
}
