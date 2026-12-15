import { expect, test } from "vitest";
import { loadLuaRuntime } from "../../src/vm/index";
import { makeVM } from "./helpers";

const SCRIPT = `
function step()
  -- (a) pairs() order over many string keys (depends on the string hash seed)
  local t = {}
  for i = 1, 200 do t["key" .. i] = i end
  t.alpha, t.beta, t.gamma = 1, 2, 3
  local order = {}
  for k in pairs(t) do order[#order + 1] = k end
  log("pairs", table.concat(order, ","))

  -- (b) math.random in all three call forms
  local r = {}
  for i = 1, 5 do r[#r + 1] = string.format("%a", math.random()) end
  for i = 1, 5 do r[#r + 1] = math.random(100) end
  for i = 1, 5 do r[#r + 1] = math.random(-1000, 1000) end
  r[#r + 1] = math.random(0)
  log("random", table.concat(r, ","))

  -- (c) libm results, printed bit-exactly
  local f = {}
  for _, x in ipairs({0.1, 0.5, 1.7, 3.3, 10.25, 123.456}) do
    f[#f + 1] = string.format("%a %a %a %a %a %a %a %a",
      math.sin(x), math.cos(x), math.tan(x), math.exp(x), math.log(x),
      x ^ 1.37, math.atan(x, 0.3), math.sqrt(x))
  end
  f[#f + 1] = string.format("%a %a %a", math.asin(0.3), math.acos(0.3), math.fmod(10.5, 3.2))
  f[#f + 1] = tostring(math.pi) .. " " .. tostring(1 / 3)
  log("float", table.concat(f, ";"))
end
`;

async function run(seed: number): Promise<string[]> {
  const rt = await loadLuaRuntime();
  // a few other drones first, so heap addresses differ from a lone drone
  for (let i = 0; i < 3; i++) makeVM(rt, "x = {} function step() end", { seed: i });
  const { vm, host } = makeVM(rt, SCRIPT, { seed });
  expect(vm.step()).toMatchObject({ status: "ok" });
  return host.logs;
}

test("same script + seed in fresh runtimes gives identical output", async () => {
  const a = await run(1234);
  const b = await run(1234);
  expect(a).toEqual(b);
  expect(a).toHaveLength(3);
});

test("different seeds give different random sequences (but the same pairs order)", async () => {
  const a = await run(1);
  const b = await run(2);
  expect(a[0]).toEqual(b[0]);
  expect(a[1]).not.toEqual(b[1]);
  expect(a[2]).toEqual(b[2]);
});

test("pairs order does not depend on what else is in the heap", async () => {
  const rt = await loadLuaRuntime();
  const lone = makeVM(rt, SCRIPT, { seed: 5 });
  lone.vm.step();
  const a = await run(5);
  expect(lone.host.logs[0]).toEqual(a[0]);
});

test("outputs match values recorded on the reference build (cross-machine check)", async () => {
  const [pairsLine, randomLine, floatLine] = await run(42);
  // Recorded from this build (identical under Node/V8 and Bun/JavaScriptCore). If one of these changes, determinism
  // broke (hash seed, PRNG seeding or libm), or the build changed on purpose.
  expect(randomLine).toBe(RANDOM_42);
  expect(fnv1a(pairsLine!)).toBe(PAIRS_HASH);
  expect(fnv1a(floatLine!)).toBe(FLOAT_HASH);
});

function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

const RANDOM_42 =
  "random\t0x1.dc9369eecc04ep-1,0x1.cea070426de14p-2,0x1.18011035477f7p-1,0x1.965157f81204bp-1,0x1.3c110ea35f10ap-1,64,7,25,3,24,559,792,-808,854,21,-1260109890143060121";
const PAIRS_HASH = "7c7a85b8";
const FLOAT_HASH = "2b3a32c1";
