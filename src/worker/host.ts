// The simulation host: owns the World, runs the fixed-timestep loop and speaks
// the protocol. Clock, timers and posting are injected, so it runs (and is
// tested) in Node as well as in the worker. Wall-clock time only paces how many
// ticks run per second; it never reaches the simulation.

import { hex32 } from "../engine/hash";
import { World } from "../engine/world";
import { verifySolution } from "../verify/verify";
import type { LuaRuntime } from "../vm/types";
import { type FromWorker, type FromWorkerBody, fromWorker, PROTOCOL_VERSION, type RunState, type RuntimeKind, type ToWorker } from "./protocol";

export interface HostEnv {
  post(msg: FromWorker): void;
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  createRuntime(kind: RuntimeKind): Promise<LuaRuntime>;
}

/** Minimum ms between snapshots while running (about one animation frame). */
export const SNAPSHOT_INTERVAL_MS = 16;
/** Max ms of simulation work per loop slice, so messages stay responsive. */
const SLICE_MS = 12;
const INSPECT_INTERVAL_MS = 200;
export const MAX_TPS = 10_000;

type LoadMsg = Extract<ToWorker, { type: "load" }>;

export class SimHost {
  private world: World | null = null;
  private lastLoad: LoadMsg | null = null;
  private runtimeKind: RuntimeKind = "mock";
  private state: RunState = "idle";
  private tps = 10;
  private inspectId: number | null = null;

  private timer: unknown = null;
  private anchorTime = 0;
  private anchorTicks = 0; // ticks run since anchorTime
  private lastSnapshotAt = -Infinity;
  private lastInspectAt = -Infinity;
  private dirty = false;
  private loadSeq = 0;

  constructor(private readonly env: HostEnv) {}

  /** Entry point for every incoming message. */
  async handle(msg: ToWorker): Promise<void> {
    if (!msg || typeof msg !== "object" || msg.v !== PROTOCOL_VERSION) {
      this.send({ type: "error", message: `protocol version mismatch (worker speaks v${PROTOCOL_VERSION})` });
      return;
    }
    try {
      switch (msg.type) {
        case "load":
          await this.load(msg);
          break;
        case "reset":
          if (this.lastLoad) await this.load(this.lastLoad);
          break;
        case "run":
          this.run();
          break;
        case "pause":
          this.pause();
          break;
        case "step":
          this.stepOnce();
          break;
        case "setSpeed":
          this.setSpeed(msg.ticksPerSecond);
          break;
        case "inspect":
          this.inspectId = msg.droneId;
          this.sendInspect();
          break;
        case "verify":
          await this.verify(msg);
          break;
        default:
          this.send({ type: "error", message: `unknown message ${(msg as { type: string }).type}` });
      }
    } catch (e) {
      this.send({ type: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }

  /** Headless verification on a fresh World per seed; never touches the live world. */
  private async verify(msg: Extract<ToWorker, { type: "verify" }>): Promise<void> {
    const runtime = await this.env.createRuntime("lua");
    const total = msg.seeds.length;
    const report = verifySolution({
      level: msg.level,
      source: msg.source,
      seeds: msg.seeds,
      runtime,
      onSeed: (result, index) => this.send({ type: "verifyProgress", requestId: msg.requestId, index, total, result }),
    });
    this.send({ type: "verifyResult", requestId: msg.requestId, report });
  }

  private send(body: FromWorkerBody): void {
    this.env.post(fromWorker(body));
  }

  private async load(msg: LoadMsg): Promise<void> {
    const seq = ++this.loadSeq;
    this.stopTimer();
    this.state = "idle";
    const runtime = await this.env.createRuntime(msg.runtime);
    if (seq !== this.loadSeq) return; // superseded by a newer load
    this.world?.dispose();
    this.world = null;
    this.lastLoad = msg;
    this.runtimeKind = msg.runtime;
    this.world = new World({ level: msg.level, seed: msg.seed, runtime, source: msg.source });
    this.send({ type: "ready", runtime: this.runtimeKind, droneCount: this.world.droneCount, seed: this.world.seed, loadErrors: this.world.loadErrors() });
    this.sendSnapshot();
    this.sendInspect();
  }

  private run(): void {
    if (!this.world) return this.send({ type: "error", message: "nothing loaded" });
    if (this.world.outcome) return this.send({ type: "error", message: "the run has ended; reset to run again" });
    if (this.state === "running") return;
    this.state = "running";
    this.anchorTime = this.env.now();
    this.anchorTicks = 0;
    this.sendSnapshot();
    this.schedule(0);
  }

  private pause(): void {
    if (this.state !== "running") return;
    this.stopTimer();
    this.state = "paused";
    this.sendSnapshot();
  }

  private stepOnce(): void {
    if (!this.world) return;
    if (this.state === "running") this.pause();
    if (this.world.outcome) return;
    this.world.step();
    if (this.state === "idle") this.state = "paused";
    this.afterTicks(true);
  }

  private setSpeed(tps: number): void {
    if (!Number.isFinite(tps) || tps <= 0) return this.send({ type: "error", message: `bad speed ${tps}` });
    this.tps = Math.min(MAX_TPS, tps);
    // Re-anchor so the new pace applies from now, without a burst of catch-up ticks.
    this.anchorTime = this.env.now();
    this.anchorTicks = 0;
    if (this.state === "running") {
      this.stopTimer();
      this.schedule(0);
    }
  }

  private stopTimer(): void {
    if (this.timer !== null) this.env.clearTimer(this.timer);
    this.timer = null;
  }

  private schedule(ms: number): void {
    this.stopTimer();
    this.timer = this.env.setTimer(() => this.pump(), Math.max(0, ms));
  }

  /** One loop slice: run the ticks that are due (bounded), maybe snapshot, reschedule. */
  private pump(): void {
    this.timer = null;
    const world = this.world;
    if (this.state !== "running" || !world) return;
    const interval = 1000 / this.tps;
    const start = this.env.now();
    let due = Math.floor((start - this.anchorTime) / interval) - this.anchorTicks;
    while (due > 0 && !world.outcome) {
      world.step();
      this.anchorTicks++;
      due--;
      this.dirty = true;
      if (this.env.now() - start >= SLICE_MS) break;
    }
    if (due > 0 && !world.outcome) {
      // Can't keep up: drop the backlog instead of spiralling.
      this.anchorTime = this.env.now();
      this.anchorTicks = 0;
    }
    if (world.outcome) {
      this.afterTicks(true);
      return;
    }
    const now = this.env.now();
    if (this.dirty && now - this.lastSnapshotAt >= SNAPSHOT_INTERVAL_MS) this.afterTicks(false);
    const nextTick = this.anchorTime + (this.anchorTicks + 1) * interval;
    let wait = nextTick - now;
    if (this.dirty) wait = Math.min(wait, this.lastSnapshotAt + SNAPSHOT_INTERVAL_MS - now);
    this.schedule(Math.min(wait, 250));
  }

  /** Publish state after ticks ran. `force` bypasses throttling (step, end of run). */
  private afterTicks(force: boolean): void {
    const world = this.world;
    if (!world) return;
    if (world.outcome && this.state !== "ended") {
      this.stopTimer();
      this.state = "ended";
      this.sendSnapshot();
      this.send({ type: "runEnded", outcome: world.outcome });
      this.sendInspect();
      return;
    }
    this.sendSnapshot();
    const now = this.env.now();
    if (force || now - this.lastInspectAt >= INSPECT_INTERVAL_MS) this.sendInspect();
  }

  private sendSnapshot(): void {
    const world = this.world;
    if (!world) return;
    this.dirty = false;
    this.lastSnapshotAt = this.env.now();
    this.send({ type: "snapshot", snapshot: world.snapshot(), state: this.state, ticksPerSecond: this.tps, hash: hex32(world.hashState()) });
  }

  private sendInspect(): void {
    if (this.inspectId === null || !this.world) return;
    this.lastInspectAt = this.env.now();
    this.send({ type: "inspectResult", drone: this.world.inspect(this.inspectId) });
  }
}
