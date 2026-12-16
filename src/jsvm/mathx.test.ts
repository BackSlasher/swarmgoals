// pow and hypot: correctly rounded integer powers (V8 on Linux uses the C
// library's pow, which is off by one ulp for some large results), and V8's
// hypot algorithm.

import { describe, expect, it } from "vitest";
import { hypot, pow } from "./mathx";

/** The exact value of x**y (x, y integers, y >= 0) rounded to a double: Number(BigInt) rounds to nearest, ties to even. */
const exact = (x: number, y: number) => Number(BigInt(x) ** BigInt(y));

const f64 = new Float64Array(1);
const u64 = new BigUint64Array(f64.buffer);
/** Distance in units in the last place between two finite doubles of the same sign. */
const ulps = (a: number, b: number) => {
  f64[0] = Math.abs(a);
  const ua = u64[0]!;
  f64[0] = Math.abs(b);
  return Number(ua > u64[0]! ? ua - u64[0]! : u64[0]! - ua);
};

describe("pow", () => {
  it("integer powers are correctly rounded; V8 (the C library's pow) is at most 1 ulp off", () => {
    let differ = 0;
    for (let x = -40; x <= 40; x++)
      for (let y = 0; y <= 60; y++) {
        const want = x < 0 ? (y % 2 ? -exact(-x, y) : exact(-x, y)) : exact(x, y);
        expect(pow(x, y), `${x} ** ${y}`).toBe(want);
        if (x ** y !== want) {
          differ++;
          expect(ulps(x ** y, want), `${x} ** ${y}: V8 ${x ** y}, exact ${want}`).toBe(1);
        }
      }
    expect(differ).toBeLessThan(200);
  });

  it("follows the spec's special cases", () => {
    const cases: [number, number][] = [[NaN, 0], [0, NaN], [1, Infinity], [-1, Infinity], [0.5, Infinity], [2, -Infinity], [-0, -1], [-0, -2], [-0, 3], [0, -3], [Infinity, -2], [-Infinity, 3], [-Infinity, 2], [-Infinity, -3], [2, 0.5], [-2, 0.5], [16, -1], [2, -1074], [2, -1075], [2, 1024], [10, 308], [10, -5], [3, -20], [1.5, 30]];
    for (const [x, y] of cases) expect(pow(x, y), `${x} ** ${y}`).toBe(x ** y);
  });

  it("refuses fractional exponents other than 0.5", () => {
    expect(() => pow(2, 0.3)).toThrow(/fractional exponent/);
  });
});

describe("hypot", () => {
  it("matches V8 bit for bit", () => {
    let s = 7;
    const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648), s / 2147483648);
    for (let i = 0; i < 20000; i++) {
      const n = 1 + (i % 4);
      const xs = Array.from({ length: n }, () => (rnd() - 0.5) * 10 ** Math.floor(rnd() * 40 - 20));
      expect(hypot(xs), xs.join()).toBe(Math.hypot(...xs));
    }
    for (const xs of [[], [0], [-0], [NaN], [Infinity, NaN], [3, 4], [1e300, 1e300], [1e-300, 1e-300], [5e-324, 5e-324]]) expect(hypot(xs)).toBe(Math.hypot(...xs));
  });
});
