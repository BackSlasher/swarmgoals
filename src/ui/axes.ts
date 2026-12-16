// Coordinate axes on the field (both views): cell numbers along the near x
// edge (by the pad) and the left y edge, and a small x / y arrow pair at the
// origin corner, so a beginner can match pos() and plan() numbers to cells.
//
// Pure helpers (unit-tested): which cells get a number at a given on-screen
// cell size. Every cell when the labels fit; otherwise every 5th, 10th, ...
// cell, always starting at 0.

/** Label every `step`-th cell; the smallest that keeps neighbouring labels apart wins. */
export const TICK_STEPS = [1, 5, 10, 25, 50, 100, 250, 500, 1000] as const;

/** Free space (CSS px) wanted between two neighbouring labels. */
export const TICK_GAP = 3;

/** Digits in the widest label of a field `width` x `height` cells (its largest coordinate). */
export function labelDigits(width: number, height: number): number {
  return String(Math.max(0, Math.max(width, height) - 1)).length;
}

/**
 * The step between labelled cells along an axis. Neighbouring cells sit
 * (`dx`, `dy`) CSS px apart on screen; a label is a `w` x `h` px box, upright
 * on screen. Two labels `step` cells apart clear each other once they are
 * apart by their size plus TICK_GAP in either screen direction.
 */
export function tickStep(dx: number, dy: number, w: number, h: number, gap = TICK_GAP): number {
  for (const s of TICK_STEPS) if (Math.abs(dx) * s >= w + gap || Math.abs(dy) * s >= h + gap) return s;
  return TICK_STEPS[TICK_STEPS.length - 1]!;
}

/** The cells (0 .. count-1) that get a number: 0, step, 2 step, ... */
export function axisTicks(count: number, step: number): number[] {
  const out: number[] = [];
  const s = Math.max(1, Math.floor(step));
  for (let i = 0; i < count; i += s) out.push(i);
  return out;
}

/** The labelled cells along both axes, as drawn (read by tests). */
export interface DrawnAxes {
  step: number;
  x: number[];
  y: number[];
  /** Where each label is centred: canvas-relative CSS px. */
  labels: { axis: "x" | "y"; value: number; px: number; py: number }[];
}

// ---------------------------------------------------------------- 2D sizes

/** Tick label font size (CSS px) in the 2D view for a cell size. */
export function tickFontPx(cell: number): number {
  return Math.round(Math.max(10, Math.min(12, cell * 0.36)));
}

/** Width (CSS px) of a label of `digits` digits at font size `f` (tabular digits are about 0.62 em). */
export function labelWidthPx(digits: number, f: number): number {
  return Math.ceil(digits * f * 0.62);
}

/** Room (CSS px) the 2D view keeps outside the board for the axes: left of it and below it. */
export function gutter2d(digits: number): { left: number; bottom: number } {
  const f = 12; // the largest tick font: the gutter doesn't depend on the cell size it decides
  const rim = 10; // the widest rim
  return { left: rim + 4 + labelWidthPx(digits, f) + 5 + 8, bottom: rim + 3 + f + 5 + 8 };
}
