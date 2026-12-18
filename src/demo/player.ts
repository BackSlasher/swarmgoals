// Runs one demo scene's world on the main thread (demo mode has no worker):
// one tick per call, and a fresh world with the next seed when a run is over
// (its runTicks are up, or it ended early, e.g. a crash, after a short hold).
// Only one World is alive at a time and each is disposed when replaced, so a
// scene can play for hours without growing.

import type { WorldSnapshot } from "../engine/types";
import { World } from "../engine/world";
import { createJsRuntime } from "../worker/jsRuntime";
import type { DemoScene } from "./scenes";

export class ScenePlayer {
  private world: World | null = null;
  /** Runs started so far (the next run's seed is seedBase + runs). */
  runs = 0;
  /** Ticks the current run has stepped. */
  private ticks = 0;
  /** Ticks left to hold an ended run's last frame before starting over. */
  private hold = 0;

  constructor(
    readonly scene: DemoScene,
    private readonly seedBase = 1,
  ) {}

  /** Start a fresh run (also the first). Returns its tick-0 snapshot. */
  restart(): WorldSnapshot {
    this.world?.dispose();
    const world = new World({ level: this.scene.level(), seed: (this.seedBase + this.runs) >>> 0, runtime: createJsRuntime(), source: this.scene.source });
    const errors = world.loadErrors();
    if (errors.length) {
      world.dispose();
      throw new Error(`demo scene ${this.scene.id}: ${errors[0]!.message}`);
    }
    this.world = world;
    this.runs++;
    this.ticks = 0;
    this.hold = 0;
    return world.snapshot();
  }

  /** Advance one tick (or hold, or start over); the snapshot to show. */
  tick(): WorldSnapshot {
    const world = this.world;
    if (!world) return this.restart();
    if (world.outcome || this.ticks >= this.scene.runTicks) {
      // Hold the last frame for about a second, then start over.
      if (this.hold === 0) this.hold = Math.max(1, Math.round(this.scene.tps));
      if (--this.hold === 0) return this.restart();
      return world.snapshot();
    }
    world.step();
    this.ticks++;
    return world.snapshot();
  }

  /** The current run's tick (0 before the first). */
  get tickCount(): number {
    return this.ticks;
  }

  dispose(): void {
    this.world?.dispose();
    this.world = null;
  }
}
