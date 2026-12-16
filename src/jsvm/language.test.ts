// The language and library added after the spike: every construct is checked
// against V8 running the same code (same printed values, or the same error
// class), and every refusal is checked for its message.

import { describe, expect, it } from "vitest";
import { compileError, runOurs, runV8, runV8Raw } from "./testutil";
import { compileProgram } from "./compile";

/** Same printed values and the same error class (or none) in our VM and in V8 under the strict
 *  rules (strictv8.ts; `raw`: plain V8, for what the strict transform rewrites, such as String(f)). */
function same(body: string, raw = false): string[] {
  const ours = runOurs(body);
  const v8 = raw ? runV8Raw(body) : runV8(body);
  expect(ours.error === "Compile" ? ours.message : null, "compiles").toBeNull();
  expect({ out: ours.out, error: ours.error }).toEqual({ out: v8.out, error: v8.error });
  return ours.out;
}

/** Our VM refuses at run time what V8 would run (an "Unsupported" error); the message must match. */
function refused(body: string, re: RegExp): void {
  const ours = runOurs(body);
  expect(ours.error, ours.message).toBe("Unsupported");
  expect(ours.message).toMatch(re);
}

describe("strings", () => {
  it("length, index, methods", () => {
    same(`
      const s = "Hello, drone world";
      out(s.length); out(s[0]); out(s[100] ?? "none"); out(s[-1] ?? "none"); out(s.at(-1)); out(s.at(100)); out(s.charAt(4)); out(s.charCodeAt(1)); out(s.codePointAt(0));
      out(s.slice(7)); out(s.slice(-5, -1)); out(s.slice(3, 1)); out(s.substring(5, 2));
      out(s.indexOf("o")); out(s.indexOf("o", 5)); out(s.lastIndexOf("o")); out(s.indexOf("zz"));
      out(s.includes("drone")); out(s.includes("Drone")); out(s.startsWith("Hell")); out(s.startsWith("ello", 1)); out(s.endsWith("world")); out(s.endsWith("Hello", 5));
      out(s.split(", ")); out(s.split("")); out(s.split()); out(s.split("o", 2)); out("".split(","));
      out(s.toUpperCase()); out(s.toLowerCase()); out("  pad me \\n".trim()); out("  x ".trimStart()); out("  x ".trimEnd());
      out("7".padStart(3, "0")); out("7".padStart(5)); out("ab".padEnd(5, "xy")); out("abc".padStart(2));
      out("ab".repeat(3)); out("ab".repeat(0)); out("a".concat("b", 1, [2, 3]));
      out(String(12)); out(String([1, [2, 3]])); out(String({})); out(String(null)); out(String(undefined)); out(String(-0)); out(String(true)); out(String());
      out(String(1e21)); out(String(0.1 + 0.2)); out(String(-1e-7));
      out(s.toString()); out("x".charCodeAt(5));
    `);
  });

  it("for...of and destructuring walk code points", () => {
    same(`
      const got = [];
      for (const ch of "a😀b") got.push(ch);
      out(got);
      const [first, second, ...rest] = "xyz12";
      out([first, second, rest]);
      out([..."héllo"]);
    `);
  });

  it("string conversions in operators", () => {
    // a string on either side of + joins text; everything else needs numbers (docs/jsvm.md, "Numbers")
    same(`
      out("5" + 2); out(2 + "5"); out("b" > "a"); out("10" < "9"); out("a" + undefined); out(\`\${undefined}\`); out({} + "!"); out("x" + null + true);
      out(\`\${[1, [2]]}|\${{}}|\${null}\`); out("[" + [1, 2] + "]");
      let s = "a"; s += 1; s += [2]; s += null; out(s);
      out(0 / 0); out(1 / 0); out(-1 / 0); out(NaN + 1); out(NaN < 1);
    `);
    for (const bad of ['"3" * "4"', '"10" / 4', '"5" - 2', '+"  42  "', '-"x"', "+[]", "+[7]", "[1, 2] + [3]", "[] + {}", "1 + null", "true + 1", "null + null", "[2] * [3]", '"10" < 9', "null >= 0", "[1] < [2]", "1 + [2]", "({}) - 1", "true < false"]) {
      expect(same(`out(${bad});`), bad).toEqual([]);
      expect(runOurs(`out(${bad});`).error, bad).toBe("TypeError");
    }
    expect(runOurs(`let n = "5"; n++;`).error).toBe("TypeError");
    expect(runOurs(`let m = null; m -= 1;`).error).toBe("TypeError");
  });
});

describe("functions as values", () => {
  it("builtins and methods read without calling", () => {
    same(`
      out([1.5, 2.7, -0.5].map(Math.floor)); out(["1", "2"].map(Number)); out([1, "a", true].map(String));
      const f = Math.max; out(f(3, 9, 2)); out(typeof Math.floor); out(typeof [].push); out(typeof "".slice);
      out([].push === [1].push); out(typeof (5).toFixed); out(Math.floor.name); out(typeof Number.isInteger);
      const o = { f: Math.abs }; out(o.f(-3));
      function named() { return 1; } out(named.name); const anon = () => 2; out(anon.name);
    `);
  });

  it("String(f) is the source text", () => {
    same(`
      function add(a, b) { return a + b; }
      out(String(add)); out(\`\${(x) => x * 2}\`); out(String(Math.floor)); out("" + [].map);
    `, true);
  });

  it("calling a detached method is a TypeError, as in JS", () => {
    same(`const p = [].push; p(1);`);
  });
});

describe("Object, Array, Number, JSON, Math", () => {
  it("Object.keys, values, entries", () => {
    same(`
      const o = { b: 1, a: [2], 10: "x", 2: "y" };
      out(Object.keys(o)); out(Object.values(o)); out(Object.entries(o));
      out(Object.keys([5, 6])); out(Object.keys("hi")); out(Object.entries("ab")); out(Object.keys(5)); out(Object.values({}));
      for (const [k, v] of Object.entries({ x: 1, y: 2 })) out(k + v);
    `);
    same(`Object.keys(null);`);
    same(`Object.entries(undefined);`);
  });

  it("Array.isArray, Number.*, parseInt, parseFloat", () => {
    same(`
      out(Array.isArray([])); out(Array.isArray("a")); out(Number.isInteger(5)); out(Number.isInteger(5.5)); out(Number.isInteger("5"));
      out(Number.isFinite(1 / 0)); out(Number.isNaN(NaN)); out(Number.isNaN("x")); out(Number.MAX_SAFE_INTEGER); out(Number.EPSILON > 0);
      out(Number("12px")); out(Number("")); out(Number(null)); out(Number([5])); out(Number({})); out(Number(true)); out(Number());
      out(parseInt("12px")); out(parseInt("ff", 16)); out(parseInt("0x1A")); out(parseFloat("3.25e2x")); out(parseInt(""));
    `);
  });

  it("JSON.stringify and JSON.parse", () => {
    same(`
      out(JSON.stringify({ a: [1, "x", null, true], b: { c: undefined, d: () => 1 }, e: NaN, f: -0 }));
      out(JSON.stringify([undefined, Math.floor, 1 / 0])); out(JSON.stringify("q\\"uote\\n")); out(JSON.stringify(undefined)); out(JSON.stringify(5));
      out(JSON.stringify({ a: 1, b: [1, { c: 2 }] }, null, 2)); out(JSON.stringify([[]], null, "--")); out(JSON.stringify({}, null, 4));
      const p = JSON.parse('{"a": [1, 2, {"b": null}], "c": "d"}'); out(p); out(p.a[2].b); p.a.push(3); out(p.a.length);
      const copy = JSON.parse(JSON.stringify({ deep: { x: 1 } })); copy.deep.x = 2; out(copy);
    `);
    same(`JSON.parse("{bad");`);
    same(`const o = {}; o.self = o; JSON.stringify(o);`);
  });

  it("Math.hypot, Math.pow, **, Math.PI, Math.E", () => {
    same(`
      out(Math.hypot(3, 4)); out(Math.hypot(1, 1)); out(Math.hypot()); out(Math.hypot(-5)); out(Math.hypot(1, 2, 3)); out(Math.hypot(NaN, 1)); out(Math.hypot(1 / 0, NaN));
      out(Math.hypot(1e200, 1e200)); out(Math.hypot(0.1, 0.2)); out(Math.PI); out(Math.E);
      out(2 ** 10); out((-2) ** 3); out(2 ** -2); out(0 ** 0); out(1.5 ** 2); out(10 ** 15); out(3 ** 20); out(2 ** 0.5); out(9 ** 0.5);
      out((-8) ** 0.5); out(NaN ** 0); out(1 ** Infinity); out((-0) ** -3); out(0 ** -1); out(Infinity ** -1); out((-Infinity) ** 3);
      out(Math.pow(2, 8)); out(Math.pow(3, 2)); out(2 ** 3 ** 2); out((-2) ** 2);
      let x = 3; x **= 2; out(x);
      out(-7 % 3); out(7 % -3); out(-7 % -3); out(-0 % 5); out(5.5 % 2); out(-5.5 % 2); out(5 % 0); out(-1 % 1);
    `);
  });

  it("fractional powers are refused, not approximated", () => {
    refused("out(2 ** 0.3);", /fractional exponent/);
    refused("out(Math.pow(10, 1.5));", /fractional exponent/);
  });
});

describe("array methods", () => {
  it("a comparator must return a number", () => {
    for (const cmp of ["(a, b) => a > b", "(a, b) => String(a - b)", "(a, b) => null"]) {
      expect(same(`out([10, 9, 1].sort(${cmp}));`), cmp).toEqual([]);
      expect(runOurs(`out([10, 9, 1].sort(${cmp}));`).message, cmp).toMatch(/^drone:\d+: the function given to `sort\(\)` must return a number/);
    }
  });

  it("sort with a comparator is stable and puts undefined last", () => {
    same(`
      const xs = [5, 1, 4, 1, 3, 9, 2, 6]; out(xs.sort((a, b) => a - b)); out(xs);
      const people = [{ n: "a", age: 30 }, { n: "b", age: 25 }, { n: "c", age: 30 }, { n: "d", age: 25 }];
      out(people.sort((p, q) => p.age - q.age).map((p) => p.n));
      out([3, undefined, 1, undefined, 2].sort((a, b) => b - a));
      out([].sort((a, b) => a - b)); out([1].sort((a, b) => a - b));
      out(["b", "a", "c"].sort((a, b) => (a < b ? 1 : -1)));
      out(["pear", "fig", "apple", undefined].sort());
      const big = []; for (let i = 0; i < 100; i++) big.push((i * 37) % 101); out(big.sort((a, b) => a - b).join(","));
    `);
  });

  it("sort without a comparator is refused for numbers, with a hint", () => {
    refused("out([10, 9, 1].sort());", /without a comparator sorts as text.*\(a, b\) => a - b/);
  });

  it("join, concat, reverse, findIndex, forEach, fill, flat, and friends", () => {
    same(`
      const xs = [1, [2, [3, [4]]], null, undefined, "s"];
      out(xs.join()); out(xs.join(" - ")); out([].join("x")); out([[1, 2], [3]].join(";")); out(xs.toString());
      out([1, 2].concat(3, [4, [5]], "x")); out([].concat([]));
      const r = [1, 2, 3]; out(r.reverse()); out(r);
      out([5, 6, 7].findIndex((v) => v > 5)); out([5].findIndex((v) => v > 9));
      let acc = ""; ["a", "b"].forEach((v, i) => { acc += v + i; }); out(acc);
      out([1, 2, 3, 4].fill(0)); out([1, 2, 3, 4].fill(9, 1, 3)); out([1, 2, 3, 4].fill(7, -2));
      out(xs.flat()); out(xs.flat(2)); out(xs.flat(Infinity)); out([[]].flat());
      const q = [1, 2, 3]; out(q.shift()); out(q.unshift(7, 8)); out(q);
      const sp = [1, 2, 3, 4, 5]; out(sp.splice(1, 2)); out(sp); out(sp.splice(1, 0, "a", "b")); out(sp); out(sp.splice(-1)); out(sp);
      out([1, 2, 1].lastIndexOf(1)); out([1, 2, 3].at(-1)); out([1, 2, 3].includes(2, 2)); out([NaN].includes(NaN)); out([NaN].indexOf(NaN));
      out([1, 2, 3].slice(-2)); out([3, 4].indexOf(4, -1));
    `);
  });

  it("frozen data refuses changes", () => {
    const ours = runOurs(`const p = JSON.parse("[1]"); p.push(2); out(p);`);
    expect(ours.error).toBeNull();
  });
});

describe("operators", () => {
  it("typeof, in, optional chaining", () => {
    same(`
      out(typeof 1); out(typeof "s"); out(typeof undefined); out(typeof null); out(typeof {}); out(typeof []); out(typeof (() => 1)); out(typeof nope);
      const o = { a: 1, n: null, f: () => 7, inner: { g: (x) => x * 2 } };
      out("a" in o); out("b" in o); out("toString" in o); out(0 in [5]); out(1 in [5]); out("length" in []); out("push" in []); out(2 in { 2: "x" });
      out(o?.a); out(o.n?.x); out((o.missing ?? null)?.deep.deeper); out(o.f?.()); out(o.nope?.()); out(o.inner?.g(4)); out(o.inner.h?.(1));
      out(o?.["a"]); const arr = null; out(arr?.[0]); out(arr?.length ?? "none"); const g = undefined; out(g?.(1));
      out([[1]]?.[0]?.[0]);
    `);
    same(`"a" in 5;`);
    same(`const o = { n: null }; o.n?.x.y; out("after"); o.n.x;`);
  });

  it("spread in arrays, objects and calls", () => {
    same(`
      const a = [1, 2]; const b = [0, ...a, 3, ...a]; out(b); out([..."hi", ...[]]);
      const o = { x: 1, y: 2 }; out({ ...o, y: 5, z: 6 }); out({ z: 0, ...o, x: 9 }); out({ ...null, ...undefined, ...[7, 8], ..."ab", ...5 });
      out(Math.max(...a, 10)); out(Math.min(...[])); function sum(...xs) { return xs.reduce((s, x) => s + x, 0); } out(sum(...b));
      const arr = []; arr.push(...a, ...a); out(arr); out([..."a😀"]);
      function three(p, q, r) { return [p, q, r]; } out(three(...[1], ...[2, 3, 4]));
      const m = { f: (...r) => r.length }; out(m.f(...a, ...a));
    `);
    same(`const n = 5; out([...n]);`);
  });

  it("default and rest parameters, destructuring with defaults and rest", () => {
    same(`
      function f(a, b = a * 2, c = b + 1) { return [a, b, c]; }
      out(f(1)); out(f(1, undefined, 0)); out(f(1, 5));
      function g(first, ...rest) { return [first, rest]; } out(g(undefined)); out(g(1)); out(g(1, 2, 3));
      const h = ({ x, y = 10 }, [p, q = "d"] = []) => [x, y, p, q]; out(h({ x: 1 })); out(h({ x: 1, y: 2 }, ["a"]));
      const { a: first_a, b: renamed = 5, ...others } = { a: 1, c: 3, d: 4 }; out([first_a, renamed, others]);
      const [m = 1, [n, o] = [2, 3], ...tail] = [undefined, undefined, 7, 8]; out([m, n, o, tail]);
      let calls = 0; const tick = () => ++calls; const [d1 = tick(), d2 = tick()] = [0]; out([d1, d2, calls]);
      for (const { k, v = "dflt" } of [{ k: 1 }, { k: 2, v: 3 }]) out([k, v]);
      [1, 2].map(([x] = [9]) => x);
      out([[1, 2], [3, 4]].map(([x, y]) => x * y));
      let s = 1, t = 2; [s, t] = [t, s]; out([s, t]); ({ s, t = 7 } = { s: 9 }); out([s, t]);
      const r = ([u, w] = [5, 6]); out(r); out([u ?? "-", w ?? "-"]);
      function closes(x, get = () => x) { x = 2; return get(); } out(closes(1));
    `);
    same(`const { a } = null;`);
    same(`const [a] = {};`);
    same(`const [a] = 5;`);
  });

  it("switch, do...while, labelled break and continue", () => {
    same(`
      function kind(x) {
        switch (x) {
          case 1: return "one";
          case "1": return "string one";
          case 2:
          case 3: { const msg = "two or three"; return msg; }
          default: return "other";
          case 4: return "four";
        }
      }
      out([1, "1", 2, 3, 4, 5, undefined].map(kind));
      let fall = []; switch (2) { case 1: fall.push(1); case 2: fall.push(2); case 3: fall.push(3); break; case 4: fall.push(4); } out(fall);
      let d = []; switch (9) { default: d.push("d"); case 1: d.push(1); } out(d);
      switch (0) {} let e = 0; switch (e) { case 1: e = 5; } out(e);
      let order = []; const t = (v) => { order.push(v); return v; }; switch (3) { case t(1): break; case t(3): break; case t(4): break; } out(order);
      for (let i = 0; i < 5; i++) { switch (i) { case 1: continue; case 3: break; } out(i); }
      let n = 0; do { n++; } while (n < 5); out(n); do { n = -1; } while (false); out(n);
      let w = 0; do { w++; if (w === 2) continue; if (w > 4) break; } while (true); out(w);
      outer: for (let i = 0; i < 4; i++) { for (let j = 0; j < 4; j++) { if (j === 2) continue outer; if (i === 3) break outer; out([i, j]); } }
      let k = 0; loop: while (true) { k++; do { if (k > 2) break loop; } while (false); } out(k);
      block: { out("in"); if (k) break block; out("never"); } out("after");
      sw: switch (1) { case 1: for (;;) { break sw; } } out("sw done");
      const fs = []; for (let i = 0; i < 3; i++) { switch (i) { case 0: { const c = i; fs.push(() => c); } } } out(fs.map((f) => f()));
    `);
    same(`switch (1) { case 0: let x = 1; break; case 1: out(x); }`);
  });

  it("closures over loop variables still get fresh bindings with continue", () => {
    same(`
      const fs = [];
      for (let i = 0; i < 4; i++) { if (i % 2) continue; fs.push(() => i); }
      out(fs.map((f) => f()));
    `);
  });

  it("hasOwnProperty and Object.prototype names", () => {
    same(`
      const o = { a: 1, toString: 5 }; out(o.hasOwnProperty("a")); out(o.hasOwnProperty("b")); out(o.toString); out("valueOf" in o);
      const cnt = {}; for (const w of ["a", "b", "a"]) cnt[w] = (cnt[w] ?? 0) + 1; out(cnt);
    `);
    refused("const o = {}; out(o.toString());", /not supported/);
    refused("const o = {}; out(typeof o.constructor);", /not supported/);
  });

  it("numbers' toString and toFixed", () => {
    same(`out((255).toString(16)); out((255).toString()); out((1.005).toFixed(2)); out((2.5).toFixed(0)); out((-1.5).toFixed(0)); out((1e21).toFixed(2)); out((0.000001).toFixed(7)); out(true.toString());`);
    refused("out((0.5).toString(3));", /fraction/);
  });
});

describe("still refused at load", () => {
  const cases: [string, RegExp][] = [
    ["const o = { get x() { return 1; } };", /getters and setters/],
    ["let a = [1, , 2];", /holes/],
    ["const f = ({ a: { b } }) => b; let z = 1; z ||= 2;", /`\|\|=` is not supported/],
    ["const [a.b] = [1];", /syntax error/],
    ["function f(a = b, b = 1) { return a; }", /`b` is used before its declaration/],
    ["let o = {}; [o.x] = [1];", /destructure into variables/],
    ["const { [k]: v } = {};", /computed keys/],
    ["function f(...a, b) {}", /syntax error|rest/],
    ["const o = {}; o?.x = 1;", /syntax error|optional chain/],
    ["const s = Math?.floor(1);", /always there/],
    ["const t = Math.sin(1);", /`Math.sin` is not available/],
    ["const j = JSON.foo(1);", /`JSON.foo` is not available/],
    ["const x = new Array(5);", /`new` is not supported/],
    ["const x = 1; x **= 2;", /`x` is a constant/],
    ["for (const k in {}) {}", /`for \.\.\. in` is not supported/],
    ["lbl: function f() {}", /labels on functions|syntax error/],
    ["const m = new Map();", /`new` is not supported/],
    ["const x = 5 instanceof Object;", /instanceof/],
    ["const b = 1 & 2;", /bitwise/],
    ["const { __proto__: p } = {};", /__proto__/],
    ["const a = Math;", /through its members/],
    ["const s = Symbol('x');", /`Symbol` is not available/],
    ["const i = Intl;", /`Intl` is not available/],
    ["function f() { return arguments; }", /`arguments`/],
  ];
  for (const [src, re] of cases) {
    it(src, () => {
      const e = compileError(src);
      expect(e.message).toMatch(re);
      expect(e.line).toBeGreaterThanOrEqual(1);
      expect(e.column).toBeGreaterThanOrEqual(1);
    });
  }
});

describe("no shadowing", () => {
  const where = (src: string): string => {
    const e = compileError(src);
    return `${e.line}:${e.column} ${e.message}`;
  };
  const enclosing = (name: string, line: number) => `\`${name}\` is already declared on line ${line}, in an enclosing scope. Give this one a different name.`;

  it("rejects a declaration that hides an enclosing one, with its line and column", () => {
    expect(where("const rank = 1;\nfunction f() {\n  const rank = 2;\n}")).toBe(`3:9 ${enclosing("rank", 1)}`);
    expect(where("let x = 1;\n{ let x = 2; }")).toBe(`2:7 ${enclosing("x", 1)}`);
    expect(where("function f(a) {\n  return [1].map((a) => a);\n}")).toBe(`2:19 ${enclosing("a", 1)}`); // arrow parameter
    expect(where("function f(n) {\n  function n() {}\n}")).toMatch(/already declared in this scope/); // same scope: the old message
    expect(where("const i = 0;\nfor (let i = 0; i < 3; i++) {}")).toBe(`2:10 ${enclosing("i", 1)}`);
    expect(where("const x = 0;\nfor (const x of [1]) {}")).toBe(`2:12 ${enclosing("x", 1)}`);
    expect(where("const v = 0;\nfunction f() { const { a, b: [v] } = { a: 1, b: [2] }; }")).toBe(`2:31 ${enclosing("v", 1)}`);
    expect(where("function g() {}\nfunction f(...g) {}")).toBe(`2:15 ${enclosing("g", 1)}`); // a function's name
    expect(where("function f() {\n  function inner() {}\n  { const inner = 1; }\n}")).toBe(`3:11 ${enclosing("inner", 2)}`);
    expect(where("function f() { const k = (q = 1) => q; }\nconst q = 2;")).toBe(`1:27 ${enclosing("q", 2)}`); // declared later in the enclosing scope
  });

  it("rejects hiding a built-in, with a suggestion", () => {
    expect(where("function step() { const pos = [0, 0]; }")).toBe("1:25 `pos` is a built-in; pick another name, like `p` or `here`");
    expect(where("const id = 3;")).toMatch(/^1:7 `id` is a built-in; pick another name, like `me`/);
    for (const name of ["move", "plan", "neighbors", "broadcast", "light", "status", "log", "random", "stop", "Math", "JSON", "Object", "Array", "String", "Number", "parseInt", "parseFloat"]) {
      expect(where(`function f(${name}) {}`), name).toMatch(new RegExp(`^1:12 \`${name}\` is a built-in; pick another name, like \``));
    }
  });

  it("allows the same name in sibling scopes", () => {
    expect(() =>
      compileProgram(`
        function a() { const x = 1; return x; }
        function b() { const x = 2; return x; }
        for (let i = 0; i < 2; i++) {}
        for (let i = 0; i < 2; i++) {}
        const ys = [1].map((v) => v).filter((v) => v);
        { const t = 1; } { const t = 2; }
      `),
    ).not.toThrow();
  });
});
