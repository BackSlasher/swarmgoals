// Uniform spatial hash over the grid. Buckets are dense arrays indexed by
// bucket coordinates, filled in ascending drone index order, so iteration order
// is a pure function of the drone positions.

export class SpatialHash {
  private readonly bw: number;
  private readonly bh: number;
  private readonly buckets: number[][];

  constructor(
    readonly width: number,
    readonly height: number,
    /** Bucket edge in cells; use the query radius. */
    readonly bucketSize: number,
  ) {
    this.bw = Math.ceil(width / bucketSize);
    this.bh = Math.ceil(height / bucketSize);
    this.buckets = Array.from({ length: this.bw * this.bh }, () => []);
  }

  /** Rebuild from scratch. xs[i], ys[i] = position of drone index i; include[i] false to skip. */
  rebuild(xs: ArrayLike<number>, ys: ArrayLike<number>, count: number): void {
    for (const b of this.buckets) b.length = 0;
    const s = this.bucketSize;
    for (let i = 0; i < count; i++) {
      const bx = Math.floor(xs[i]! / s);
      const by = Math.floor(ys[i]! / s);
      this.buckets[by * this.bw + bx]!.push(i);
    }
  }

  /** Call fn(i) for every indexed drone whose Chebyshev distance from (x, y) is <= r.
   *  Order is bucket order, not sorted; callers that expose results must sort. */
  queryChebyshev(x: number, y: number, r: number, xs: ArrayLike<number>, ys: ArrayLike<number>, fn: (i: number) => void): void {
    const s = this.bucketSize;
    const bx0 = Math.max(0, Math.floor((x - r) / s));
    const by0 = Math.max(0, Math.floor((y - r) / s));
    const bx1 = Math.min(this.bw - 1, Math.floor((x + r) / s));
    const by1 = Math.min(this.bh - 1, Math.floor((y + r) / s));
    for (let by = by0; by <= by1; by++) {
      for (let bx = bx0; bx <= bx1; bx++) {
        const bucket = this.buckets[by * this.bw + bx]!;
        for (let k = 0; k < bucket.length; k++) {
          const i = bucket[k]!;
          if (Math.abs(xs[i]! - x) <= r && Math.abs(ys[i]! - y) <= r) fn(i);
        }
      }
    }
  }
}
