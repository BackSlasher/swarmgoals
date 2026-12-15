// Toy animal mascots: every drone id has a fixed animal, purely cosmetic
// (docs/levels-plan.md, designer review). Drone 1 is the duck, 2 the frog,
// 3 the cat, and so on, cycling through ANIMALS. In levels whose picture goal
// assigns cells to drones, the renderers also show each cell's animal on its
// tile, so a drone on the wrong cell is visible at a glance.
//
// The art is drawn with canvas paths (no emoji, no image files), once, into an
// atlas that both renderers sample: the 2D view with drawImage, the 3D view as
// a texture. Nothing here touches the DOM until animalAtlas() is called.

export interface Animal {
  name: string;
  /** Main colour (for legends and tests; the icon has more). */
  color: string;
}

export const ANIMALS: readonly Animal[] = [
  { name: "duck", color: "#ffd23f" },
  { name: "frog", color: "#5fd068" },
  { name: "cat", color: "#b3a2e6" },
  { name: "bear", color: "#b0743f" },
  { name: "pig", color: "#ff9fc4" },
  { name: "bunny", color: "#f6f1ff" },
  { name: "fox", color: "#ff8a3d" },
  { name: "panda", color: "#ffffff" },
  { name: "mouse", color: "#a3acc0" },
  { name: "owl", color: "#3fc6c9" },
  { name: "penguin", color: "#2f3b63" },
  { name: "lion", color: "#f4b73a" },
];

/** Index into ANIMALS of drone `id` (ids start at 1). */
export function animalIndex(id: number): number {
  const n = ANIMALS.length;
  return ((((Math.trunc(id) - 1) % n) + n) % n);
}

export function animalOf(id: number): Animal {
  return ANIMALS[animalIndex(id)]!;
}

/** "the duck (drone 1)" */
export function mascotLabel(id: number): string {
  return `the ${animalOf(id).name} (drone ${id})`;
}

/** Drones above this count show no animals unless the level assigns cells (cost and clutter). */
export const ANIMALS_MAX_DRONES = 64;

/** Whether the renderers draw animals on drones for this snapshot. */
export function showAnimals(droneCount: number, assignedCells: boolean, force: "auto" | "on" | "off" = "auto"): boolean {
  if (force !== "auto") return force === "on";
  return assignedCells || droneCount <= ANIMALS_MAX_DRONES;
}

/** ?animals=on|off overrides the automatic choice (for performance checks). */
export function animalsOverride(): "auto" | "on" | "off" {
  const v = new URLSearchParams(globalThis.location?.search ?? "").get("animals");
  return v === "on" || v === "off" ? v : "auto";
}

// ---------------------------------------------------------------- drawing

const INK = "#2b1840";

type Ctx = CanvasRenderingContext2D;

function circle(g: Ctx, x: number, y: number, r: number, fill: string, stroke = true): void {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = fill;
  g.fill();
  if (stroke) g.stroke();
}

function ellipse(g: Ctx, x: number, y: number, rx: number, ry: number, fill: string, stroke = true, rot = 0): void {
  g.beginPath();
  g.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
  g.fillStyle = fill;
  g.fill();
  if (stroke) g.stroke();
}

function poly(g: Ctx, pts: [number, number][], fill: string, stroke = true): void {
  g.beginPath();
  g.moveTo(pts[0]![0], pts[0]![1]);
  for (const [x, y] of pts.slice(1)) g.lineTo(x, y);
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  if (stroke) g.stroke();
}

function eyes(g: Ctx, dx: number, y: number, r: number): void {
  circle(g, -dx, y, r, INK, false);
  circle(g, dx, y, r, INK, false);
  // a highlight makes them read as toy eyes
  circle(g, -dx + r * 0.35, y - r * 0.35, r * 0.35, "#ffffff", false);
  circle(g, dx + r * 0.35, y - r * 0.35, r * 0.35, "#ffffff", false);
}

function cheeks(g: Ctx, dx: number, y: number, r: number): void {
  circle(g, -dx, y, r, "rgba(255,110,150,0.55)", false);
  circle(g, dx, y, r, "rgba(255,110,150,0.55)", false);
}

/** Draw animal `index` centred on (0, 0), fitting a circle of radius 1 (the caller scales). Ink outlines. */
function drawUnit(g: Ctx, index: number): void {
  g.lineWidth = 0.07;
  g.lineJoin = "round";
  g.lineCap = "round";
  g.strokeStyle = INK;
  switch (ANIMALS[index]?.name) {
    case "duck":
      circle(g, 0, 0.05, 0.82, "#ffd23f");
      poly(g, [[-0.08, -0.78], [0.02, -1.0], [0.12, -0.76]], "#ffd23f"); // tuft
      ellipse(g, 0, 0.34, 0.42, 0.2, "#ff8a2a");
      g.beginPath();
      g.moveTo(-0.36, 0.34);
      g.lineTo(0.36, 0.34);
      g.stroke();
      eyes(g, 0.3, -0.12, 0.11);
      return;
    case "frog":
      circle(g, -0.4, -0.5, 0.3, "#5fd068");
      circle(g, 0.4, -0.5, 0.3, "#5fd068");
      ellipse(g, 0, 0.12, 0.9, 0.66, "#5fd068");
      circle(g, -0.4, -0.5, 0.19, "#ffffff", false);
      circle(g, 0.4, -0.5, 0.19, "#ffffff", false);
      circle(g, -0.4, -0.48, 0.1, INK, false);
      circle(g, 0.4, -0.48, 0.1, INK, false);
      g.beginPath();
      g.arc(0, 0.12, 0.44, 0.2 * Math.PI, 0.8 * Math.PI);
      g.stroke();
      cheeks(g, 0.56, 0.22, 0.11);
      return;
    case "cat":
      poly(g, [[-0.74, -0.2], [-0.62, -0.95], [-0.18, -0.62]], "#b3a2e6");
      poly(g, [[0.74, -0.2], [0.62, -0.95], [0.18, -0.62]], "#b3a2e6");
      ellipse(g, 0, 0.1, 0.86, 0.74, "#b3a2e6");
      eyes(g, 0.32, -0.02, 0.11);
      poly(g, [[-0.09, 0.2], [0.09, 0.2], [0, 0.31]], "#ff7aa8", false);
      g.beginPath();
      for (const s of [-1, 1]) {
        g.moveTo(s * 0.3, 0.3);
        g.lineTo(s * 0.8, 0.22);
        g.moveTo(s * 0.3, 0.38);
        g.lineTo(s * 0.8, 0.44);
      }
      g.lineWidth = 0.04;
      g.stroke();
      g.lineWidth = 0.07;
      return;
    case "bear":
      circle(g, -0.6, -0.58, 0.28, "#b0743f");
      circle(g, 0.6, -0.58, 0.28, "#b0743f");
      circle(g, 0, 0.06, 0.82, "#b0743f");
      ellipse(g, 0, 0.36, 0.36, 0.28, "#e8c193");
      ellipse(g, 0, 0.26, 0.13, 0.09, INK, false);
      eyes(g, 0.32, -0.12, 0.1);
      return;
    case "pig":
      poly(g, [[-0.8, -0.3], [-0.68, -0.92], [-0.24, -0.66]], "#ff9fc4");
      poly(g, [[0.8, -0.3], [0.68, -0.92], [0.24, -0.66]], "#ff9fc4");
      circle(g, 0, 0.06, 0.82, "#ff9fc4");
      ellipse(g, 0, 0.3, 0.34, 0.24, "#ff75a6");
      circle(g, -0.12, 0.3, 0.06, INK, false);
      circle(g, 0.12, 0.3, 0.06, INK, false);
      eyes(g, 0.34, -0.16, 0.1);
      return;
    case "bunny":
      ellipse(g, -0.3, -0.62, 0.18, 0.42, "#f6f1ff", true, -0.12);
      ellipse(g, 0.3, -0.62, 0.18, 0.42, "#f6f1ff", true, 0.12);
      ellipse(g, -0.3, -0.6, 0.08, 0.28, "#ffb3cf", false, -0.12);
      ellipse(g, 0.3, -0.6, 0.08, 0.28, "#ffb3cf", false, 0.12);
      circle(g, 0, 0.22, 0.7, "#f6f1ff");
      eyes(g, 0.28, 0.12, 0.1);
      poly(g, [[-0.08, 0.34], [0.08, 0.34], [0, 0.44]], "#ff7aa8", false);
      cheeks(g, 0.44, 0.42, 0.1);
      return;
    case "fox":
      poly(g, [[-0.82, -0.35], [-0.68, -0.98], [-0.2, -0.62]], "#ff8a3d");
      poly(g, [[0.82, -0.35], [0.68, -0.98], [0.2, -0.62]], "#ff8a3d");
      poly(g, [[-0.9, -0.42], [0.9, -0.42], [0.55, 0.38], [0, 0.85], [-0.55, 0.38]], "#ff8a3d");
      poly(g, [[-0.62, 0.05], [0, 0.85], [-0.12, 0.3]], "#fff3e6", false);
      poly(g, [[0.62, 0.05], [0, 0.85], [0.12, 0.3]], "#fff3e6", false);
      circle(g, 0, 0.72, 0.1, INK, false);
      eyes(g, 0.3, -0.1, 0.1);
      return;
    case "panda":
      circle(g, -0.6, -0.6, 0.27, INK);
      circle(g, 0.6, -0.6, 0.27, INK);
      circle(g, 0, 0.06, 0.82, "#ffffff");
      ellipse(g, -0.3, -0.04, 0.17, 0.23, INK, false, 0.5);
      ellipse(g, 0.3, -0.04, 0.17, 0.23, INK, false, -0.5);
      circle(g, -0.28, -0.07, 0.07, "#ffffff", false);
      circle(g, 0.28, -0.07, 0.07, "#ffffff", false);
      ellipse(g, 0, 0.3, 0.12, 0.08, INK, false);
      return;
    case "mouse":
      circle(g, -0.58, -0.5, 0.38, "#a3acc0");
      circle(g, 0.58, -0.5, 0.38, "#a3acc0");
      circle(g, -0.58, -0.5, 0.22, "#ffb3cf", false);
      circle(g, 0.58, -0.5, 0.22, "#ffb3cf", false);
      ellipse(g, 0, 0.2, 0.68, 0.62, "#a3acc0");
      eyes(g, 0.26, 0.06, 0.1);
      circle(g, 0, 0.36, 0.09, "#ff7aa8", false);
      return;
    case "owl":
      poly(g, [[-0.78, -0.3], [-0.7, -0.92], [-0.3, -0.62]], "#3fc6c9");
      poly(g, [[0.78, -0.3], [0.7, -0.92], [0.3, -0.62]], "#3fc6c9");
      ellipse(g, 0, 0.08, 0.84, 0.82, "#3fc6c9");
      circle(g, -0.33, -0.08, 0.3, "#ffffff");
      circle(g, 0.33, -0.08, 0.3, "#ffffff");
      circle(g, -0.33, -0.06, 0.14, INK, false);
      circle(g, 0.33, -0.06, 0.14, INK, false);
      poly(g, [[-0.12, 0.2], [0.12, 0.2], [0, 0.42]], "#ffa53a");
      return;
    case "penguin":
      circle(g, 0, 0.04, 0.84, "#2f3b63");
      ellipse(g, -0.26, 0.12, 0.3, 0.5, "#ffffff", false);
      ellipse(g, 0.26, 0.12, 0.3, 0.5, "#ffffff", false);
      eyes(g, 0.26, -0.04, 0.1);
      poly(g, [[-0.16, 0.2], [0.16, 0.2], [0, 0.4]], "#ffa53a");
      cheeks(g, 0.42, 0.3, 0.09);
      return;
    case "lion": {
      g.beginPath();
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        g.moveTo(Math.cos(a) * 0.7 + 0.28, Math.sin(a) * 0.7);
        g.arc(Math.cos(a) * 0.7, Math.sin(a) * 0.7, 0.28, 0, Math.PI * 2);
      }
      g.fillStyle = "#c9642c";
      g.fill();
      g.stroke();
      circle(g, 0, 0, 0.66, "#f4b73a");
      ellipse(g, 0, 0.28, 0.28, 0.2, "#ffe2a6", false);
      poly(g, [[-0.1, 0.18], [0.1, 0.18], [0, 0.29]], INK, false);
      eyes(g, 0.26, -0.12, 0.09);
      return;
    }
    default:
      circle(g, 0, 0, 0.8, "#cccccc");
  }
}

/** Atlas layout: ATLAS_COLS x ATLAS_ROWS square slots of ATLAS_SLOT px. */
export const ATLAS_COLS = 4;
export const ATLAS_ROWS = 4;
export const ATLAS_SLOT = 128;

/** Top-left (px) of animal `index`'s slot in the atlas. */
export function atlasSlot(index: number): { x: number; y: number } {
  return { x: (index % ATLAS_COLS) * ATLAS_SLOT, y: Math.floor(index / ATLAS_COLS) * ATLAS_SLOT };
}

let atlas: HTMLCanvasElement | null = null;

/** Every animal as a sticker (the icon with a white border, on transparent), one per slot.
 *  Built once. Null without a DOM (unit tests of the renderers). */
export function animalAtlas(): HTMLCanvasElement | null {
  if (atlas) return atlas;
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = ATLAS_COLS * ATLAS_SLOT;
  c.height = ATLAS_ROWS * ATLAS_SLOT;
  const g = c.getContext("2d")!;
  const S = ATLAS_SLOT;
  const icon = document.createElement("canvas");
  icon.width = icon.height = S;
  const ig = icon.getContext("2d")!;
  const white = document.createElement("canvas");
  white.width = white.height = S;
  const wg = white.getContext("2d")!;
  ANIMALS.forEach((_, i) => {
    ig.setTransform(1, 0, 0, 1, 0, 0);
    ig.clearRect(0, 0, S, S);
    const scale = S * 0.4; // radius 1 -> 0.4 slot: leaves room for the border
    ig.setTransform(scale, 0, 0, scale, S / 2, S / 2);
    drawUnit(ig, i);
    // white silhouette of the icon, stamped around it for a sticker border
    wg.clearRect(0, 0, S, S);
    wg.globalCompositeOperation = "source-over";
    wg.drawImage(icon, 0, 0);
    wg.globalCompositeOperation = "source-in";
    wg.fillStyle = "#ffffff";
    wg.fillRect(0, 0, S, S);
    wg.globalCompositeOperation = "source-over";
    const { x, y } = atlasSlot(i);
    const b = S * 0.055;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      g.drawImage(white, x + Math.cos(a) * b, y + Math.sin(a) * b);
    }
    g.drawImage(icon, x, y);
  });
  atlas = c;
  return c;
}
