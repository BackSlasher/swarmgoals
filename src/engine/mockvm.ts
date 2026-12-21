// A DroneRuntime whose "scripts" are TypeScript functions. Used for tests and
// benchmarks that need drone behaviour without a VM.
//
// Source strings select a program: "mock:<name>" (see MOCK_PROGRAMS).

import type {
  DroneVM,
  DroneVMOptions,
  HostBridge,
  LoadResult,
  DroneRuntime,
  DroneValue,
  Neighbor,
  StepResult,
} from "./vm";
import { HostError } from "./vm";
import type { SenseEntry } from "./types";
import { Xoshiro128ss } from "./prng";

/** Mirror of the drone API, bound to one drone. */
export interface MockApi {
  id(): number;
  pos(): [number, number];
  move(dx: number, dy: number): void;
  stop(): void;
  neighbors(): Neighbor[];
  sense(): SenseEntry[];
  /** route(x, y, avoid) as [x, y] pairs: the steps only. */
  route(x: number, y: number, avoid?: readonly (readonly [number, number])[]): [number, number][];
  lift(): void;
  drop(): void;
  carrying(): string | null;
  broadcast(key: string, value: DroneValue): void;
  light(r: number, g: number, b: number): void;
  status(label: string): void;
  log(...args: unknown[]): void;
  /** () -> [0,1); (m) -> [1,m]; (m, n) -> [m,n]. */
  random(m?: number, n?: number): number;
}

/** Inspectable "globals" of a mock program. */
export type MockGlobals = { [name: string]: DroneValue };

export interface MockProgram {
  init?(api: MockApi, g: MockGlobals): void;
  step(api: MockApi, g: MockGlobals): void;
}

/** Throw from a mock program to simulate running out of instruction budget. */
export class MockBudgetExceeded extends Error {}
/** Throw from a mock program to simulate hitting the memory cap. */
export class MockOutOfMemory extends Error {}

export const MOCK_PREFIX = "mock:";

class MockDroneVM implements DroneVM {
  private program: MockProgram | null = null;
  private readonly globals: MockGlobals = {};
  private readonly api: MockApi;
  private dead = false;
  private disposed = false;

  constructor(
    private readonly opts: DroneVMOptions,
    private readonly programs: Readonly<Record<string, MockProgram>>,
  ) {
    const host: HostBridge = opts.host;
    const i = opts.drone;
    const rng = Xoshiro128ss.fromSeed(opts.seed);
    this.api = {
      id: () => host.id(i),
      pos: () => host.pos(i),
      move: (dx, dy) => host.move(i, dx, dy),
      stop: () => host.stop(i),
      neighbors: () => host.neighbors(i),
      sense: () => host.sense(i),
      route: (x, y, avoid = []) => host.route(i, x, y, avoid.flat()).steps,
      lift: () => host.lift(i),
      drop: () => host.drop(i),
      carrying: () => host.carrying(i),
      broadcast: (k, v) => host.broadcast(i, k, v),
      light: (r, g, b) => host.light(i, r, g, b),
      status: (s) => host.status(i, s),
      log: (...args) => host.log(i, args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join("\t")),
      random: (m, n) => {
        if (m === undefined) return rng.nextFloat();
        if (n === undefined) return rng.range(1, m);
        return rng.range(m, n);
      },
    };
  }

  loadPlan(): void {} // plan() is not available to mock programs

  load(source: string, chunkName: string): LoadResult {
    const name = source.trim().startsWith(MOCK_PREFIX) ? source.trim().slice(MOCK_PREFIX.length) : null;
    const program = name !== null ? this.programs[name] : undefined;
    if (!program) {
      return { ok: false, error: { message: `${chunkName}: mock runtime cannot run "${source.slice(0, 40)}" (expected "${MOCK_PREFIX}<name>")`, line: null } };
    }
    this.program = program;
    try {
      program.init?.(this.api, this.globals);
    } catch (e) {
      return { ok: false, error: { message: `${chunkName}: init: ${(e as Error).message}`, line: null } };
    }
    return { ok: true };
  }

  step(): StepResult {
    if (this.dead || this.disposed || !this.program) return { status: "dead" };
    try {
      this.program.step(this.api, this.globals);
      return { status: "ok", instructions: 0 };
    } catch (e) {
      if (e instanceof MockBudgetExceeded) {
        return this.opts.limits.budgetMode === "yield"
          ? { status: "suspended", instructions: this.opts.limits.instructionBudget, line: null }
          : { status: "budget", instructions: this.opts.limits.instructionBudget, line: null };
      }
      if (e instanceof MockOutOfMemory) {
        this.dead = true;
        return { status: "memory", instructions: 0, error: { message: "not enough memory", line: null } };
      }
      const msg = e instanceof HostError || e instanceof Error ? e.message : String(e);
      return { status: "error", instructions: 0, error: { message: `mock: ${msg}`, line: null } };
    }
  }

  setLinePause(_on: boolean): void {}

  inspectGlobals(): { [name: string]: DroneValue } {
    return structuredClone(this.globals);
  }

  memoryUsed(): number {
    return 0;
  }

  dispose(): void {
    this.disposed = true;
  }
}

export class MockRuntime implements DroneRuntime {
  constructor(private readonly programs: Readonly<Record<string, MockProgram>>) {}
  createDroneVM(opts: DroneVMOptions): DroneVM {
    return new MockDroneVM(opts, this.programs);
  }
}
