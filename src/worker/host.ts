// The simulation host: owns the World, runs the fixed-timestep loop and speaks
// the protocol. Clock, timers and posting are injected, so it runs (and is
// tested) in Node as well as in the worker. Wall-clock time only paces how many
// ticks run per second; it never reaches the simulation.

import { hex32 } from "../engine/hash";
import { World, type WorldCheckpoint } from "../engine/world";
import { applyTestCase } from "../engine/testcase";
import { type Breakpoint, normalizeBreakpoints } from "../engine/breakpoints";
import { verifySolution } from "../verify/verify";
import type { DroneRuntime } from "../engine/vm";
import type { PauseInfo } from "../engine/types";
import type { StepMode } from "../engine/vm";
import { type DebugAction, type FromWorker, type FromWorkerBody, fromWorker, PROTOCOL_VERSION, type RunState, type RuntimeKind, type ToWorker } from "./protocol";

export interface HostEnv {
  post(msg: FromWorker): void;
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  createRuntime(kind: RuntimeKind): Promise<DroneRuntime>;
}

/** Minimum ms between snapshots while running (about one animation frame). */
export const SNAPSHOT_INTERVAL_MS = 16;
/** Max ms of simulation work per loop slice, so messages stay responsive. */
const SLICE_MS = 12;
const INSPECT_INTERVAL_MS = 200;
export const MAX_TPS = 10_000;
/** Rewind checkpoints: first interval in ticks, and the memory budget. When the
 *  checkpoints outgrow the budget, every other one is dropped and the interval doubles. */
export const CHECKPOINT_INTERVAL = 25;
export const CHECKPOINT_BUDGET_BYTES = 192 * 1024 * 1024;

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
  private breakpoints: Breakpoint[] = [];
  private watches: string[] = [];
  /** Load errors the UI has been told about ("ready", then "setupErrors"). */
  private loadErrorsSent = 0;
  /** Rewind checkpoints of the current world, ascending by tick (runtimes with snapshot() only). */
  private checkpoints: WorldCheckpoint[] = [];
  private checkpointInterval = CHECKPOINT_INTERVAL;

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
        case "setBreakpoints":
          this.setBreakpoints(msg.lines);
          break;
        case "debug":
          this.debug(msg.action, msg.droneId ?? null);
          break;
        case "rewind":
          await this.rewind(msg.tick);
          break;
        case "eval":
          this.send({ type: "evalResult", requestId: msg.requestId, droneId: msg.droneId, expr: msg.expr, result: this.world ? this.world.evaluate(msg.droneId, msg.expr) : { ok: false, error: "nothing loaded" } });
          break;
        case "setWatches":
          this.watches = msg.exprs.filter((x) => typeof x === "string").slice(0, 32);
          this.sendInspect();
          break;
        default:
          this.send({ type: "error", message: `unknown message ${(msg as { type: string }).type}` });
      }
    } catch (e) {
      this.send({ type: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }

  /** Headless verification on a fresh World per test case; never touches the live world. */
  private async verify(msg: Extract<ToWorker, { type: "verify" }>): Promise<void> {
    const runtime = await this.env.createRuntime(msg.runtime ?? "js");
    const total = msg.tests.length;
    const report = verifySolution({
      level: msg.level,
      source: msg.source,
      tests: msg.tests,
      runtime,
      onTest: (result, index) => this.send({ type: "verifyProgress", requestId: msg.requestId, index, total, result }),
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
    // Setup (every drone's top-level code) runs now, through the debugger: a
    // breakpoint in it leaves the reset paused there.
    const world = (this.world = new World({ ...applyTestCase(msg.level, msg.test), runtime, source: msg.source, deferSetup: true }));
    world.setBreakpoints(this.breakpoints);
    const pause = world.runSetup();
    this.resetCheckpoints(); // the tick-0 checkpoint: now, or when setup finishes
    const loadErrors = world.loadErrors();
    this.loadErrorsSent = loadErrors.length;
    this.send({ type: "ready", runtime: this.runtimeKind, droneCount: world.droneCount, test: msg.test.name, loadErrors });
    if (pause) return this.onBreak(pause);
    this.sendSnapshot();
    this.sendInspect();
  }

  private run(): void {
    if (!this.world) return this.send({ type: "error", message: "nothing loaded" });
    if (this.world.outcome) return this.send({ type: "error", message: "the run has ended; reset to run again" });
    if (this.state === "running") return;
    if (this.state === "break") return this.debug("continue", null);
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
    // One tick (or the rest of the paused one). Breakpoints still apply.
    const r = this.world.midTick ? this.world.resume("none") : this.world.advance();
    if (r.kind === "paused") return this.onBreak(r.pause);
    this.state = "paused";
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
    try {
      while (due > 0 && !world.outcome) {
        const r = world.advance();
        if (r.kind === "paused") return this.onBreak(r.pause);
        this.anchorTicks++;
        due--;
        this.dirty = true;
        if (this.env.now() - start >= SLICE_MS) break;
      }
    } catch (e) {
      // An engine bug (EngineInvariantError, say) out of the timer: stop and say so, loudly.
      this.state = "paused";
      this.send({ type: "error", message: e instanceof Error ? e.message : String(e) });
      return;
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

  // ---------------------------------------------------------------- debugger (M2)

  private setBreakpoints(bps: Breakpoint[]): void {
    this.breakpoints = normalizeBreakpoints(bps);
    this.world?.setBreakpoints(this.breakpoints);
  }

  /** A drone paused mid-tick: stop the loop and wait for a debug command. */
  private onBreak(pause: PauseInfo): void {
    this.stopTimer();
    this.state = "break";
    this.sendSnapshot();
    this.send({ type: "debugPaused", pause });
    this.inspectId = pause.droneId;
    this.sendInspect();
  }

  private debug(action: DebugAction, droneId: number | null): void {
    const world = this.world;
    if (!world) return this.send({ type: "error", message: "nothing loaded" });
    if (world.outcome) return this.send({ type: "error", message: "the run has ended; reset or rewind first" });
    this.stopTimer();
    if (action === "continue") {
      if (!world.midTick) {
        this.state = "paused";
        return this.run();
      }
      const r = world.resume("none");
      if (r.kind === "paused") return this.onBreak(r.pause);
      if (world.outcome) return this.afterTicks(true);
      this.state = "paused";
      return this.run();
    }
    const mode: StepMode = action === "stepInto" ? "into" : action === "stepOver" ? "over" : "out";
    let r = world.resume(mode, droneId ?? this.inspectId ?? undefined);
    // The stepped drone left step(): it pauses at its first line next tick.
    for (let k = 0; r.kind === "tick" && !r.outcome && world.following && k < 2; k++) r = world.advance();
    if (r.kind === "paused") return this.onBreak(r.pause);
    this.state = "paused";
    this.afterTicks(true);
  }

  /** Rewind (or fast-forward) to the state after `target` ticks. With checkpoints
   *  (a runtime with snapshot()/restore(), as JsRuntime has): restore the latest
   *  one at or before `target` and re-simulate the rest. Without (the mock
   *  runtime): rebuild the world and re-simulate from tick 0.
   *  Forward targets reachable from the current state just run on. */
  private async rewind(target: number): Promise<void> {
    const load = this.lastLoad;
    let world = this.world;
    if (!load || !world) return this.send({ type: "error", message: "nothing loaded" });
    this.stopTimer();
    const fromTick = world.tick;
    target = Math.max(0, Math.floor(Number.isFinite(target) ? target : 0));
    const start = this.env.now();
    let checkpointTick: number | null = null;
    const canRunOn = !world.midTick && world.tick <= target;
    const cp = this.checkpoints.filter((c) => c.tick <= target).at(-1);
    if (cp && !(canRunOn && world.tick >= cp.tick)) {
      world.restore(cp);
      checkpointTick = cp.tick;
    } else if (!canRunOn) {
      const seq = this.loadSeq;
      const runtime = await this.env.createRuntime(load.runtime);
      if (seq !== this.loadSeq) return;
      world.dispose();
      world = this.world = new World({ ...applyTestCase(load.level, load.test), runtime, source: load.source });
      this.resetCheckpoints();
      checkpointTick = 0;
    }
    // Re-simulate without breakpoints: they would only pause and resume.
    world.setBreakpoints([]);
    // The state after `target` ticks is after setup, even for target 0.
    world.finishSetup();
    const ticksBefore = world.tick;
    while (world.tick < target && !world.outcome) world.step();
    const resimulated = world.tick - ticksBefore;
    world.setBreakpoints(this.breakpoints);
    const ms = this.env.now() - start;
    this.state = world.outcome ? "ended" : world.tick === 0 ? "idle" : "paused";
    this.sendSnapshot();
    this.send({ type: "rewound", tick: world.tick, fromTick, resimulated, ms, checkpointTick, checkpoints: this.checkpoints.length });
    this.sendInspect();
  }

  private resetCheckpoints(): void {
    this.checkpoints = [];
    this.checkpointInterval = CHECKPOINT_INTERVAL;
    const world = this.world;
    if (!world?.canCheckpoint) return;
    world.onTickEnd = () => this.maybeCheckpoint();
    this.maybeCheckpoint(); // tick 0
  }

  private maybeCheckpoint(): void {
    const world = this.world;
    if (!world || world.midTick || world.tick % this.checkpointInterval !== 0) return;
    const t = world.tick;
    const cps = this.checkpoints;
    let i = cps.length;
    while (i > 0 && cps[i - 1]!.tick > t) i--;
    if (i > 0 && cps[i - 1]!.tick === t) return; // already have it (re-simulating after a rewind)
    const cp = world.checkpoint();
    if (!cp) return;
    cps.splice(i, 0, cp);
    let bytes = cps.reduce((n, c) => n + c.byteLength, 0);
    while (bytes > CHECKPOINT_BUDGET_BYTES && cps.length > 1) {
      this.checkpointInterval *= 2;
      this.checkpoints = cps.filter((c) => c.tick % this.checkpointInterval === 0);
      cps.length = 0;
      cps.push(...this.checkpoints);
      this.checkpoints = cps;
      bytes = cps.reduce((n, c) => n + c.byteLength, 0);
    }
  }

  private sendSnapshot(): void {
    const world = this.world;
    if (!world) return;
    if (world.setupDone) {
      const errs = world.loadErrors();
      if (errs.length > this.loadErrorsSent) {
        this.loadErrorsSent = errs.length;
        this.send({ type: "setupErrors", loadErrors: errs });
      }
    }
    this.dirty = false;
    this.lastSnapshotAt = this.env.now();
    this.send({ type: "snapshot", snapshot: world.snapshot(), state: this.state, ticksPerSecond: this.tps, hash: hex32(world.hashState()) });
  }

  private sendInspect(): void {
    if (this.inspectId === null || !this.world) return;
    this.lastInspectAt = this.env.now();
    const d = this.world.inspect(this.inspectId);
    if (d?.paused && this.watches.length) d.watches = this.watches.map((expr) => ({ expr, result: this.world!.evaluate(d.id, expr) }));
    this.send({ type: "inspectResult", drone: d });
  }
}
