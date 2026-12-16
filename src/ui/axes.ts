// Coordinate axes on the field (both views): an x / y arrow pair from a dot
// just outside the origin corner (cell (0, 0)), and a small "(0, 0)" label
// beside that dot, so a beginner can tell where pos() and plan() numbers
// start and which way they grow. Nothing is drawn on the field itself.

/** The origin label's text. */
export const ORIGIN_LABEL = "(0, 0)";

/** A point in canvas-relative CSS px. */
export interface ScreenPt {
  px: number;
  py: number;
}

/** Where the axes were drawn, in canvas-relative CSS px (read by tests). */
export interface DrawnAxes {
  /** The "(0, 0)" label: its centre and its on-screen size. */
  origin: ScreenPt & { w: number; h: number };
  /** The arrows: their shared start (the dot by the origin corner) and the x and y tips. */
  arrows: { start: ScreenPt; x: ScreenPt; y: ScreenPt };
}

// ---------------------------------------------------------------- 2D sizes

/** Font size (CSS px) of the origin label in the 2D view for a cell size (the x / y letters are 2 px bigger). */
export function axisFontPx(cell: number): number {
  return Math.round(Math.max(10, Math.min(12, cell * 0.36)));
}

/** Distance (CSS px) from the board's rim to the arrows (2D). */
export const ARROW_GAP = 6;
/** Half-width (CSS px) of an arrowhead (2D). */
export const ARROW_HEAD = 5;
/** Space (CSS px) between the x arrow and the top of the origin label under it (2D). */
export const LABEL_GAP = 4;

/**
 * Room (CSS px) the 2D view keeps outside the board for the axes: left of it
 * for the y arrow and its head, below it for the x arrow and the origin label
 * under the arrows' start. Sized for the widest rim and the largest font.
 */
export function gutter2d(): { left: number; bottom: number } {
  const rim = 10;
  const f = 12;
  return { left: rim + ARROW_GAP + ARROW_HEAD + 2, bottom: rim + ARROW_GAP + LABEL_GAP + f + 2 };
}
