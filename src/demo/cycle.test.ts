import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MIN_SCENE_MS, SCENE_MS, SceneCycle, scenePeriod } from "./cycle";

describe("demo scene cycle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const make = (count = 3, period = 60_000) => {
    const shown: number[] = [];
    const c = new SceneCycle(count, period, (i) => shown.push(i));
    return { c, shown };
  };

  it("prev() wraps backwards and gives the scene a full period", () => {
    const { c, shown } = make(3);
    c.start();
    c.prev();
    c.prev();
    expect(shown).toEqual([0, 2, 1]);
    vi.advanceTimersByTime(59_999);
    expect(shown).toEqual([0, 2, 1]);
    vi.advanceTimersByTime(1);
    expect(shown).toEqual([0, 2, 1, 2]);
  });

  it("shows each scene for a period, in order, and loops forever", () => {
    const { c, shown } = make(3);
    c.start();
    expect(shown).toEqual([0]);
    vi.advanceTimersByTime(59_999);
    expect(shown).toEqual([0]);
    vi.advanceTimersByTime(1);
    expect(shown).toEqual([0, 1]);
    vi.advanceTimersByTime(60_000 * 5);
    expect(shown).toEqual([0, 1, 2, 0, 1, 2, 0]);
    expect(c.index).toBe(0);
    // hours later: still one timer, still cycling
    vi.advanceTimersByTime(60_000 * 60 * 3);
    expect(shown.length).toBe(7 + 180);
    expect(vi.getTimerCount()).toBe(1);
    c.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("pausing keeps the time left on the scene", () => {
    const { c, shown } = make(2);
    c.start();
    vi.advanceTimersByTime(40_000);
    c.pause();
    expect(c.paused).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(10 * 60_000); // the tab is hidden for ten minutes
    expect(shown).toEqual([0]);
    c.resume();
    vi.advanceTimersByTime(19_999);
    expect(shown).toEqual([0]);
    vi.advanceTimersByTime(1);
    expect(shown).toEqual([0, 1]);
  });

  it("next() skips at once and gives the new scene a full period; pause and resume are idempotent", () => {
    const { c, shown } = make(3);
    c.start();
    vi.advanceTimersByTime(50_000);
    c.next();
    expect(shown).toEqual([0, 1]);
    c.resume(); // not paused: no-op
    vi.advanceTimersByTime(59_000);
    expect(shown).toEqual([0, 1]);
    c.pause();
    c.pause();
    c.resume();
    vi.advanceTimersByTime(1_000);
    expect(shown).toEqual([0, 1, 2]);
  });

  it("can start paused (a hidden tab) and runs once resumed", () => {
    const { c, shown } = make(2);
    c.start(true);
    expect(shown).toEqual([0]);
    vi.advanceTimersByTime(120_000);
    expect(shown).toEqual([0]);
    c.resume();
    vi.advanceTimersByTime(60_000);
    expect(shown).toEqual([0, 1]);
  });

  it("the period: a minute, or ?demoCycle=<ms> (tests) no shorter than a second", () => {
    expect(scenePeriod("")).toBe(SCENE_MS);
    expect(SCENE_MS).toBe(60_000);
    expect(scenePeriod("?demoCycle=5000")).toBe(5000);
    expect(scenePeriod("?demoCycle=10")).toBe(MIN_SCENE_MS);
    expect(scenePeriod("?demoCycle=fast")).toBe(SCENE_MS);
  });
});
