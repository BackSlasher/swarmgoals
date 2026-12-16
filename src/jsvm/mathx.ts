// Math that ECMAScript leaves "implementation-approximated", done by our own
// code so every engine gives the same bits:
//  - pow(x, y) (`**`, Math.pow) for integer exponents is correctly rounded
//    (exact BigInt arithmetic, or 256-bit arithmetic for huge exponents), so
//    it agrees with any correctly rounded libm, V8's included, and repeats
//    exactly everywhere. Fractional exponents other than 0.5 are refused.
//  - hypot is V8's algorithm (Torque MathHypot: normalise by the largest
//    value, Kahan-sum the squares), so it matches V8 bit for bit.

import { RuntimeErr } from "./values";

const f64 = new Float64Array(1);
const u32 = new Uint32Array(f64.buffer);
const LITTLE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const HI = LITTLE ? 1 : 0;
const LO = LITTLE ? 0 : 1;

/** 2^e exactly, for -1074 <= e <= 1023. */
function pow2(e: number): number {
  if (e >= -1022) {
    u32[HI] = (e + 1023) << 20;
    u32[LO] = 0;
  } else {
    const b = e + 1074; // bit index in the 52-bit fraction
    u32[HI] = b >= 32 ? 1 << (b - 32) : 0;
    u32[LO] = b < 32 ? (1 << b) >>> 0 : 0;
  }
  return f64[0]!;
}

/** m * 2^e for an integer m < 2^54 whose exact product is representable (or overflows). */
function scale(m: number, e: number): number {
  while (e > 1023) {
    m *= pow2(1023);
    e -= 1023;
    if (!Number.isFinite(m)) return m;
  }
  if (e >= -1074) return m * pow2(e);
  // the product is representable: split the scaling so neither step loses bits
  return m * pow2(-1022) * pow2(e + 1022);
}

const bitLength = (n: bigint): number => n.toString(2).length;

/** n / d * 2^e2 rounded to the nearest double, ties to even. `inexact`: the true value lies strictly above n/d*2^e2 (sticky). */
export function ratToDouble(n: bigint, d: bigint, e2: number, inexact = false): number {
  if (n === 0n) return 0;
  const s = 55 - (bitLength(n) - bitLength(d));
  const num = s >= 0 ? n << BigInt(s) : n;
  const den = s >= 0 ? d : d << BigInt(-s);
  let q = num / den;
  const r = num % den;
  const lsb0 = e2 - s; // value = (q + r/den) * 2^lsb0
  let extra = bitLength(q) - 53;
  if (lsb0 + extra < -1074) extra = -1074 - lsb0;
  // q has 55 or 56 bits, so extra >= 2
  const ex = BigInt(extra);
  let mant = q >> ex;
  const rem = q & ((1n << ex) - 1n);
  const half = 1n << (ex - 1n);
  if (rem > half || (rem === half && (r !== 0n || inexact || (mant & 1n) === 1n))) mant += 1n;
  q = mant;
  return scale(Number(q), lsb0 + extra);
}

/** Split a finite non-zero double into odd integer mantissa m and exponent e: |x| = m * 2^e. */
function decompose(x: number): [bigint, number] {
  f64[0] = Math.abs(x);
  const hi = u32[HI]!,
    lo = u32[LO]!;
  const bexp = (hi >>> 20) & 0x7ff;
  let m = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let e: number;
  if (bexp === 0) e = -1074;
  else {
    m |= 1n << 52n;
    e = bexp - 1075;
  }
  while ((m & 1n) === 0n) {
    m >>= 1n;
    e++;
  }
  return [m, e];
}

const PREC = 256;

/** m^y (y >= 1) as M * 2^E, truncated to PREC bits after each step. */
function powTrunc(m: bigint, y: number): [bigint, number] {
  let rM = 1n,
    rE = 0;
  let bM = m,
    bE = 0;
  const trunc = (M: bigint, E: number): [bigint, number] => {
    const over = bitLength(M) - PREC;
    return over > 0 ? [M >> BigInt(over), E + over] : [M, E];
  };
  while (y > 0) {
    if (y % 2 === 1) [rM, rE] = trunc(rM * bM, rE + bE);
    y = Math.floor(y / 2);
    if (y > 0) [bM, bE] = trunc(bM * bM, bE + bE);
  }
  return [rM, rE];
}

const isOddInt = (y: number): boolean => Number.isInteger(y) && Math.abs(y % 2) === 1;

/** Number::exponentiate. */
export function pow(x: number, y: number): number {
  if (Number.isNaN(y)) return NaN;
  if (y === 0) return 1;
  if (Number.isNaN(x)) return NaN;
  if (x === Infinity) return y > 0 ? Infinity : 0;
  if (x === -Infinity) return y > 0 ? (isOddInt(y) ? -Infinity : Infinity) : isOddInt(y) ? -0 : 0;
  if (x === 0) {
    if (Object.is(x, 0)) return y > 0 ? 0 : Infinity;
    return y > 0 ? (isOddInt(y) ? -0 : 0) : isOddInt(y) ? -Infinity : Infinity;
  }
  if (y === Infinity) return Math.abs(x) > 1 ? Infinity : Math.abs(x) === 1 ? NaN : 0;
  if (y === -Infinity) return Math.abs(x) > 1 ? 0 : Math.abs(x) === 1 ? NaN : Infinity;
  if (!Number.isInteger(y)) {
    if (x < 0) return NaN;
    if (x === 1) return 1;
    if (y === 0.5) return Math.sqrt(x);
    throw new RuntimeErr("powers with a fractional exponent are not exact on every machine: use `Math.sqrt(x)` for square roots, or multiply", "Unsupported");
  }
  // integer exponent, finite non-zero base
  if (y === 1) return x;
  if (y === 2) return x * x;
  if (y === -1) return 1 / x;
  const neg = x < 0 && isOddInt(y);
  const r = powAbs(Math.abs(x), y);
  return neg ? -r : r;
}

function powAbs(x: number, y: number): number {
  if (x === 1) return 1;
  // small exact case: integer base, result stays below 2^53
  if (y > 0 && Number.isInteger(x) && y <= 64) {
    let acc = 1;
    let i = 0;
    for (; i < y && acc <= 9007199254740992 / x; i++) acc *= x;
    if (i === y) return acc;
  }
  const [m, e] = decompose(x);
  const Y = Math.abs(y);
  if (m === 1n) {
    const ee = e * y;
    if (ee > 1023) return Infinity;
    if (ee < -1074) return 0; // 2^-1075 rounds to even: 0
    return pow2(ee);
  }
  const bl = bitLength(m);
  // clear overflow / underflow from bounds on log2|x^y|
  const lo = y > 0 ? y * (e + bl - 1) : y * (e + bl);
  const hi = y > 0 ? y * (e + bl) : y * (e + bl - 1);
  if (lo > 1100) return Infinity;
  if (hi < -1200) return 0;
  if (bl * Y <= 8192) {
    const mp = m ** BigInt(Y);
    return y > 0 ? ratToDouble(mp, 1n, e * Y) : ratToDouble(1n, mp, -e * Y);
  }
  const [M, E] = powTrunc(m, Y);
  // M*2^E is a little below m^Y (truncated); the true value has more than 54 significant bits
  return y > 0 ? ratToDouble(M, 1n, E + e * Y, true) : ratToDouble(1n, M, -(E + e * Y), true);
}

/** Math.hypot as V8 computes it (src/builtins/math.tq). Arguments are already numbers. */
export function hypot(xs: readonly number[]): number {
  const n = xs.length;
  if (n === 0) return 0;
  const abs: number[] = new Array<number>(n).fill(0);
  let nan = false;
  let max = 0;
  for (let i = 0; i < n; i++) {
    const v = xs[i]!;
    if (Number.isNaN(v)) nan = true;
    else {
      const a = Math.abs(v);
      abs[i] = a;
      if (a > max) max = a;
    }
  }
  if (max === Infinity) return Infinity;
  if (nan) return NaN;
  if (max === 0) return 0;
  let sum = 0;
  let comp = 0;
  for (let i = 0; i < n; i++) {
    const v = abs[i]! / max;
    const summand = v * v - comp;
    const prelim = sum + summand;
    comp = prelim - sum - summand;
    sum = prelim;
  }
  return Math.sqrt(sum) * max;
}
