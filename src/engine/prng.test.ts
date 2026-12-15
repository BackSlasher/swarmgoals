import { describe, expect, it } from "vitest";
import { SplitMix32, Xoshiro128ss } from "./prng";

// Reference values computed with the C reference implementations
// (xoshiro128** 1.1 from prng.di.unimi.it; splitmix32 with fmix32 finaliser).
describe("SplitMix32", () => {
  it("matches reference outputs for seed 0", () => {
    const s = new SplitMix32(0);
    expect([s.next(), s.next(), s.next(), s.next()]).toEqual([2462723854, 1020716019, 454327756, 1275600319]);
  });
  it("matches reference outputs for seed 12345", () => {
    const s = new SplitMix32(12345);
    expect([s.next(), s.next(), s.next(), s.next()]).toEqual([1200724404, 818072533, 996137225, 2397394836]);
  });
});

describe("Xoshiro128ss", () => {
  it("matches reference outputs for state [1,2,3,4]", () => {
    const r = new Xoshiro128ss(1, 2, 3, 4);
    expect(Array.from({ length: 6 }, () => r.nextU32())).toEqual([11520, 0, 5927040, 70819200, 2031721883, 1637235492]);
  });
  it("matches reference outputs when seeded via splitmix32(42)", () => {
    const r = Xoshiro128ss.fromSeed(42);
    expect(Array.from({ length: 6 }, () => r.nextU32())).toEqual([2837322924, 544945897, 479756282, 3500138142, 339756180, 113173290]);
  });
  it("nextInt stays in range and covers it", () => {
    const r = Xoshiro128ss.fromSeed(7);
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const v = r.nextInt(7);
      expect(v >= 0 && v < 7 && Number.isInteger(v)).toBe(true);
      seen.add(v);
    }
    expect(seen.size).toBe(7);
    expect(r.nextInt(1)).toBe(0);
    expect(() => r.nextInt(0)).toThrow();
  });
  it("range and nextFloat bounds", () => {
    const r = Xoshiro128ss.fromSeed(9);
    for (let i = 0; i < 1000; i++) {
      const v = r.range(-3, 3);
      expect(v >= -3 && v <= 3).toBe(true);
      const f = r.nextFloat();
      expect(f >= 0 && f < 1).toBe(true);
    }
  });
});
