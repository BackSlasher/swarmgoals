// Colours of the 3D scene. The renderer reads only a ScenePalette, so a theme
// module can drive it through one adapter (paletteFromTheme below).
//
// Colours are "#rrggbb" display (sRGB) values; the scene is unlit/emissive and
// blends in display space, so what you write is what you see.

export interface ScenePalette {
  /** Viewport clear colour, behind everything. */
  background: string;
  /** Sky gradient on the far horizon, top to the horizon line. */
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  /** Ground plane around the field. */
  ground: string;
  /** The play field (dance floor) and its subtle grid. */
  field: string;
  fieldFar: string;
  gridLine: string;
  /** Glowing rim around the field; its near side fades towards rimNear. */
  rim: string;
  rimNear: string;
  /** Launch pad outline. */
  pad: string;
  /** Obstacle blocks. */
  obstacle: string;
  /** Body of a drone whose LED is off, and of a fried drone. */
  droneBody: string;
  droneDead: string;
  /** Digits on the drone's top face: on a lit (bright) body, and on a dark body. */
  labelDark: string;
  labelLight: string;
  rotor: string;
  /** Blob shadow under each drone. */
  shadow: string;
  /** Comm links (dev only) and the selected drone's neighbour highlight. */
  link: string;
  /** Selected drone ring. */
  selection: string;
  /** Debugger pause marker, and the "error this tick" marker. */
  paused: string;
  /** Crash burst, crash cells and crashed drones' pulse. */
  crash: string;
  crashSpark: string;
  /** "SOLVED!" floor sign and fireworks. */
  solved: string;
  success: string;
  /** Scenery: tents, ferris wheel, string light bulbs. */
  tentA: string;
  tentB: string;
  wheel: string;
  bulbs: string[];
}

/** Candy Neon Night (design direction 5). */
export const NEON_NIGHT: ScenePalette = {
  background: "#1d1045",
  skyTop: "#22134f",
  skyMid: "#7b2d8e",
  skyHorizon: "#ffc27a",
  ground: "#2c1866",
  field: "#2a1a63",
  fieldFar: "#221552",
  gridLine: "#5a4aa8",
  rim: "#ff6ad5",
  rimNear: "#ff9a6a",
  pad: "#c8ff5a",
  obstacle: "#4a3a8c",
  droneBody: "#5d4fa6",
  droneDead: "#4b4660",
  labelDark: "#2a1850",
  labelLight: "#efe9ff",
  rotor: "#9ff7ef",
  shadow: "#0c0620",
  link: "#5cf2e3",
  selection: "#ffffff",
  paused: "#ffe66d",
  crash: "#ff6b4a",
  crashSpark: "#ffd27a",
  solved: "#ff6ad5",
  success: "#c8ff5a",
  tentA: "#5a2f9e",
  tentB: "#3f2380",
  wheel: "#ff6ad5",
  bulbs: ["#ffe66d", "#5cf2e3", "#ff6ad5", "#c8ff5a"],
};

/**
 * The scene colours a theme module exports (`currentTheme().scene`). Every
 * field is optional: whatever the theme leaves out keeps its neon default.
 */
export interface ThemeSceneColors {
  field?: string;
  gridLine?: string;
  pad?: string;
  ghostTile?: string; // unused: ghost tiles take their target colour
  droneBody?: string;
  shadow?: string;
  link?: string;
  selection?: string;
  crash?: string;
  [key: string]: unknown;
}

/** Adapter: a theme's scene colours over the neon default. Only "#rrggbb" strings are taken. */
export function paletteFromTheme(scene: ThemeSceneColors | null | undefined, base: ScenePalette = NEON_NIGHT): ScenePalette {
  const out: ScenePalette = { ...base, bulbs: [...base.bulbs] };
  if (!scene) return out;
  const hex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
  const map: [keyof ThemeSceneColors, keyof ScenePalette][] = [
    ["field", "field"],
    ["gridLine", "gridLine"],
    ["pad", "pad"],
    ["droneBody", "droneBody"],
    ["shadow", "shadow"],
    ["link", "link"],
    ["selection", "selection"],
    ["crash", "crash"],
  ];
  for (const [from, to] of map) {
    const v = scene[from];
    if (hex(v)) (out as unknown as Record<string, string>)[to] = v;
  }
  return out;
}

/** "#rrggbb" -> [r, g, b] in 0..1. */
export function rgb01(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
