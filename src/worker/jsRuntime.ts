// The drone JS runtime (src/jsvm/) as the app, verify and tests use it.
//
// Ids are 0-based everywhere: the engine numbers drones 0..n-1 and id(),
// neighbour ids and plan rows all agree, so plan()[id()] is a drone's own row.
// The VM passes host ids through unchanged.

import { JsRuntime } from "../jsvm/vm";
import type { DroneRuntime } from "../engine/vm";

/** A fresh JS runtime (one per world). */
export function createJsRuntime(): DroneRuntime {
  return new JsRuntime();
}
