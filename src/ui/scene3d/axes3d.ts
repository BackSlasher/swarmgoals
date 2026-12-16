// Coordinate axes in the 3D view (pure, unit-tested): cell numbers lying flat
// on the floor just outside the near (x) and left (y) edges, an x / y arrow
// pair from the origin corner outside them. Glyphs turn with the camera so
// they always read upright on screen (and are stretched along the floor by
// 1 / sin(elevation), so they keep their shape at the default angle); their
// size is in screen px, so they stay legible on big maps and when zoomed out.

import { axisTicks, labelDigits, tickStep } from "../axes";
import { type CameraBasis, cellToWorld } from "./geometry";

/** Glyphs of the axis atlas, in order (src/ui/scene3d/textures.ts axisAtlas). */
export const AXIS_GLYPHS = "0123456789xy";
/** Atlas cell width / height. */
export const GLYPH_ASPECT = 0.75;
/** Advance between digits of one label, in glyph heights. */
const ADVANCE = 0.46;
/** Visible ink of a glyph, in glyph heights (the atlas cell has padding). */
const INK = 0.72;
/** Lowest sin(elevation) the stretch compensates for (below it glyphs flatten). */
const MIN_STRETCH_SIN = 0.45;

export interface AxisGlyph {
  /** Index into AXIS_GLYPHS. */
  glyph: number;
  X: number;
  Z: number;
  /** Opacity. */
  alpha: number;
}

export interface AxisLayout3D {
  step: number;
  x: number[];
  y: number[];
  /** Glyph quad height, world units. */
  size: number;
  /** Floor axes of an upright glyph: unit screen-right on the floor, and screen-up on the floor (stretched). */
  right: [number, number];
  up: [number, number];
  glyphs: AxisGlyph[];
  /** Label centres on the floor. */
  labels: { axis: "x" | "y"; value: number; X: number; Z: number }[];
  /** The arrows: a shared origin, the two tips, shaft width and head length (world units). */
  arrows: { origin: [number, number]; xTip: [number, number]; yTip: [number, number]; width: number; head: number };
  /** Floor points (X, Z) that bound everything drawn (for fitting the view and the clip planes). */
  extent: [number, number][];
}

/**
 * Lay out the axes for a `fw` x `fh` field whose rim is `rim` wide, seen by a
 * camera with basis `b` at `k` CSS px per world unit.
 */
export function axisLayout3d(fw: number, fh: number, rim: number, k: number, b: CameraBasis): AxisLayout3D {
  const sinEl = Math.max(1e-3, Math.hypot(b.up[0], b.up[2]));
  const rl = Math.max(1e-6, Math.hypot(b.right[0], b.right[2]));
  const right: [number, number] = [b.right[0] / rl, b.right[2] / rl];
  const stretch = 1 / Math.max(sinEl, MIN_STRETCH_SIN);
  const up: [number, number] = [(b.up[0] / sinEl) * stretch, (b.up[2] / sinEl) * stretch];

  const px = Math.max(16, Math.min(21, k * 0.5)); // glyph quad height on screen
  const size = px / k;
  const digits = labelDigits(fw, fh);
  // Ticks: the screen offset between neighbouring cells along each axis (x = world +X, y = world -Z).
  const wPx = digits * ADVANCE * px;
  const hPx = INK * px;
  const step = Math.max(tickStep(b.right[0] * k, b.up[0] * k, wPx, hPx), tickStep(-b.right[2] * k, -b.up[2] * k, wPx, hPx));
  const xs = axisTicks(fw, step);
  const ys = axisTicks(fh, step);

  // Half-extent of an n-glyph label's ink along floor direction (nx, nz).
  const ext = (n: number, nx: number, nz: number) => {
    const w = (n - 1) * ADVANCE * size + INK * GLYPH_ASPECT * size;
    return (Math.abs(right[0] * nx + right[1] * nz) * w + Math.abs(up[0] * nx + up[1] * nz) * INK * size) / 2;
  };
  const gap = Math.max(0.06, 4 / k);
  const glyphs: AxisGlyph[] = [];
  const labels: AxisLayout3D["labels"] = [];
  const put = (text: string, X: number, Z: number, alpha: number) => {
    const n = text.length;
    for (let i = 0; i < n; i++) {
      const o = (i - (n - 1) / 2) * ADVANCE * size;
      glyphs.push({ glyph: AXIS_GLYPHS.indexOf(text[i]!), X: X + right[0] * o, Z: Z + right[1] * o, alpha });
    }
  };

  const xStrip = ext(digits, 0, 1); // the x numbers' half-depth (towards the viewer)
  const yStrip = ext(digits, 1, 0); // the y numbers' half-width (to the left)
  const xRowZ = fh / 2 + rim + gap + xStrip;
  const yColX = -fw / 2 - rim - gap - yStrip;
  for (const x of xs) {
    const X = cellToWorld(x, 0, fw, fh).X;
    put(String(x), X, xRowZ, 0.75);
    labels.push({ axis: "x", value: x, X, Z: xRowZ });
  }
  for (const y of ys) {
    const Z = cellToWorld(0, y, fw, fh).Z;
    put(String(y), yColX, Z, 0.75);
    labels.push({ axis: "y", value: y, X: yColX, Z });
  }

  // Arrows: an L from the origin corner, outside the numbers.
  const width = Math.max(0.03, 2 / k);
  const head = Math.max(0.12, 7 / k);
  const oz = xRowZ + xStrip + gap + 2 / k;
  const ox = yColX - yStrip - gap - 2 / k;
  const L = (n: number) => Math.min(n, Math.max(36 / k, Math.min(80 / k, 2.5)));
  const xTip: [number, number] = [-fw / 2 + L(fw), oz];
  const yTip: [number, number] = [ox, fh / 2 - L(fh)];
  const e1x = ext(1, 1, 0);
  const e1z = ext(1, 0, 1);
  put("x", xTip[0] + gap + e1x, oz, 0.95);
  put("y", ox, yTip[1] - gap - e1z, 0.95);

  const extent: [number, number][] = [];
  for (const g of glyphs) extent.push([g.X - e1x, g.Z - e1z], [g.X + e1x, g.Z + e1z]);
  extent.push([ox - head, oz + head]);
  return { step, x: xs, y: ys, size, right, up, glyphs, labels, arrows: { origin: [ox, oz], xTip, yTip, width, head }, extent };
}
