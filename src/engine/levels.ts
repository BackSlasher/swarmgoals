// Demo levels for the spike.

import type { LevelConfig } from "./types";
import type { VMLimits } from "../vm/types";

export const DEFAULT_VM_LIMITS: VMLimits = { instructionBudget: 100_000, budgetMode: "abort", memoryCap: 1 << 20 };

/** Scattered drones should gather into a compact cluster without colliding. */
export function gatherLevel(droneCount = 20, size?: { width: number; height: number }): LevelConfig {
  const width = size?.width ?? 40;
  const height = size?.height ?? 30;
  // Spawn zone sized for ~15% density so the swarm starts (mostly) connected.
  const side = Math.max(4, Math.ceil(Math.sqrt(droneCount / 0.15)));
  const zw = Math.min(width, side);
  const zh = Math.min(height, side);
  return {
    name: "Gather",
    width,
    height,
    droneCount,
    spawn: {
      mode: "random_in_zone",
      zones: [{ x: Math.floor((width - zw) / 2), y: Math.floor((height - zh) / 2), w: zw, h: zh }],
      connected: true,
    },
    comm: { range: 4, latency: 1 },
    moveMode: "4way",
    vm: DEFAULT_VM_LIMITS,
    onError: "end", // errors and memory deaths end the run (docs/design.md, "Robot deaths")
    maxTicks: 2000,
    goal: { predicate: { type: "cluster", size: Math.ceil(Math.sqrt(1.5 * droneCount)) + 2 }, holdTicks: 20 },
  };
}

/** Stationary drones blinking at random phases should synchronise. */
export function fireflyLevel(droneCount = 20): LevelConfig {
  return {
    name: "Firefly",
    width: 24,
    height: 18,
    droneCount,
    spawn: { mode: "random_in_zone", zones: [{ x: 4, y: 3, w: 16, h: 12 }], connected: true },
    comm: { range: 4, latency: 1 },
    moveMode: "4way",
    vm: DEFAULT_VM_LIMITS,
    onError: "end", // errors and memory deaths end the run (docs/design.md, "Robot deaths")
    maxTicks: 3000,
    goal: { predicate: { type: "ledUniform" }, holdTicks: 72 },
  };
}

/** A sandbox level with some walls, for crash / error demos. */
export function sandboxLevel(droneCount = 20): LevelConfig {
  return {
    name: "Sandbox",
    width: 30,
    height: 20,
    walls: [
      { x: 14, y: 0, w: 2, h: 6 },
      { x: 14, y: 14, w: 2, h: 6 },
    ],
    droneCount,
    spawn: { mode: "random_in_zone", zones: [{ x: 2, y: 2, w: 10, h: 16 }, { x: 18, y: 2, w: 10, h: 16 }] },
    comm: { range: 3, latency: 1 },
    moveMode: "4way",
    vm: DEFAULT_VM_LIMITS,
    onError: "end", // errors and memory deaths end the run (docs/design.md, "Robot deaths")
    maxTicks: 1000,
  };
}
