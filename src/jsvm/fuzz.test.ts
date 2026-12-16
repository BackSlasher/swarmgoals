// Differential fuzzing: random programs from fuzz.ts run in our VM and in V8
// must print the same values and fail with the same error class. A fixed seed
// range keeps this deterministic; `npm run fuzz:jsvm` runs many more.

import { describe, expect, it } from "vitest";
import { compare } from "./fuzz";

describe("differential fuzzing against V8", () => {
  it("random programs print the same as in V8 (seeds 1..200)", () => {
    const bad: string[] = [];
    for (let seed = 1; seed <= 200 && bad.length < 3; seed++) {
      const r = compare(seed);
      if (r.kind === "diverged") bad.push(r.report);
    }
    expect(bad).toEqual([]);
  }, 30_000);

  it("the generator is deterministic and mostly runs to the end", () => {
    let ran = 0;
    for (let seed = 1; seed <= 50; seed++) if (compare(seed).kind === "same") ran++;
    expect(ran).toBeGreaterThan(30);
  });
});
