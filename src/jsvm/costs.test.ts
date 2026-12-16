// Pins the cost model (docs/jsvm.md, "Cost model"): instructions charged for a
// few reference programs. A change here changes what fits in a level's budget,
// so it must be deliberate: update the doc and the numbers together.

import { describe, expect, it } from "vitest";
import { compileProgram, disassemble } from "./compile";
import { makeVM } from "./testutil";

function cost(body: string): number {
  const { vm, load } = makeVM(`function step() {\n${body}\n}`);
  expect(load.ok, load.error?.message).toBe(true);
  const r = vm.step();
  expect(r.status, JSON.stringify(r)).toBe("ok");
  return (r as { instructions: number }).instructions;
}

describe("instruction counts", () => {
  const programs: [string, string, number][] = [
    ["empty step()", "", 1],
    ["a counted loop of 100", "let s = 0; for (let i = 0; i < 100; i++) s += i;", 708],
    ["array building and a sum", "const a = []; for (let i = 0; i < 50; i++) a.push(i * 2); let s = 0; for (const x of a) s += x;", 716],
    ["callbacks: map, filter, reduce over 20", "const a = [5, 3, 8, 1, 9, 2, 7, 4, 6, 0, 15, 13, 18, 11, 19, 12, 17, 14, 16, 10]; a.map((x) => x * 2).filter((x) => x > 10).reduce((s, x) => s + x, 0);", 1293],
    ["sort 20 with a comparator", "const a = [5, 3, 8, 1, 9, 2, 7, 4, 6, 0, 15, 13, 18, 11, 19, 12, 17, 14, 16, 10]; a.sort((x, y) => x - y);", 3616],
    ["object fields and calls", "const o = { x: 1, y: 2 }; function f(p) { return p.x + p.y; } let s = 0; for (let i = 0; i < 30; i++) { o.x = i; s += f(o); }", 524],
    ["string work", "let s = ''; for (let i = 0; i < 20; i++) s += String(i).padStart(3, '0'); s.split('0').join('-').toUpperCase();", 333],
    ["builtins charged per element", "const a = []; for (let i = 0; i < 10; i++) a.push(i); a.slice(); a.indexOf(9); a.join(); Math.max(...a);", 175],
  ];
  for (const [name, body, want] of programs) {
    it(name, () => {
      expect(cost(body)).toBe(want);
    });
  }

  it("builtins pay for the elements they touch, and string work per 16 characters", () => {
    const base = cost("const a = []; for (let i = 0; i < 1000; i++) a.push(i);");
    expect(cost("const a = []; for (let i = 0; i < 1000; i++) a.push(i); a.indexOf(-1);") - base).toBe(4 + 1000); // load a, push -1, call, drop the result; then one per element
    const s0 = cost("const s = 'x'.repeat(1600);");
    expect(cost("const s = 'x'.repeat(1600); s.toUpperCase();") - s0).toBe(3 + 100); // load, call, drop; 1600 characters / 16
  });

  it("superinstructions are still fused: a counted loop is 7 per iteration (LINEs are free)", () => {
    const p = compileProgram(`function step() { let s = 0; for (let i = 0; i < 100; i++) s += i; }`);
    const ops = p.protos.map((f) => disassemble(f)).join("\n").split("\n").map((l) => l.trim().split(/\s+/)[1]).filter(Boolean);
    expect(ops).toEqual(["LINE", "INT", "STORE", "LINE", "INT", "STORE", "LINE", "LOAD", "INT", "JLT", "LINE", "LOAD", "ADDL", "INCL", "JMP", "RETU"]);
  });
});
