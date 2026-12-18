// The demo loop's scenes (demo mode, src/demo/demo.ts): the sandbox premades'
// scripts and worlds (some resized to read on a phone) plus two demo-only showpieces (scripts/lightshow.js, scripts/carousel.js).
// Never a level's reference solution: those stay out of the bundle (spoilers).
//
// A scene's world has no goal (no "solved" ending mid-show) and is started
// over with a fresh seed every `runTicks` ticks, so a scene can play forever
// with a bounded world.

import carouselJs from "../../scripts/carousel.js?raw";
import lightshowJs from "../../scripts/lightshow.js?raw";
import { DEFAULT_VM_LIMITS, fireflyLevel, gatherLevel } from "../engine/levels";
import type { Cell, LevelConfig } from "../engine/types";
import { EXAMPLE_SCRIPTS, premadeById } from "../sandbox/premades";

export interface DemoScene {
  id: string;
  /** Shown in the caption, e.g. "Firefly". */
  title: string;
  /** One line under the title. Drones move on a horizontal plane: no "up". */
  caption: string;
  /** The world (built fresh for every run). */
  level: () => LevelConfig;
  source: string;
  /** Ticks per second. */
  tps: number;
  /** Ticks per run: then the scene starts over with the next seed. */
  runTicks: number;
}

/** A premade world as a demo world: no goal, and a tick limit past the run's end. */
function demoLevel(level: LevelConfig, runTicks: number): LevelConfig {
  const { goal: _goal, ...rest } = level;
  return { ...rest, maxTicks: runTicks + 10 };
}

function premadeLevel(id: string): () => LevelConfig {
  const p = premadeById(id);
  if (!p) throw new Error(`demo: no premade ${id}`);
  return p.make;
}

/** "SG" in a 5 x 7 pixel font, one column apart, rows top to bottom. */
const LOGO = [
  ".####..###.",
  "#.....#...#",
  "#.....#....",
  ".###..#.###",
  "....#.#...#",
  "....#.#...#",
  "####...###.",
];

/** The light show's world: a block of drones (the logo with a margin) on a field one cell bigger all round. */
export function lightshowLevel(runTicks: number): LevelConfig {
  const margin = 1;
  const cols = LOGO[0]!.length + 2 * margin;
  const rows = LOGO.length + 2 * margin;
  const left = 1;
  const bottom = 1;
  // plan().picture[row][col], row 0 at the block's bottom (y grows away from the bottom row).
  const picture: number[][] = [];
  for (let r = 0; r < rows; r++) {
    const line = LOGO[rows - 1 - r - margin];
    picture.push(Array.from({ length: cols }, (_, c) => (line?.[c - margin] === "#" ? 1 : 0)));
  }
  const cells: Cell[] = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) cells.push({ x: left + x, y: bottom + y });
  return {
    name: "Light show",
    width: cols + 2,
    height: rows + 2,
    droneCount: cells.length,
    spawn: { mode: "fixed", cells },
    comm: { range: 2, latency: 1 },
    moveMode: "4way",
    vm: DEFAULT_VM_LIMITS,
    onError: "end",
    maxTicks: runTicks + 10,
    plan: { picture, left, bottom, cols, rows },
  };
}

/** The carousel's world: a square block of drones (`side` even, so every ring has a hole-free loop) in a field `pad` bigger all round. */
export function carouselLevel(runTicks: number, side = 10, pad = 2): LevelConfig {
  const cells: Cell[] = [];
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) cells.push({ x: pad + x, y: pad + y });
  return {
    name: "Carousel",
    width: side + 2 * pad,
    height: side + 2 * pad,
    droneCount: cells.length,
    spawn: { mode: "fixed", cells },
    comm: { range: 2, latency: 1 },
    moveMode: "4way",
    vm: DEFAULT_VM_LIMITS,
    onError: "end",
    maxTicks: runTicks + 10,
    plan: { left: pad, bottom: pad, side },
  };
}

/** The firefly script with another colour between flashes (it declares `const IDLE = [r, g, b];`). */
export function fireflyWithIdle(source: string, rgb: readonly [number, number, number]): string {
  const re = /^const IDLE = \[\d+, \d+, \d+\];/m;
  if (!re.test(source)) throw new Error("firefly.js: no `const IDLE = [r, g, b];` line to replace");
  return source.replace(re, `const IDLE = [${rgb.join(", ")}];`);
}

/** Firefly's colour between flashes in the demo (a dim teal: the premade's near-black is lost on a phone, violet sinks into the floor). */
export const DEMO_FIREFLY_IDLE = [30, 105, 125] as const;

const scene = (s: Omit<DemoScene, "level"> & { base: (runTicks: number) => LevelConfig }): DemoScene => ({
  id: s.id,
  title: s.title,
  caption: s.caption,
  source: s.source,
  tps: s.tps,
  runTicks: s.runTicks,
  level: () => s.base(s.runTicks),
});

/** The loop, in order. */
export const DEMO_SCENES: readonly DemoScene[] = [
  scene({
    id: "lightshow",
    title: "Light show",
    caption: "No moves, no radio. Each drone knows its pixel and counts ticks.",
    source: lightshowJs,
    tps: 10,
    runTicks: 480,
    base: lightshowLevel,
  }),
  scene({
    id: "gather",
    title: "Gather",
    caption: "Scattered drones find each other and pack into one cluster.",
    source: EXAMPLE_SCRIPTS.gather!,
    tps: 10,
    runTicks: 250,
    base: (n) => demoLevel(gatherLevel(40, { width: 26, height: 20 }), n), // the premade's world, denser to read on a phone
  }),
  scene({
    id: "carousel",
    title: "Carousel",
    caption: "Rings of drones circle the middle, each against its neighbours.",
    source: carouselJs,
    tps: 6,
    runTicks: 480,
    base: (n) => carouselLevel(n),
  }),
  scene({
    id: "firefly",
    title: "Firefly",
    caption: "Random blinking drifts into one shared beat. Nobody leads.",
    source: fireflyWithIdle(EXAMPLE_SCRIPTS.firefly!, DEMO_FIREFLY_IDLE),
    tps: 12,
    runTicks: 720,
    base: (n) => demoLevel(fireflyLevel(40), n), // the premade's world, 40 drones
  }),
  scene({
    id: "walls",
    title: "Walls",
    caption: "Two groups split by a wall find the gap and meet in the middle.",
    source: EXAMPLE_SCRIPTS.walls!,
    tps: 8,
    runTicks: 120,
    base: (n) => demoLevel(premadeLevel("walls")(), n),
  }),
];
