import { describe, expect, it } from "vitest";
import { dialNumberAt } from "./decals";

describe("dial numbers", () => {
  const d = { kind: "dial", x: 8, y: 8, radius: 4 } as const;
  it("sit just outside the ring, 12 forward and 3 to the right", () => {
    const at = (h: number) => dialNumberAt(d, h, 16, 18);
    expect(at(12).x).toBeCloseTo(8);
    expect(at(12).y).toBeGreaterThan(12.5);
    expect(at(3).x).toBeGreaterThan(12.5);
    expect(at(3).y).toBeCloseTo(8);
    expect(at(6).y).toBeLessThan(3.5);
    expect(at(9).x).toBeLessThan(3.5);
  });
  it("move inside the ring where outside would leave the field (Encore's 12, on the top row)", () => {
    const twelve = dialNumberAt(d, 12, 16, 13);
    expect(twelve.y).toBeLessThan(11.5);
    expect(twelve.y).toBeGreaterThan(10.5);
    for (let h = 1; h <= 11; h++) {
      const p = dialNumberAt(d, h, 16, 13);
      expect(Math.hypot(p.x - 8, p.y - 8), `hour ${h}`).toBeGreaterThan(4.5);
    }
  });
});
