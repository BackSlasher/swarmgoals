// Coordinate axes in the 3D view (pure, unit-tested): an x / y arrow pair
// lying on the floor from a dot just outside the origin corner, along the
// near (x) and left (y) edges, and a small "(0, 0)" label beside that dot,
// never on the field. Glyphs turn with the camera so they always read upright
// on screen (and are stretched along the floor by 1 / sin(elevation), so they
// keep their shape at the default angle); their size is in screen px, so they
// stay legible on big maps and when zoomed out.

import { ORIGIN_LABEL } from "../axes";
import type { CameraBasis } from "./geometry";

/** Glyphs of the axis atlas, in order (src/ui/scene3d/textures.ts axisAtlas). */
export const AXIS_GLYPHS = "xy(0,)";
/** Atlas cell width / height. */
export const GLYPH_ASPECT = 0.75;
/** Advance of each character of the origin label, in glyph heights (a space has no glyph). */
const ADVANCE: Record<string, number> = { "(": 0.27, ")": 0.27, "0": 0.46, ",": 0.2, " ": 0.16 };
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

/** A floor box upright on screen: its centre and half-extents along `right` and `up` (world units). */
export interface AxisLabel3D {
  X: number;
  Z: number;
  hw: number;
  hh: number;
}

export interface AxisLayout3D {
  /** Glyph quad height, world units. */
  size: number;
  /** Floor axes of an upright glyph: unit screen-right on the floor, and screen-up on the floor (stretched). */
  right: [number, number];
  up: [number, number];
  glyphs: AxisGlyph[];
  /** The "(0, 0)" label's ink box. */
  origin: AxisLabel3D;
  /** The arrows: a shared start, the two tips, shaft width and head length (world units). */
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

  const px = Math.max(15, Math.min(19, k * 0.45)); // glyph quad height on screen
  const size = px / k;
  const gap = Math.max(0.06, 4 / k);
  const width = Math.max(0.03, 2 / k);
  const head = Math.max(0.12, 7 / k);

  // A box upright on screen at (X, Z): its floor bounding box's half-extents.
  const extX = (l: { hw: number; hh: number }) => Math.abs(right[0]) * l.hw + Math.abs(up[0]) * l.hh;
  const extZ = (l: { hw: number; hh: number }) => Math.abs(right[1]) * l.hw + Math.abs(up[1]) * l.hh;
  const letter = { hw: (INK * GLYPH_ASPECT * size) / 2, hh: (INK * size) / 2 };

  // Arrows: an L from a dot just outside the origin corner, clear of the rim by a gap and an arrowhead.
  const off = gap + head * 0.55;
  const ox = -fw / 2 - rim - off;
  const oz = fh / 2 + rim + off;
  const L = (n: number) => Math.min(n, Math.max(36 / k, Math.min(80 / k, 2.5)));
  const xTip: [number, number] = [-fw / 2 + L(fw), oz];
  const yTip: [number, number] = [ox, fh / 2 - L(fh)];
  // The letters beyond the tips, kept off the rim.
  const xl = { X: xTip[0] + gap + extX(letter), Z: Math.max(oz, fh / 2 + rim + gap + extZ(letter)), ...letter };
  const yl = { X: Math.min(ox, -fw / 2 - rim - gap - extX(letter)), Z: yTip[1] - gap - extZ(letter), ...letter };

  // "(0, 0)": glyph centres along `right`, centred on the label.
  const chars = [...ORIGIN_LABEL];
  const total = chars.reduce((t, c) => t + ADVANCE[c]!, 0);
  const offs: number[] = [];
  let run = 0;
  let spread = 0;
  for (const c of chars) {
    const o = run + ADVANCE[c]! / 2 - total / 2;
    offs.push(o);
    if (c !== " ") spread = Math.max(spread, Math.abs(o));
    run += ADVANCE[c]!;
  }
  const lab = { hw: (spread + (INK * GLYPH_ASPECT) / 2) * size, hh: letter.hh };
  const lx = extX(lab);
  const lz = extZ(lab);
  // Under the dot on screen, its "(" just left of it: where it lands at the home view. If that
  // reaches the field, the arrows or a letter (the camera turned), it goes diagonally outside the
  // corner instead, which nothing else uses.
  const m = gap; // clearance around the arrows and the field
  const under = gap + 1 / k; // below the shaft and the dot, with a little air (in up-units)
  const lead = 3 / k;
  let lc: [number, number] = [
    ox + right[0] * (lab.hw - lead) - up[0] * (under + lab.hh),
    oz + right[1] * (lab.hw - lead) - up[1] * (under + lab.hh),
  ];
  const overlaps = (cx: number, cz: number, ex: number, ez: number, o: { X: number; Z: number; hw: number; hh: number }) =>
    Math.abs(cx - o.X) < ex + extX(o) + m && Math.abs(cz - o.Z) < ez + extZ(o) + m;
  const clearOfField = lc[0] + lx <= ox - m || lc[1] - lz >= oz + m;
  if (!clearOfField || overlaps(lc[0], lc[1], lx, lz, xl) || overlaps(lc[0], lc[1], lx, lz, yl)) {
    lc = [ox - m - lx, oz + m + lz];
  }

  const glyphs: AxisGlyph[] = [];
  chars.forEach((c, i) => {
    if (c === " ") return;
    const o = offs[i]! * size;
    glyphs.push({ glyph: AXIS_GLYPHS.indexOf(c), X: lc[0] + right[0] * o, Z: lc[1] + right[1] * o, alpha: 0.75 });
  });
  glyphs.push({ glyph: AXIS_GLYPHS.indexOf("x"), X: xl.X, Z: xl.Z, alpha: 0.95 });
  glyphs.push({ glyph: AXIS_GLYPHS.indexOf("y"), X: yl.X, Z: yl.Z, alpha: 0.95 });

  const extent: [number, number][] = [];
  const box = (X: number, Z: number, ex: number, ez: number) => extent.push([X - ex, Z - ez], [X + ex, Z + ez]);
  box(lc[0], lc[1], lx, lz);
  box(xl.X, xl.Z, extX(letter), extZ(letter));
  box(yl.X, yl.Z, extX(letter), extZ(letter));
  box(ox, oz, head, head);
  return {
    size,
    right,
    up,
    glyphs,
    origin: { X: lc[0], Z: lc[1], ...lab },
    arrows: { origin: [ox, oz], xTip, yTip, width, head },
    extent,
  };
}
