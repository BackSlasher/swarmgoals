// Colours of the 3D scene. The renderer reads only a ScenePalette3D, so the
// theme module drives it through one adapter: paletteFromTheme(currentTheme().scene).
//
// Field names follow the theme's ScenePalette (src/ui/theme/types.ts on the
// restyle branch) wherever the two overlap; the rest are 3D-only extras
// (sky, scenery, slab) that keep their neon defaults.
//
// Colours are "#rrggbb" display (sRGB) values; the scene is unlit/emissive and
// blends in display space, so what you write is what you see.

export interface ScenePalette3D {
  // ---- shared with the theme's ScenePalette
  /** Viewport clear colour, behind everything. */
  background: string;
  /** The play field (dance floor) and its subtle grid. */
  field: string;
  gridLine: string;
  /** Glowing rim around the field (its near side fades towards rimNear). */
  fieldEdge: string;
  /** Launch pad outline. */
  pad: string;
  /** Body of a drone whose LED is off; a fried drone. */
  droneBody: string;
  droneDead: string;
  /** Digits on the drone's top face: on a lit (bright) body, and on a dark body. */
  labelOnLit: string;
  labelOnDark: string;
  /** Blob shadow under each drone. */
  shadow: string;
  /** Comm links (dev only) and the selected drone's neighbour highlight. */
  link: string;
  /** The selected drone's comm range square on the floor (drawn faint). */
  commRange: string;
  /** Selected drone ring. */
  selection: string;
  /** Debugger pause marker, and the "error this tick" marker. */
  paused: string;
  /** Crash burst rings (two colours), crash cells, crashed drones' pulse; sparks. */
  crash: string;
  crash2: string;
  spark: string;
  obstacle: string;
  /** A pallet on the floor (a wooden crate), and a ground robot's wheels. */
  pallet: string;
  tread: string;
  /** A ground robot's body with its LED off. */
  lifter: string;
  /** A resting shelf, a carried one, and a packing station. */
  shelf: string;
  shelfCarried: string;
  station: string;
  /** Coordinate axes beside the field: the x / y arrows and the "(0, 0)" label (drawn faint). */
  axis: string;
  /** Lit things glow (halos, glow pools, rim halo). */
  glow: boolean;
  // ---- 3D only
  /** Far edge of the field (the field shades from `field` towards it). */
  fieldFar: string;
  /** Near side of the rim and slab (warm). */
  rimNear: string;
  /** Sky gradient, top to the horizon line, and the ground around the field. */
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  ground: string;
  rotor: string;
  /** "SOLVED!" floor sign and fireworks. */
  solved: string;
  success: string;
  /** Scenery: tents, ferris wheel, string light bulbs. */
  tentA: string;
  tentB: string;
  wheel: string;
  bulbs: string[];
}

/** Short name used inside the 3D modules. */
export type ScenePalette = ScenePalette3D;

/** Candy Neon Night (design direction 5). */
export const NEON_NIGHT: ScenePalette3D = {
  background: "#1d1045",
  field: "#2a1a63",
  gridLine: "#5a4aa8",
  fieldEdge: "#ff6ad5",
  pad: "#c8ff5a",
  droneBody: "#5d4fa6",
  droneDead: "#4b4660",
  labelOnLit: "#2a1850",
  labelOnDark: "#efe9ff",
  shadow: "#0c0620",
  link: "#5cf2e3",
  commRange: "#5cf2e3",
  selection: "#ffffff",
  paused: "#ffe66d",
  crash: "#ff6b4a",
  crash2: "#ff6ad5",
  spark: "#ffd27a",
  obstacle: "#4a3a8c",
  pallet: "#e89a5b",
  tread: "#1a0f3a",
  lifter: "#4fd1c5",
  shelf: "#6f7bd8",
  shelfCarried: "#b4beff",
  station: "#7cf29a",
  axis: "#bbaeea",
  glow: true,
  fieldFar: "#221552",
  rimNear: "#ff9a6a",
  skyTop: "#22134f",
  skyMid: "#7b2d8e",
  skyHorizon: "#ffc27a",
  ground: "#2c1866",
  rotor: "#9ff7ef",
  solved: "#ff6ad5",
  success: "#c8ff5a",
  tentA: "#5a2f9e",
  tentB: "#3f2380",
  wheel: "#ff6ad5",
  bulbs: ["#ffe66d", "#5cf2e3", "#ff6ad5", "#c8ff5a"],
};

/**
 * The theme's scene tokens this adapter reads (a structural subset of the
 * theme module's ScenePalette, so this file does not depend on it).
 * Colours may be "#rrggbb" or "#rrggbbaa".
 */
export interface ThemeScene {
  background?: string;
  field?: string;
  fieldEdge?: string;
  gridLine?: string;
  pad?: string;
  droneBody?: string;
  droneDead?: string;
  labelOnLit?: string;
  labelOnDark?: string;
  shadow?: string;
  link?: string;
  commRange?: string;
  selection?: string;
  paused?: string;
  crash?: string;
  crash2?: string;
  spark?: string;
  obstacle?: string;
  pallet?: string;
  tread?: string;
  lifter?: string;
  shelf?: string;
  shelfCarried?: string;
  station?: string;
  axis?: string;
  glow?: boolean;
}

const SHARED = [
  "background",
  "field",
  "fieldEdge",
  "pad",
  "droneBody",
  "droneDead",
  "labelOnLit",
  "labelOnDark",
  "shadow",
  "link",
  "commRange",
  "selection",
  "paused",
  "crash",
  "crash2",
  "spark",
  "obstacle",
  "pallet",
  "tread",
  "lifter",
  "shelf",
  "shelfCarried",
  "station",
  "axis",
] as const;

/**
 * Adapter: the theme's scene colours over the neon defaults (3D extras keep
 * theirs). A colour with alpha is flattened over the field (grid lines) or
 * the background (everything else), since the scene blends its own way.
 */
export function paletteFromTheme(scene: ThemeScene | null | undefined, base: ScenePalette3D = NEON_NIGHT): ScenePalette3D {
  const out: ScenePalette3D = { ...base, bulbs: [...base.bulbs] };
  if (!scene) return out;
  for (const k of SHARED) {
    const v = scene[k];
    if (isHex(v)) out[k] = flatten(v, out.background);
  }
  if (isHex(scene.field)) out.field = flatten(scene.field, out.background);
  if (isHex(scene.gridLine)) out.gridLine = flatten(scene.gridLine, out.field);
  if (typeof scene.glow === "boolean") out.glow = scene.glow;
  return out;
}

function isHex(v: unknown): v is string {
  return typeof v === "string" && /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(v);
}

/** "#rrggbbaa" composited over an opaque "#rrggbb"; "#rrggbb" as is (lower case). */
export function flatten(hex: string, over: string): string {
  if (hex.length === 7) return hex.toLowerCase();
  const a = parseInt(hex.slice(7, 9), 16) / 255;
  const f = rgb01(hex);
  const b = rgb01(over);
  const c = f.map((v, i) => Math.round((v * a + b[i]! * (1 - a)) * 255));
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** "#rrggbb" (or "#rrggbbaa", alpha ignored) -> [r, g, b] in 0..1. */
export function rgb01(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1, 7), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
