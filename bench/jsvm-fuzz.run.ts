// Long differential fuzz run of the drone JS VM against V8 (see src/jsvm/fuzz.ts).
//   npm run fuzz:jsvm                     # 20000 programs from seed 1
//   FUZZ_N=100000 FUZZ_SEED=777 npm run fuzz:jsvm
// Prints a summary and every divergence (program included); fails if there is one.

import { expect, it } from "vitest";
import { compare } from "../src/jsvm/fuzz";

it("fuzz: our VM vs V8", () => {
  const n = Number(process.env.FUZZ_N ?? 20_000);
  const from = Number(process.env.FUZZ_SEED ?? 1);
  const skipped = new Map<string, number>();
  const bad: string[] = [];
  const t0 = performance.now();
  for (let seed = from; seed < from + n; seed++) {
    const r = compare(seed);
    if (r.kind === "skipped") skipped.set(r.why!, (skipped.get(r.why!) ?? 0) + 1);
    else if (r.kind === "diverged") {
      bad.push(r.report);
      console.log(r.report.split("\n")[0]);
    }
  }
  console.log(`${n} programs from seed ${from} in ${((performance.now() - t0) / 1000).toFixed(1)} s: ${bad.length} divergences; skipped ${JSON.stringify(Object.fromEntries(skipped))}`);
  for (const b of bad.slice(0, 5)) console.log(`\n${b}`);
  expect(bad.length).toBe(0);
}, 3_600_000);
