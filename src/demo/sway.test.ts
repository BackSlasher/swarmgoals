import { describe, expect, it } from "vitest";
import { CameraSway } from "./sway";

const opts = { amplitude: 0.3, periodMs: 40_000, idleMs: 5000, blendMs: 2000 };

describe("demo camera sway", () => {
  it("sways on its own: a sine of the time it has run", () => {
    const s = new CameraSway(opts);
    const f0 = s.frame(0, 0)!;
    expect(f0).toEqual({ yaw: 0, blend: 1, resumed: false });
    const f = s.frame(10_000, 10_000)!;
    expect(f.yaw).toBeCloseTo(0.3); // a quarter period
    expect(f.blend).toBe(1);
  });

  it("gives way while a finger is down, and for the idle time after the last touch", () => {
    const s = new CameraSway(opts);
    s.frame(1000, 1000);
    s.pointerDown(2000);
    expect(s.frame(2000, 33)).toBeNull();
    expect(s.frame(60_000, 33)).toBeNull(); // held a long time: still the player's
    s.pointerUp(60_000);
    expect(s.interacting(64_999)).toBe(true);
    expect(s.frame(64_999, 33)).toBeNull();
    const back = s.frame(65_000, 33)!;
    expect(back.resumed).toBe(true);
    expect(back.blend).toBe(0); // starts where the player left the camera
    const mid = s.frame(66_000, 33)!;
    expect(mid.resumed).toBe(false);
    expect(mid.blend).toBeCloseTo(0.5);
    expect(s.frame(67_000, 33)!.blend).toBe(1);
  });

  it("resumes from the angle it had reached (sway time stops while the player has the camera)", () => {
    const s = new CameraSway(opts);
    s.frame(5000, 5000);
    const before = s.frame(5033, 33)!.yaw;
    s.input(5033); // a wheel or a drag
    expect(s.frame(9000, 33)).toBeNull();
    const after = s.frame(10_033, 33)!.yaw;
    expect(after).toBeGreaterThan(before);
    expect(after - before).toBeLessThan(0.01);
  });

  it("two fingers: the sway waits until both are up; a scene change hands it back at once", () => {
    const s = new CameraSway(opts);
    s.pointerDown(0);
    s.pointerDown(10);
    s.pointerUp(20);
    expect(s.frame(30_000, 33)).toBeNull();
    s.reset();
    const f = s.frame(30_033, 33)!;
    expect(f.blend).toBe(1);
    expect(f.resumed).toBe(false);
  });
});
