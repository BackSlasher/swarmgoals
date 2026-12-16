// The interface every field renderer implements (2D schematic, 3D scene), so
// main.ts can swap them. A renderer only reads snapshots; it never touches the
// simulation.

import type { Cell, WorldSnapshot } from "../engine/types";

/** A soft highlight of some cells and drones (the plan panel's hovered rows). */
export interface Highlight {
  cells: readonly Cell[];
  drones: readonly number[];
}

/** A block of cells, bounds inclusive (fractional while a drone glides). */
export interface CellRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * The cells a drone at (x, y) can hear: neighbors() sees drones within Chebyshev
 * distance `range`, so the (2r+1) x (2r+1) square with |dx|, |dy| <= range,
 * clipped to the width x height field. Null when nothing of it lies on the field.
 */
export function commRangeRect(x: number, y: number, range: number, width: number, height: number): CellRect | null {
  if (!Number.isFinite(range) || range < 0) return null;
  const x0 = Math.max(0, x - range);
  const y0 = Math.max(0, y - range);
  const x1 = Math.min(width - 1, x + range);
  const y1 = Math.min(height - 1, y + range);
  return x0 > x1 || y0 > y1 ? null : { x0, y0, x1, y1 };
}

export interface Renderer {
  /** Selected drone: outlined, its comm neighbours highlighted, its comm range a faint square. */
  selected: number | null;
  /** Drone the debugger is paused at (amber marker). */
  pausedDrone: number | null;
  /** Cells and drones to highlight softly (plan rows hovered in the Briefing), or null. */
  highlight: Highlight | null;
  /** Draw every comm link (busy; on in ?dev mode only). */
  showLinks: boolean;
  /** Space (CSS px) kept free at the top and bottom of the view for overlaid UI. */
  insets: { top: number; bottom: number };
  /** Feed a new snapshot; drones glide towards it over `glideMs`. */
  push(snap: WorldSnapshot, now: number, glideMs: number): void;
  /** Draw a frame (called every animation frame; may skip work when nothing changed). */
  draw(now: number): void;
  /** The field cell under a view-relative CSS pixel position, or null off the field. */
  cellAt(px: number, py: number): Cell | null;
  /** The drone under a view-relative CSS pixel position, or null. */
  droneAt(px: number, py: number): number | null;
}
