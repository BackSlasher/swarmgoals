import { describe, expect, it } from "vitest";
import { bestOf, codeSize, energyOf, jsTokens, shownScoreKeys } from "./scoring";

describe("JS token count (code size)", () => {
  it("counts names, keywords, numbers, strings and operators; skips comments and whitespace", () => {
    expect(jsTokens("let x = 1")).toEqual(["let", "x", "=", "1"]);
    expect(jsTokens("if (a !== b) return a + b")).toEqual(["if", "(", "a", "!==", "b", ")", "return", "a", "+", "b"]);
    expect(jsTokens("const [x, y] = pos()")).toEqual(["const", "[", "x", ",", "y", "]", "=", "pos", "(", ")"]);
    expect(codeSize("// a comment\n  x = 1 // trailing\n")).toBe(3);
    expect(codeSize("/* long\ncomment */ x = 1 /* another */")).toBe(3);
  });

  it("semicolons are free: code scores the same with or without them", () => {
    expect(codeSize("let x = 1;\nx += 2;")).toBe(codeSize("let x = 1\nx += 2"));
    expect(jsTokens("x += 2;")).toEqual(["x", "+=", "2"]);
  });

  it("a whole string literal is one token, whatever it contains", () => {
    expect(jsTokens(`s = "a // b \\" c"`)).toEqual(["s", "=", `"a // b \\" c"`]);
    expect(jsTokens("s = 'x' + \"y\"")).toHaveLength(5);
  });

  it("template literals count their pieces, not the backquotes", () => {
    expect(jsTokens("s = `plain`")).toEqual(["s", "=", "plain"]);
    expect(jsTokens("s = `frame ${f}!`")).toEqual(["s", "=", "frame ", "${", "f", "}", "!"]);
  });

  it("numbers in every JS form are single tokens", () => {
    for (const n of ["3", "3.0", "3.1416", "314.16e-2", "0.31416E1", "34e1", ".5", "0xff", "1_000"]) {
      expect(jsTokens(`x = ${n}`), n).toEqual(["x", "=", n]);
    }
  });

  it("is total on malformed input: the rest of the offending line is one token", () => {
    expect(codeSize('x = "unterminated')).toBe(3);
    expect(codeSize('x = "unterminated\ny = 2')).toBe(6);
    expect(codeSize("x = @ $")).toBe(3);
    expect(codeSize("/* never closed")).toBe(1);
    expect(codeSize("")).toBe(0);
  });

  it("reference: the First light starter's code is 57 tokens", () => {
    const src = `function step() {
  const me = plan()[id()];
  const [x, y] = pos();
  light(me.r, me.g, me.b);
  if (y < me.y) {
    move(0, 1); // fly one cell forward
  }
}`;
    expect(codeSize(src)).toBe(57);
  });
});

describe("scores", () => {
  it("energy is cells moved plus LED-on drone-ticks", () => {
    expect(energyOf({ moves: 10, ledTicks: 32 })).toBe(42);
  });

  it("best scores are kept per metric", () => {
    const a = { codeSize: 50, ticks: 100, drones: 8, energy: 300 };
    const b = { codeSize: 70, ticks: 80, drones: 8, energy: 310 };
    expect(bestOf(null, a)).toEqual(a);
    expect(bestOf(a, b)).toEqual({ codeSize: 50, ticks: 80, drones: 8, energy: 300 });
  });

  it("the Drones score is shown only where a level says it can vary", () => {
    expect(shownScoreKeys(undefined)).toEqual(["codeSize", "ticks", "energy"]);
    expect(shownScoreKeys(false)).toEqual(["codeSize", "ticks", "energy"]);
    expect(shownScoreKeys(true)).toEqual(["codeSize", "ticks", "drones", "energy"]);
  });
});
