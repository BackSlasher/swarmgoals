// Long differential fuzz run of the drone JS VM against V8 (see src/jsvm/fuzz.ts).
//   npm run fuzz:jsvm                     # 20000 programs from seed 1
//   FUZZ_N=100000 FUZZ_SEED=777 npm run fuzz:jsvm
// Prints a summary and every divergence (program included); fails if there is one.

import { expect, it } from "vitest";
import { compare } from "../src/jsvm/fuzz";

/** Our messages for the strict rules, to count how often each fired (docs/jsvm.md, "Missing values" and "Numbers"). */
const STRICT_KINDS: [string, RegExp][] = [
  ["Math argument", /^drone:\d+: Math\.\w+ takes/],
  ["missing property", /has no property/],
  ["index out of range", /past the end|before the start|is not a number|is not a whole number/],
  ["read of undefined/null", /cannot read/],
  ["too few arguments", /expects .*argument.* but got/],
  ["no return value", /didn't return a value/],
  ["short array pattern", /cannot destructure/],
  ["undefined operand", /is undefined|uses undefined/],
  // docs/jsvm.md, "Numbers"
  ["non-number operand", /but arithmetic needs numbers|but `\+` adds two numbers|but comparisons need|compares a string with a number|uses (null|true|false), but/],
  ["sort comparator", /given to `sort\(\)` must return a number/],
  // "Comparing contents"
  ["=== on same contents", /compares identity: .* with the same contents/],
  // "Assertions"
  ["assert failed", /assert failed/],
  // compile-time checks (section 1, "Certain mistakes")
  ["lint: array to Math", /^\d+:\d+: Math\.\w+ takes/],
  ["lint: always false/true", /this is always (false|true)/],
];

it("fuzz: our VM vs V8", () => {
  const n = Number(process.env.FUZZ_N ?? 20_000);
  const from = Number(process.env.FUZZ_SEED ?? 1);
  const skipped = new Map<string, number>();
  const ended = new Map<string, number>(); // agreeing programs, by how they ended
  const strictMsgs = new Map<string, number>(); // our messages from the strict rules, by kind
  const bad: string[] = [];
  const t0 = performance.now();
  for (let seed = from; seed < from + n; seed++) {
    const r = compare(seed);
    if (r.kind === "skipped") skipped.set(r.why, (skipped.get(r.why) ?? 0) + 1);
    else if (r.kind === "same") {
      ended.set(r.error ?? "ok", (ended.get(r.error ?? "ok") ?? 0) + 1);
      if (r.message) {
        const kind = STRICT_KINDS.find(([, re]) => re.test(r.message!))?.[0];
        if (kind) strictMsgs.set(kind, (strictMsgs.get(kind) ?? 0) + 1);
      }
    }
    else if (r.kind === "diverged") {
      bad.push(r.report);
      console.log(r.report.split("\n")[0]);
    }
  }
  console.log(`${n} programs from seed ${from} in ${((performance.now() - t0) / 1000).toFixed(1)} s: ${bad.length} divergences; skipped ${JSON.stringify(Object.fromEntries(skipped))}`);
  console.log(`agreeing programs by ending: ${JSON.stringify(Object.fromEntries(ended))}; strict-rule errors among them: ${JSON.stringify(Object.fromEntries(strictMsgs))}`);
  for (const b of bad.slice(0, 5)) console.log(`\n${b}`);
  expect(bad.length).toBe(0);
}, 3_600_000);
