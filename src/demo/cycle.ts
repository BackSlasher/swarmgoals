// The demo loop's clock: shows scene 0, 1, ... n-1, 0, ... each for `periodMs`,
// forever. Pausing (the tab is hidden) keeps the time left on the current
// scene. Timers and the clock are injected (tests use fake timers).

export interface CycleClock {
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

const browserClock: CycleClock = {
  now: () => Date.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

/** Default time on each scene. */
export const SCENE_MS = 60_000;
/** Shortest period accepted from the `?demoCycle=` test hook. */
export const MIN_SCENE_MS = 1_000;

/** The scene period: `?demoCycle=<ms>` (tests, at least MIN_SCENE_MS), else SCENE_MS. */
export function scenePeriod(search: string): number {
  const v = new URLSearchParams(search).get("demoCycle");
  return v !== null && /^\d+$/.test(v) ? Math.max(MIN_SCENE_MS, Number(v)) : SCENE_MS;
}

export class SceneCycle {
  /** The scene showing. */
  index = 0;
  private timer: unknown = null;
  private dueAt = 0;
  /** Time left on the current scene while paused; null when running (or stopped). */
  private left: number | null = null;
  private started = false;

  constructor(
    readonly count: number,
    readonly periodMs: number,
    private readonly show: (index: number) => void,
    private readonly clock: CycleClock = browserClock,
  ) {
    if (count < 1) throw new Error("SceneCycle: no scenes");
  }

  /** Show the first scene and start the clock (`paused`: show it, but leave the clock stopped until resume()). */
  start(paused = false): void {
    this.started = true;
    this.index = 0;
    this.show(0);
    if (paused) this.left = this.periodMs;
    else this.arm(this.periodMs);
  }

  /** Go to the next scene now (the clock starts over for it). */
  next(): void {
    this.step(1);
  }

  /** Go to the previous scene now (the clock starts over for it). */
  prev(): void {
    this.step(-1);
  }

  private step(by: number): void {
    if (!this.started) return;
    this.index = (((this.index + by) % this.count) + this.count) % this.count;
    this.show(this.index);
    if (this.left !== null) this.left = this.periodMs;
    else this.arm(this.periodMs);
  }

  get paused(): boolean {
    return this.left !== null;
  }

  /** Stop the clock, keeping the time left on this scene. */
  pause(): void {
    if (!this.started || this.left !== null) return;
    this.left = Math.max(0, this.dueAt - this.clock.now());
    this.disarm();
  }

  resume(): void {
    if (!this.started || this.left === null) return;
    const left = this.left;
    this.left = null;
    this.arm(left);
  }

  stop(): void {
    this.disarm();
    this.started = false;
    this.left = null;
  }

  private arm(ms: number): void {
    this.disarm();
    this.dueAt = this.clock.now() + ms;
    this.timer = this.clock.setTimer(() => {
      this.timer = null;
      this.next();
    }, ms);
  }

  private disarm(): void {
    if (this.timer !== null) this.clock.clearTimer(this.timer);
    this.timer = null;
  }
}
