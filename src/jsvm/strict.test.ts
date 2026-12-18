// Missing values are errors unless the code says it expects them (docs/jsvm.md,
// "Missing values"). Each rule is checked for its message in our VM and for
// agreement with V8 under the same rules (strictv8.ts): the same printed values
// and the same error class, or both fine.

import { describe, expect, it } from "vitest";
import { levelById } from "../levels/index";
import { verifySolution } from "../verify/verify";
import { createJsRuntime } from "../worker/jsRuntime";
import { compileError, makeVM, runOurs, runV8, testHost } from "./testutil";

/** Run in both; they must agree. `api`: pos(), neighbors() and plan() answer as in testutil's fuzzHost(). */
function both(body: string, api = false) {
  const ours = runOurs(body, {}, api);
  const v8 = runV8(body, { api });
  expect(ours.error === "Compile" ? "SyntaxError" : ours.error, `ours: ${ours.message}\nV8: ${v8.message}`).toBe(v8.error);
  expect(ours.out).toEqual(v8.out);
  return ours;
}
/** The printed values of a program that must run to the end. */
const ok = (body: string, api = false): string[] => {
  const o = both(body, api);
  expect(o.error, o.message).toBeNull();
  return o.out;
};
/** Our message for a program that must fail with a TypeError (without the "drone:<line>: " prefix). */
const err = (body: string, api = false): string => {
  const o = both(body, api);
  expect(o.error, o.message).toBe("TypeError");
  return o.message!.replace(/^drone:\d+: /, "");
};

describe("strict reads", () => {
  it("a missing property is an error that lists what is there", () => {
    expect(err(`const n = { id: 1, dx: 2, dy: 0, dist: 2, data: {} }; out(n.x);`)).toBe("`n` has no property `x`; did you mean `dx`? (it has: id, dx, dy, dist, data)");
    expect(err(`const o = {}; out(o.a);`)).toBe("`o` has no property `a` (it is empty). If it may be missing, write `o.a ?? fallback`");
    expect(err(`const o = { count: 1 }; out(o.cuont);`)).toBe("`o` has no property `cuont`; did you mean `count`? (it has: count)");
    expect(err(`const o = { a: 1, b: 2 }; out(o["c"]);`)).toMatch(/^`o` has no property `c` \(it has: a, b\)/);
    expect(err(`out((5).x);`)).toBe("`5` is a number: it has no property `x`");
  });

  it("an array or string index past the end, negative or fractional is an error", () => {
    expect(err(`const xs = [1, 2, 3, 4, 5, 6, 7, 8]; out(xs[8]);`)).toBe("index 8 is past the end of `xs` (length 8): indexes run from 0 to 7");
    expect(err(`const xs = []; out(xs[0]);`)).toBe("index 0 is past the end of `xs` (it is empty)");
    expect(err(`const xs = [1, 2]; out(xs[-1]);`)).toBe("index -1 of `xs` is before the start: indexes count from 0; for the last element use `xs.at(-1)` or `xs[xs.length - 1]`");
    expect(err(`const xs = [1, 2]; out(xs[0.5]);`)).toBe("index 0.5 of `xs` is not a whole number (length 2)");
    expect(err(`const xs = [1, 2]; const k = null; out(xs[k]);`)).toBe("index null of `xs` is not a number");
    expect(err(`const s = "abc"; out(s[3]);`)).toBe("index 3 is past the end of `s` (length 3): indexes run from 0 to 2");
  });

  it("a property that is there but holds undefined is not missing", () => {
    expect(ok(`const o = { a: undefined }; out(o.a); const xs = [1]; xs[2] = 3; out(xs[1]);`)).toEqual(["undefined", "undefined"]);
  });

  it("writing a new key or element is still fine", () => {
    expect(ok(`const o = {}; o.k = 3; out(o.k); const xs = [1]; xs[1] = 2; out(xs);`)).toEqual(["3", "[1,2]"]);
  });

  it("reading through undefined stays JS's own error, soft or not", () => {
    expect(err(`const o = { a: 1 }; out(o.b.c ?? 0);`)).toBe("cannot read `c` of undefined (`o.b` is undefined)");
    expect(err(`const o = { a: 1 }; out(typeof o.b.c);`)).toBe("cannot read `c` of undefined (`o.b` is undefined)");
  });
});

describe("soft reads: ??, ?. and typeof", () => {
  it("give undefined instead of an error", () => {
    expect(ok(`const o = { a: 1 }; out(o.b ?? "none"); out(o.b?.c ?? "deep"); out(typeof o.b); out("b" in o); out(o?.a); out([1][5] ?? 0); out("ab"[7] ?? "?");`)).toEqual([
      '"none"',
      '"deep"',
      '"undefined"',
      "false",
      "1",
      "0",
      '"?"',
    ]);
  });

  it("?? covers the whole member chain on its left, and passes softness on to a ?? on its right", () => {
    expect(ok(`const o = { a: { b: 2 } }; out(o.a.c ?? o.a.b); out(o.x?.y.z ?? 1); out((o.b ?? o.c) ?? 3); out(o.p ?? o.q ?? 4);`)).toEqual(["2", "1", "3", "4"]);
    // the right operand alone is a normal read
    expect(err(`const o = { a: 1 }; out(o.b ?? o.c);`)).toMatch(/^`o` has no property `c`/);
    // a call ends the chain: its result is read strictly
    expect(err(`const f = () => ({}); out(f().k ?? 0); out(f().k.j ?? 0);`)).toBe("cannot read `j` of undefined (`f().k` is undefined)");
  });

  it("?. makes only the read after it soft", () => {
    expect(ok(`const o = { a: null, b: {} }; out(o.a?.x); out(o.b?.x); out(o.g?.());`)).toEqual(["undefined", "undefined", "undefined"]);
    expect(err(`const o = { b: {} }; out(o.c?.x);`)).toMatch(/^`o` has no property `c`/);
  });

  it("`in` checks without reading", () => {
    expect(ok(`const d = { n: 1 }; out("n" in d); out("count" in d); out(d.count ?? null);`)).toEqual(["true", "false", "null"]);
  });
});

describe("let needs a starting value", () => {
  it("`let x;` is a compile error", () => {
    expect(compileError("let x;").message).toBe("give `x` a starting value, e.g. `let x = 0` or `let x = null`");
    expect(compileError("function f() { let a = 1, b; }").message).toBe("give `b` a starting value, e.g. `let b = 0` or `let b = null`");
    expect(ok(`let x = null; let y = undefined; out(x); out(y);`)).toEqual(["null", "undefined"]);
  });
});

describe("calls with too few arguments", () => {
  it("are errors unless the missing parameters have defaults", () => {
    expect(err(`function f(a, b) { return a + b; } out(f(1));`)).toBe("`f` expects 2 arguments (a, b) but got 1");
    expect(err(`const f = (a) => a; out(f());`)).toBe("`f` expects 1 argument (a) but got 0");
    expect(err(`function f(a, b = 2) { return a + b; } out(f());`)).toBe("`f` expects at least 1 argument (a, b = 2) but got 0");
    expect(ok(`function f(a, b = 2) { return a + b; } out(f(1)); out(f(1, 3, 9)); function g(...r) { return r.length; } out(g());`)).toEqual(["3", "4", "0"]);
  });

  it("count also when the result is dropped, and an explicit undefined is an argument", () => {
    expect(err(`function f(a, b) { return 1; } f(1);`)).toBe("`f` expects 2 arguments (a, b) but got 1");
    expect(ok(`function f(a) { return a; } out(f(undefined));`)).toEqual(["undefined"]);
  });

  it("callbacks of array methods get what JS passes them", () => {
    expect(ok(`out([1, 2].map((x, i, all) => x + i + all.length));`)).toEqual(["[3,5]"]);
  });

  it("step() and init() may not have required parameters", () => {
    const { load } = makeVM("function step(t) {}", {}, testHost());
    expect(load.ok).toBe(false);
    expect(load.error!.message).toBe("drone:1: `step()` is called with no arguments, so it can't have parameters (t): remove them, or give them defaults");
    expect(makeVM("function init(seed = 0) {}\nfunction step() {}", {}, testHost()).load.ok).toBe(true);
  });
});

describe("using the result of a function that returned nothing", () => {
  const NO_VALUE = "`g()` didn't return a value, but its result is used here: end it with `return ...`, or call it on its own line if you don't need a result";

  it("is an error wherever the value is used", () => {
    for (const use of ["out(g());", "const w = g();", "let x = 0; x = g();", "out([g()]);", "const o = { a: g() };", "if (g()) out(1);", 'out(g() ?? "x");', "out(1 + g());"]) {
      expect(err(`function g() { } ${use}`), use).toBe(NO_VALUE);
    }
    expect(err(`function g() { return; } out(g());`)).toBe(NO_VALUE);
    expect(err(`function g(x) { if (x) return 1; } out(g(true)); out(g(false));`)).toBe(NO_VALUE);
  });

  it("names the function, as in the Head count report", () => {
    expect(err(`function my_rank() { const r = 1; } const k = my_rank();`)).toBe(
      "`my_rank()` didn't return a value, but its result is used here: end it with `return ...`, or call it on its own line if you don't need a result",
    );
  });

  it("is fine when the result is dropped or passed on by return, and `return undefined` is a value", () => {
    expect(ok(`function g() { } g(); function h() { return g(); } h(); const k = () => g(); k(); out("fine");`)).toEqual(['"fine"']);
    expect(ok(`function g() { return undefined; } out(g());`)).toEqual(["undefined"]);
    // passed on and then used: the innermost function is named
    expect(err(`function g() { } function h() { return g(); } out(h());`)).toBe(NO_VALUE);
  });

  it("applies to callbacks whose result the array method uses, not to forEach", () => {
    expect(err(`function g() { } out([1].map((x) => g()));`)).toBe(NO_VALUE);
    expect(err(`out([1].filter((x) => { x > 0; }));`)).toBe("the function given to `filter()` didn't return a value: return true to keep the element");
    expect(ok(`function g() { } [1].forEach((x) => g()); out("ok");`)).toEqual(['"ok"']);
  });
});

describe("builtins keep their JS results", () => {
  it("find, pop, shift and at give undefined; findIndex and indexOf give -1", () => {
    expect(ok(`const xs = [1]; out(xs.find((x) => x > 5)); out(xs.pop()); out(xs.pop()); out([].shift()); out([1].at(4)); out([1].findIndex((x) => x > 5)); out([1].indexOf(7));`)).toEqual([
      "undefined",
      "1",
      "undefined",
      "undefined",
      "undefined",
      "-1",
      "-1",
    ]);
  });

  it("but using that undefined later is a clear error", () => {
    expect(err(`const f = [1].find((x) => x > 5); out(f.x);`)).toBe("cannot read `x` of undefined (`f` is undefined)");
    expect(err(`const f = [1].find((x) => x > 5); out(f + 1);`)).toBe("`f` is undefined in `f + 1` (arithmetic on undefined gives NaN). If it may be missing, give it a default: `(f ?? 0)`");
    expect(err(`const u = [].pop(); out(u < 1);`)).toBe("`u` is undefined in `u < 1`, so it can't be compared. If it may be missing, check `u !== undefined` first");
    expect(err(`let u = [].pop(); u += 1;`)).toBe("`u` is undefined in `u += 1` (arithmetic on undefined gives NaN). If it may be missing, give it a default: `(u ?? 0)`");
    expect(err(`const u = [].pop(); out(-u);`)).toMatch(/^`u` is undefined in `-u`/);
    expect(err(`out(undefined * 2);`)).toBe("`undefined * 2` uses undefined, and arithmetic on undefined gives NaN");
    expect(ok(`const f = [1].find((x) => x > 5) ?? null; out(f); const u = [].pop(); out(\`\${u}\`); out(u === undefined); out("s" + u);`)).toEqual(['null', '"undefined"', "true", '"sundefined"']);
  });
});

describe("destructuring", () => {
  it("a short array is an error unless the missing elements have defaults", () => {
    expect(err(`const [a, b] = [1];`)).toBe("cannot destructure `[1]` into `[a, b]`: it has only 1 element. If some may be missing, give them defaults, e.g. `[a, b = 0]`");
    expect(err(`const [a, ...r] = [];`)).toMatch(/it has no elements/);
    expect(ok(`const [a, b = 5] = [1]; out(b); const [c, ...r] = [1]; out(r); const [, d] = [1, 2, 3]; out(d);`)).toEqual(["5", "[]", "2"]);
  });

  it("a missing key is an error unless the pattern gives a default", () => {
    expect(err(`const { x, y } = { x: 1 };`)).toBe("cannot destructure `{ x: 1 }` into `{ x, y }`: it has no property `y` (it has: x). If it may be missing, give it a default: `{ y = 0 }`");
    expect(err(`const { x: { z } } = { x: {} };`)).toBe("cannot destructure into `{ z }`: it has no property `z` (it is empty). If it may be missing, give it a default: `{ z = 0 }`");
    expect(ok(`const { x, y = 2 } = { x: 1 }; out(y); const { a, ...rest } = { a: 1, b: 2 }; out(rest);`)).toEqual(["2", '{"b":2}']);
    // a repeated key is soft only where it has the default
    expect(err(`const { a: p = 1, a: q } = {};`)).toMatch(/no property `a`/);
  });

  it("parameters and for-of patterns too", () => {
    expect(err(`function f({ x, y }) { return x; } out(f({ x: 1 }));`)).toMatch(/no property `y`/);
    expect(err(`for (const [a, b] of [[1, 2], [3]]) out(a + b);`)).toMatch(/it has only 1 element/);
  });
});

describe("pos(), neighbors() and plan()", () => {
  it("pos() has x and y and is still [x, y]", () => {
    expect(ok(`out(pos().x); out(pos().y); const { x, y } = pos(); out([x, y]); const [a, b] = pos(); out(a + b); out(pos().length); out([...pos()]);`, true)).toEqual([
      "3",
      "4",
      "[3,4]",
      "7",
      "2",
      "[3,4]",
    ]);
    expect(err(`out(pos().z);`, true)).toBe("`pos()` has no property `z` (it has: x, y, and elements 0 to 1)");
    expect(err(`out(pos()[2]);`, true)).toBe("index 2 is past the end of `pos()` (length 2): indexes run from 0 to 1");
  });

  it("engine data follows the same rules: broadcasts are read with ?? or checked with in", () => {
    expect(err(`const n = neighbors()[1]; out(n.data.n);`, true)).toBe("`n.data` has no property `n` (it is empty). If it may be missing, write `n.data.n ?? fallback`");
    expect(ok(`const n = neighbors()[1]; out(n.data.n ?? null); out("n" in n.data); out(neighbors()[0].data.n);`, true)).toEqual(["null", "false", "2"]);
    expect(err(`out(plan()[1].r); out(plan()[0].r);`, true)).toBe("`plan()[0]` has no property `r` (it has: x, y). If it may be missing, write `plan()[0].r ?? fallback`");
    expect(err(`out(plan()[5]);`, true)).toBe("index 5 is past the end of `plan()` (length 2): indexes run from 0 to 1");
  });

  it("a missing method names the object", () => {
    expect(err(`const o = { f: 1 }; out(o.g());`)).toBe("`o` has no method `g` (it has: f)");
  });
});

describe("Head count regression (the player's code)", () => {
  const MY_RANK = `function my_rank() { const my_x = pos().x; return neighbors().filter(n=>n.x < my_x).length; }`;
  const source = (body: string) => `${body}\nconst me = plan()[my_rank()];\nfunction step() {\n  const { x, y } = pos();\n  light(me.r, me.g, me.b);\n  if (x < me.x) move(1, 0);\n  else if (x > me.x) move(-1, 0);\n  else if (y < me.y) move(0, 1);\n}\n`;
  const run = (body: string) => verifySolution({ level: levelById("head-count")!.config, source: source(body), tests: levelById("head-count")!.tests, runtime: createJsRuntime() });

  it("pos().x is fine, and n.x is an error that points at dx", () => {
    const r = run(MY_RANK);
    expect(r.passed).toBe(false);
    expect(r.tests[0]!.reason).toBe("script failed to load: drone:1: `n` has no property `x`; did you mean `dx`? (it has: id, dx, dy, dist, data)");
  });

  it("with n.dx < 0 it solves the level", () => {
    expect(run(`function my_rank() { return neighbors().filter((n) => n.dx < 0).length; }`).passed).toBe(true);
  });
});

describe("numbers: arithmetic and Math take numbers (docs/jsvm.md, \"Numbers\")", () => {
  it("arithmetic names the operand that is not a number", () => {
    expect(err(`const xs = [1, 2]; out(xs * 2);`)).toBe("`xs` is an array in `xs * 2`, but arithmetic needs numbers: use an element (`xs[0]`) or its length (`xs.length`)");
    expect(err(`const s = "3"; out(10 - s);`)).toBe("`s` is a string in `10 - s`, but arithmetic needs numbers: convert it first, e.g. `Number(s)`");
    expect(err(`const r = null; out(r + 1);`)).toBe("`r` is null in `r + 1`, but `+` adds two numbers, or joins text when one side is a string. If it may be null, check for that first, or give it a default: `(r ?? 0)`");
    expect(err(`const b = true; out(b + 1);`)).toBe("`b` is a boolean in `b + 1`, but `+` adds two numbers, or joins text when one side is a string: for 1 or 0, write `(b ? 1 : 0)`");
    expect(err(`const o = { a: 1 }; out(-o);`)).toBe("`o` is an object in `-o`, but arithmetic needs numbers: use one of its fields (it has: a)");
    expect(err(`function f() { return 1; } out(f * 2);`)).toBe("`f` is a function in `f * 2`, but arithmetic needs numbers: did you mean to call it, `f()`?");
    expect(err(`out(null * 2);`)).toBe("`null * 2` uses null, but arithmetic needs numbers");
    expect(err(`let n = [1]; n++;`)).toMatch(/^`n` is an array in `n\+\+`/);
    expect(err(`let n = 1; n *= "2";`)).toMatch(/^`"2"` is a string in `n \*= "2"`/);
    expect(err(`let n = [1]; n -= 1;`)).toMatch(/^`n` is an array in `n -= 1`/);
    expect(err(`out(2 ** "3");`)).toMatch(/^`"3"` is a string in `2 \*\* "3"`/);
  });

  it("comparisons need two numbers or two strings", () => {
    expect(err(`const a = "10"; out(a < 9);`)).toBe("`a < 9` compares a string with a number: convert the string first, e.g. `Number(a)`, or compare two strings");
    expect(err(`const r = null; out(3 > r);`)).toBe("`r` is null in `3 > r`, but comparisons need two numbers or two strings. If it may be null, check for that first, or give it a default: `(r ?? 0)`");
    expect(err(`out([1] < [2]);`)).toMatch(/^`\[1\]` is an array in `\[1\] < \[2\]`, but comparisons need two numbers or two strings/);
    expect(err(`const r = null; if (r >= 0) out(1);`)).toMatch(/^`r` is null in `r >= 0`/);
    expect(ok(`out("b" > "a"); out("10" < "9"); out(NaN < 1); out(1 < Infinity);`)).toEqual(["true", "true", "false", "true"]);
  });

  it("+ joins text when either side is a string, and adds two numbers", () => {
    expect(ok(`out("a" + 1); out(1 + "a"); out("a" + null); out("a" + [1, 2]); out("a" + {}); out("x" + undefined); let s = "a"; s += true; out(s);`)).toEqual(['"a1"', '"1a"', '"anull"', '"a1,2"', '"a[object Object]"', '"xundefined"', '"atrue"']);
    expect(err(`out([1] + [2]);`)).toMatch(/^`\[1\]` is an array in `\[1\] \+ \[2\]`, but `\+` adds two numbers/);
    expect(err(`out(1 + [2]);`)).toMatch(/^`\[2\]` is an array in `1 \+ \[2\]`/);
  });

  it("NaN from two numbers is real arithmetic, and allowed", () => {
    expect(ok(`out(0 / 0); out(Infinity - Infinity); out(NaN + 1); out(Math.sqrt(-1)); out(Math.max(NaN, 1));`)).toEqual(["NaN", "NaN", "NaN", "NaN", "NaN"]);
  });

  it("Math functions take numbers, and say how to fix the call", () => {
    expect(err(`let left_ranks = [1, 2]; out(Math.max(left_ranks) + 1);`)).toBe("Math.max takes numbers, not an array (`left_ranks`): did you mean `Math.max(...left_ranks)`?");
    expect(err(`let xs = [1, 2]; out(Math.min(0, xs));`)).toBe("Math.min takes numbers, not an array (`xs`): did you mean `Math.min(0, ...xs)`?");
    expect(err(`let xs = [1.5]; out(Math.floor(xs));`)).toBe("Math.floor takes a number, not an array (`xs`): to apply it to each element, use `xs.map(Math.floor)`");
    expect(err(`const s = "2.5"; out(Math.round(s));`)).toBe("Math.round takes a number, not a string (`s`): convert it first, e.g. `Number(s)`");
    expect(err(`const r = null; out(Math.abs(r));`)).toBe("Math.abs takes a number, not null (`r`): if it may be null, check for that first, or give it a default: `(r ?? 0)`");
    expect(err(`const u = [].pop(); out(Math.sqrt(u));`)).toBe("Math.sqrt takes a number, but `u` is undefined. If it may be missing, give it a default: `(u ?? 0)`");
    expect(err(`out(Math.floor());`)).toBe("Math.floor takes a number, but it got none");
    expect(err(`out(Math.pow(2));`)).toBe("Math.pow takes two numbers, but it got only 1");
    expect(err(`out(Math.hypot(3, true));`)).toBe("Math.hypot takes numbers, not a boolean (`true`)");
    expect(err(`out(Math.max(...[1, null]));`)).toBe("Math.max takes numbers, not null (argument 2)");
    expect(err(`out(Math.max(...[[1]]));`)).toBe("Math.max takes numbers, not an array (argument 1): spread it, e.g. `Math.max(...list)`");
    expect(err(`out([1, 2].map(Math.max));`)).toBe("Math.max takes numbers, not an array (argument 3): spread it, e.g. `Math.max(...list)`");
    expect(ok(`out([1.5, 2.7].map(Math.floor)); out(Math.max()); out(Math.hypot()); out(Math.floor(2.5, "extra"));`)).toEqual(["[1,2]", "-Infinity", "0", "2"]);
  });

  it("the player's Count off case: Math.max of an array was NaN, now an error at the call", () => {
    const src = `const left_ranks = neighbors().filter((n) => n.dx < 0).map((n) => n.data.n ?? null);\nfunction rank() { return Math.max(...left_ranks) + 1; }\nout(rank());`;
    expect(err(src, true)).toBe("Math.max takes numbers, not null (argument 1)");
  });
});

describe("certain mistakes are compile errors (docs/jsvm.md, section 1)", () => {
  const lint = (src: string): string => {
    expect(both(src, true).error).toBe("Compile");
    return compileError(src).message;
  };
  const fine = (src: string): void => {
    expect(() => compileError(src)).toThrow(/expected a compile error/);
  };

  it("an array passed straight to Math: the run-time message, at compile time", () => {
    // the player's code, exactly
    const src = `const left_ranks = neighbors().filter(n => n.dx < 0).map(n => n.data.rank ?? null);\nfunction rank() { return Math.max(left_ranks) + 1; }`;
    expect(lint(src)).toBe("Math.max takes numbers, not an array (`left_ranks`): did you mean `Math.max(...left_ranks)`?");
    const e = compileError(src);
    expect([e.line, e.column, e.span]).toEqual([2, 35, "left_ranks".length]);
    expect(lint(`out(Math.min(3, [1, 2]));`)).toBe("Math.min takes numbers, not an array (`[1, 2]`): did you mean `Math.min(3, ...[1, 2])`?");
    expect(lint(`out(Math.floor([1.5].map((x) => x)));`)).toBe("Math.floor takes a number, not an array (`[1.5].map((x) => x)`): to apply it to each element, use `[1.5].map((x) => x).map(Math.floor)`");
    expect(lint(`const ks = Object.keys({ a: 1 }); out(Math.max(ks));`)).toMatch(/^Math\.max takes numbers, not an array \(`ks`\)/);
    expect(lint(`const xs = [1, 2]; const ys = xs.slice(1); out(Math.hypot(ys));`)).toMatch(/^Math\.hypot takes numbers, not an array/);
    expect(lint(`out(Math.pow(pos(), 2));`)).toBe("Math.pow takes two numbers, not an array (`pos()`)");
    expect(lint(`function f() { return Math.abs(xs); } const xs = [1]; out(f());`)).toMatch(/^Math\.abs takes a number, not an array/);
    // and the run-time check says the same, word for word
    expect(runOurs(`const xs = [1, 2]; const f = (v) => Math.max(v); out(f(xs));`).message).toBe("drone:3: Math.max takes numbers, not an array (`v`): did you mean `Math.max(...v)`?"); // line 3: after the test prelude
  });

  it("never flags what isn't certain", () => {
    fine(`const s = "abc"; out(Math.max(s.slice(1).length, s.concat("d").length));`); // strings have slice and concat
    fine(`let xs = [1]; xs = 2; out(Math.max(xs));`); // let can change
    fine(`const xs = [1, 2]; out(Math.max(...xs)); out(Math.floor(1, [2]));`); // spread; floor ignores its second argument
    fine(`function f(xs) { return Math.max(xs); } out(f(3));`); // a parameter could be anything
    fine(`{ const xs = [1]; out(xs); } { const xs = 3; out(Math.max(xs)); }`); // a sibling's const
    fine(`const o = { m: [1] }; out(Math.max(o.m.length)); out(Math.max(...[1], [2].length));`);
    fine(`const xs = [3]; out(xs === xs); const o = {}; out(o !== null);`);
  });

  it("=== and !== against an array or object literal: always false (or true)", () => {
    expect(lint(`const n = neighbors()[0]; out([n.dx, n.dy] === [1, -1]);`)).toBe(
      "this is always false: arrays are compared by identity, not contents. Compare the elements, e.g. `n.dx === 1 && n.dy === -1`, or use `same([n.dx, n.dy], [1, -1])`.",
    );
    expect(lint(`const d = [1, 0]; out(d === [1, 0]);`)).toBe("this is always false: arrays are compared by identity, not contents. Compare the elements, e.g. `d[0] === 1 && d[1] === 0`, or use `same(d, [1, 0])`.");
    expect(lint(`const d = [1, 0]; out([] !== d);`)).toBe("this is always true: arrays are compared by identity, not contents. Compare the elements, e.g. `n.dx !== 1 || n.dy !== -1`, or use `!same([], d)`.");
    expect(lint(`const p = { x: 1 }; out(p === { x: 1, y: 2 });`)).toBe("this is always false: objects are compared by identity, not contents. Compare the fields, e.g. `p.x === 1 && p.y === 2`, or use `same(p, { x: 1, y: 2 })`.");
    expect(lint(`out({} !== pos());`)).toBe("this is always true: objects are compared by identity, not contents. Compare the fields, e.g. `p.x !== 1 || p.y !== 2`, or use `!same({}, pos())`.");
    expect(lint(`const p = { x: 1 }; out(p === { x: 1, y: 2, z: 3, w: 4, more: 5, evenMore: 6 });`)).toMatch(/or use `same\(a, b\)`\.$/);
    expect(compileError(`const d = [1, 0];\nout(1 + (d === [1, 0]));`).span).toBe("d === [1, 0]".length);
  });
});
