// The interface every field renderer implements (2D schematic, 3D scene), so
// main.ts can swap them. A renderer only reads snapshots; it never touches the
// simulation.

import type { Cell, WorldSnapshot } from "../engine/types";

/** A soft highlight of some cells and drones (the plan panel's hovered rows). */
export interface Highlight {
  cells: readonly Cell[];
  drones: readonly number[];
}

export interface Renderer {
  /** Selected drone: outlined, its comm neighbours highlighted. */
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
