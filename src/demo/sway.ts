// Demo mode's camera: a slow automatic sway that gives way to the player.
// While a finger (or the mouse) is on the field, and for IDLE_MS after the
// last touch, the player's camera controls own the view and frame() returns
// null. Then the sway takes over again, easing from wherever the player left
// the camera (blend 0 to 1 over BLEND_MS) and carrying on from the angle it
// had reached. Pure: the caller passes the time in.

export interface SwayOptions {
  /** Radians each way. */
  amplitude: number;
  /** One full swing, ms. */
  periodMs: number;
  /** Quiet time after the last touch before the sway comes back, ms. */
  idleMs: number;
  /** How long the way back takes, ms. */
  blendMs: number;
}

export interface SwayFrame {
  yaw: number;
  /** 0: still where the player left the camera; 1: fully on the sway. Eased. */
  blend: number;
  /** True on the first frame after the player let go (capture the camera's pose now). */
  resumed: boolean;
}

export const IDLE_MS = 5000;
export const BLEND_MS = 2000;

const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

export class CameraSway {
  /** Sway time: advances only while the sway runs, so it resumes where it was. */
  private t = 0;
  private held = 0;
  private lastInput = -Infinity;
  private auto = true;

  constructor(readonly opts: SwayOptions) {}

  /** A pointer went down on the field. */
  pointerDown(now: number): void {
    this.held++;
    this.lastInput = now;
  }

  /** A pointer went up (or was cancelled). */
  pointerUp(now: number): void {
    this.held = Math.max(0, this.held - 1);
    this.lastInput = now;
  }

  /** Any other input that moves the camera (a drag, the wheel). */
  input(now: number): void {
    this.lastInput = now;
  }

  /** The player has the camera now. */
  interacting(now: number): boolean {
    return this.held > 0 || now - this.lastInput < this.opts.idleMs;
  }

  /** A new scene: the camera was reset to home, the sway owns it again at once. */
  reset(): void {
    this.held = 0;
    this.lastInput = -Infinity;
    this.auto = true;
  }

  /** The sway for this frame (dt: ms since the last one), or null while the player has the camera. */
  frame(now: number, dt: number): SwayFrame | null {
    if (this.interacting(now)) {
      this.auto = false;
      return null;
    }
    const resumed = !this.auto;
    this.auto = true;
    this.t += dt;
    const { amplitude, periodMs, idleMs, blendMs } = this.opts;
    const since = now - (this.lastInput + idleMs);
    return { yaw: amplitude * Math.sin((2 * Math.PI * this.t) / periodMs), blend: Number.isFinite(since) ? ease(since / blendMs) : 1, resumed };
  }
}
