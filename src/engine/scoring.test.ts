import { describe, expect, it } from "vitest";
import { bestOf, codeSize, energyOf, luaTokens } from "./scoring";

describe("Lua token count (code size)", () => {
  it("counts names, keywords, numbers, strings and operators; skips comments and whitespace", () => {
    expect(luaTokens("local x = 1")).toEqual(["local", "x", "=", "1"]);
    expect(luaTokens("if a ~= b then return a .. b end")).toEqual(["if", "a", "~=", "b", "then", "return", "a", "..", "b", "end"]);
    expect(luaTokens("f(...)")).toEqual(["f", "(", "...", ")"]);
    expect(codeSize("-- a comment\n  x = 1 -- trailing\n")).toBe(3);
    expect(codeSize("--[[ long\ncomment ]] x = 1 --[==[ another ]] ]==]")).toBe(3);
  });

  it("a whole string literal is one token, whatever it contains", () => {
    expect(luaTokens(`s = "a -- b \\" c"`)).toEqual(["s", "=", `"a -- b \\" c"`]);
    expect(luaTokens("s = 'x' .. [[multi\nline -- not a comment]]")).toHaveLength(5);
    expect(luaTokens("t[ [=[x]=] ]")).toEqual(["t", "[", "[=[x]=]", "]"]);
  });

  it("numbers in every Lua form are single tokens", () => {
    for (const n of ["3", "3.0", "3.1416", "314.16e-2", "0.31416E1", "34e1", "0x0.1E", "0xA23p-4", "0X1P+2", ".5", "0xff"]) {
      expect(luaTokens(`x = ${n}`), n).toEqual(["x", "=", n]);
    }
  });

  it("is total on malformed input", () => {
    expect(codeSize('x = "unterminated')).toBe(3);
    expect(codeSize("--[[ never closed")).toBe(0);
    expect(codeSize("x = @ $")).toBe(4);
    expect(codeSize("")).toBe(0);
  });

  it("reference: the First light starter is 52 tokens", () => {
    const src = `function step()
  local me = plan()[id()]
  local x, y = pos()
  light(me.r, me.g, me.b)
  if y < me.y then
    move(0, 1) -- fly one cell forward
  end
end`;
    expect(codeSize(src)).toBe(52);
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
});
