// assert(cond, msg) (docs/jsvm.md, "Assertions"): the player's own check. Each
// program also runs in V8 under the strict rules (strictv8.ts defines the same
// assert), and both must agree.

import { describe, expect, it } from "vitest";
import { compileError, makeVM, runOurs, runV8 } from "./testutil";

function both(body: string, api = false) {
  const ours = runOurs(body, {}, api);
  const v8 = runV8(body, { api });
  expect(ours.error === "Compile" ? "SyntaxError" : ours.error, `ours: ${ours.message}\nV8: ${v8.message}`).toBe(v8.error);
  expect(ours.out).toEqual(v8.out);
  return ours;
}
const ok = (body: string, api = false): string[] => {
  const o = both(body, api);
  expect(o.error, o.message).toBeNull();
  return o.out;
};
/** The assertion's message, without the "drone:line: " prefix. */
const failed = (body: string, api = false): string => {
  const o = both(body, api);
  expect(o.error, o.message).toBe("AssertionError");
  return o.message!.replace(/^drone:\d+: /, "");
};

describe("assert(cond, msg)", () => {
  it("does nothing when cond is truthy, and returns undefined", () => {
    expect(ok(`assert(true); assert(1, "no"); assert("x"); assert([]); assert({}); assert(-1); assert(Infinity); out(assert(true, "m")); out(2);`)).toEqual(["undefined", "2"]);
    expect(ok(`const f = (x) => x; assert(f); assert(pos()); assert(plan()); out(1);`, true)).toEqual(["1"]);
  });

  it("a falsy cond (as `if` sees it) ends the run with `assert failed`", () => {
    for (const c of ["false", "0", "-0", '""', "null", "undefined", "0 / 0"]) expect(failed(`out(1); assert(${c}); out(2);`), c).toBe("assert failed");
    expect(failed(`assert();`)).toBe("assert failed");
    expect(failed(`assert(false, undefined);`)).toBe("assert failed");
  });

  it("formats msg the way log() does", () => {
    expect(failed(`assert(false, "lost my berth");`)).toBe("assert failed: lost my berth");
    expect(failed(`assert(1 > 2, 42);`)).toBe("assert failed: 42");
    expect(failed(`assert(0, [1, "a"]);`)).toBe("assert failed: [1, \"a\"]");
    expect(failed(`assert(0, { x: 1 });`)).toBe("assert failed: {x: 1}");
    expect(failed(`assert(0, null);`)).toBe("assert failed: null");
    expect(failed(`const want = [1, 2]; assert(same(pos(), want), \`at \${pos()}\`);`, true)).toBe("assert failed: at 3,4");
    // log() shows a pos() as {x: 3, y: 4} (V8's message differs here; only the class is compared)
    const o = runOurs(`assert(false, pos());`, {}, true);
    expect(o.error).toBe("AssertionError");
    expect(o.message).toBe("drone:3: assert failed: {x: 3, y: 4}");
  });

  it("reports the line of the assert, in step() too", () => {
    const { vm, load } = makeVM(`let t = 0;\nfunction step() {\n  t++;\n  assert(t < 3, "t is " + t);\n}`);
    expect(load.ok).toBe(true);
    expect(vm.step().status).toBe("ok");
    expect(vm.step().status).toBe("ok");
    const r = vm.step();
    expect(r.status).toBe("error");
    expect((r as { error: { message: string; line: number } }).error).toEqual({ message: "drone:4: assert failed: t is 3", line: 4 });
    expect(vm.lastErrorKind).toBe("AssertionError");
  });

  it("costs 1 instruction, like any builtin call", () => {
    const cost = (body: string) => {
      const { vm, load } = makeVM(`const big = { a: [1, 2, 3], b: "a long string".repeat(20) };\nfunction step() {\n${body}\n}`);
      expect(load.ok).toBe(true);
      const r = vm.step();
      expect(r.status).toBe("ok");
      return (r as { instructions: number }).instructions;
    };
    const base = cost("");
    // the same as another one-instruction builtin with the same arguments: the message is not walked
    expect(cost("assert(true);")).toBe(cost("Number.isNaN(true);"));
    expect(cost("assert(true, big);")).toBe(cost("Number.isNaN(true, big);"));
  });

  it("is a built-in name: declaring it is an error that suggests another; it is never gated", () => {
    expect(compileError(`function assert(c) { if (!c) log("no"); }\nfunction step() {}`).message).toBe("`assert` is a built-in; pick another name, like `check` or `ensure`");
    expect(compileError(`function step() { const assert = 1; }`).message).toMatch(/^`assert` is a built-in/);
    expect(compileError(`function step() { assert = 1; }`).message).toMatch(/`assert` is built in and cannot be assigned/);
    expect(makeVM(`function step() { assert(same([1], [1])); }`).load.ok).toBe(true);
  });
});
