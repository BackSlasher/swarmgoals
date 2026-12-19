// Floor scenery from the level file (LevelFile.decals): painted on the floor
// under the goal tiles and drones, in the same way by the 2D view (straight
// onto its canvas) and the 3D view (into a texture laid on the field). It is
// decoration only: faint, in one pale colour, never in cells' colours.

import type { Decal, DialDecal } from "../levels/schema";

/** Where to paint: cell (x, y) centre -> canvas px (y forward = up the canvas), and a cell's size in px. */
export interface DecalView {
  at(x: number, y: number): [number, number];
  cell: number;
  /** The field, in cells (labels stay on it). */
  width: number;
  height: number;
  /** CSS font family for the numbers. */
  font: string;
}

/** Look: the colour, its opacity, and a glow (shadow blur, in px; 0 for none). */
export interface DecalStyle {
  color: string;
  alpha: number;
  glow: number;
}

/** Faintness of each part, as a share of DecalStyle.alpha. */
const DIAL = {
  face: 0.12, // the disc inside the ring
  ring: 0.7,
  ticks: 0.85,
  numbers: 1,
  hub: 0.8,
  /** Ring line width, in cells; ticks and numbers in cells too. */
  line: 0.055,
  tick: 0.26,
  tickMain: 0.4,
  numberSize: 0.5,
  /** Distance of a number's centre outside the ring (inside it where that would leave the field). */
  numberGap: 0.86,
} as const;

/** Paint every decal. Leaves the context's state as it found it. */
export function paintDecals(g: CanvasRenderingContext2D, decals: readonly Decal[], v: DecalView, style: DecalStyle): void {
  for (const d of decals) if (d.kind === "dial") paintDial(g, d, v, style);
}

/** Centre of hour h's number (1..12), in cells: outside the ring, or inside it when outside would leave the field. */
export function dialNumberAt(d: DialDecal, hour: number, width: number, height: number): { x: number; y: number } {
  const a = (hour * Math.PI) / 6;
  const [sx, sy] = [Math.sin(a), Math.cos(a)];
  const hw = hour >= 10 ? 0.32 : 0.18; // half the number's size, in cells
  const hh = 0.2;
  const fits = (x: number, y: number) => x - hw >= -0.5 && x + hw <= width - 0.5 && y - hh >= -0.5 && y + hh <= height - 0.5;
  const out = { x: d.x + sx * (d.radius + DIAL.numberGap), y: d.y + sy * (d.radius + DIAL.numberGap) };
  return fits(out.x, out.y) ? out : { x: d.x + sx * (d.radius - DIAL.numberGap), y: d.y + sy * (d.radius - DIAL.numberGap) };
}

function paintDial(g: CanvasRenderingContext2D, d: DialDecal, v: DecalView, s: DecalStyle): void {
  const c = v.cell;
  const [cx, cy] = v.at(d.x, d.y);
  const R = d.radius * c;
  g.save();
  g.fillStyle = s.color;
  g.strokeStyle = s.color;
  g.lineCap = "round";
  const glow = (on: boolean) => {
    g.shadowColor = on && s.glow > 0 ? s.color : "transparent";
    g.shadowBlur = on ? s.glow : 0;
  };
  // the face: a faint disc to just past the ring
  glow(false);
  g.globalAlpha = s.alpha * DIAL.face;
  g.beginPath();
  g.arc(cx, cy, R + c * 0.45, 0, Math.PI * 2);
  g.fill();
  glow(true);
  // the ring
  g.globalAlpha = s.alpha * DIAL.ring;
  g.lineWidth = Math.max(1, c * DIAL.line);
  g.beginPath();
  g.arc(cx, cy, R, 0, Math.PI * 2);
  g.stroke();
  // the hour ticks, longer and bolder at 12, 3, 6 and 9 (y forward is up the canvas: hour h is at angle h * 30 deg clockwise from up)
  g.globalAlpha = s.alpha * DIAL.ticks;
  for (let h = 1; h <= 12; h++) {
    const main = h % 3 === 0;
    const a = (h * Math.PI) / 6;
    const [ux, uy] = [Math.sin(a), -Math.cos(a)];
    const half = ((main ? DIAL.tickMain : DIAL.tick) / 2) * c;
    g.lineWidth = Math.max(1, c * (main ? DIAL.line * 1.9 : DIAL.line * 1.3));
    g.beginPath();
    g.moveTo(cx + ux * (R - half), cy + uy * (R - half));
    g.lineTo(cx + ux * (R + half), cy + uy * (R + half));
    g.stroke();
  }
  // the hub
  g.globalAlpha = s.alpha * DIAL.hub;
  g.lineWidth = Math.max(1, c * DIAL.line);
  g.beginPath();
  g.arc(cx, cy, c * 0.42, 0, Math.PI * 2);
  g.stroke();
  // the numbers
  g.globalAlpha = s.alpha * DIAL.numbers;
  g.font = `700 ${Math.max(6, Math.round(c * DIAL.numberSize))}px ${v.font}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  for (let h = 1; h <= 12; h++) {
    const p = dialNumberAt(d, h, v.width, v.height);
    const [px, py] = v.at(p.x, p.y);
    g.fillText(String(h), px, py + c * 0.03);
  }
  g.restore();
}
