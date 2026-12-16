# Spike: a strict JS subset instead of Lua

> **Historical.** This is the record of the spike that chose the design; the language has grown since and the gaps in section 3 are closed. The current reference (language, cost model, instruction set, memory, sandbox, snapshots, debugger) is [jsvm.md](jsvm.md).

Status: spike, 2026-12-16. Nothing here replaces Lua yet. The Lua runtime is untouched and stays the default. The JS path is opt-in (`runtime: "js"` in the worker protocol; `?lang=js` in the UI).

**Question:** can drone code be a strict subset of JavaScript, run by our own interpreter in TypeScript, without losing what the Lua build gives us: pausing mid-`step()`, an exact per-tick instruction budget, a memory cap, the debugger and determinism? And is it fast enough?

**Short answer:** yes. Engine ticks run faster than with Lua-in-wasm: gather-500 is 4.8x faster in node and 8.8x in Chromium, and 1-2 is about 2.5x faster. Raw interpretation speed is about the same as Lua's. The costs are owning a compiler and VM (about 3,100 lines, plus tests), instruction counts 1.0 to 2x Lua's for the same logic, and an approximate memory figure.

## 1. What was built

| Piece | Where | Notes |
|---|---|---|
| Parser + subset validator + compiler | `src/jsvm/compile.ts` | acorn (new dependency) parses; pass 1 rejects everything outside the subset, with line and column; pass 2 emits bytecode |
| Bytecode | `src/jsvm/opcodes.ts` | stack machine, inline Int32 operands, 83 opcodes including 16 superinstructions |
| Interpreter | `src/jsvm/vm.ts` | explicit frame stack held as data; `JsDroneVM` implements `DroneVM`, `JsRuntime` implements `LuaRuntime` |
| Builtins | `src/jsvm/builtins.ts` | drone API, deterministic `Math`, `Object.keys/values`, `Array.isArray`, `String`, `Number` |
| Callback array methods | `src/jsvm/prelude.ts` | `map`, `filter`, `find`, `findIndex`, `some`, `every`, `forEach`, `reduce`, written in the subset itself and compiled as hidden bytecode |
| Unit tests | `src/jsvm/jsvm.test.ts` | 50 tests: semantics checked against V8 running the same code, 27 rejection cases, budget pause and resume mid-function, breakpoints and stepping, memory, determinism |
| Engine seam | `src/vm/types.ts`, `src/engine/world.ts` | optional `DroneVM.loadPlan(plan)`: the JS VM takes `plan()` data directly instead of the generated Lua prelude chunk (4 lines in World) |
| Worker seam | `src/worker/protocol.ts`, `runtime.ts`, `host.ts` | `RuntimeKind` gains `"js"`; `verify` takes an optional `runtime` |
| UI flag | `src/main.ts`, `src/ui/editor.ts` | `?lang=js`: puzzle levels run JS on the JS runtime, JS starters, JS highlighting (legacy mode), JS code saved under `<level>:js` keys |
| Levels 1-1 and 1-2 in JS | `src/levels/js/starter/*.js`, `src/levels/js/solutions/*.js` | 0-based ids, so `plan()[id()]` works |
| Level tests | `test/levels/js-levels.test.ts` | both JS solutions pass every test headlessly, the starters don't, and **each JS run is identical to the Lua run of the same solution** (same ticks, energy and final state hash) |
| Worker-level debugger test | `src/worker/host.js.test.ts` | SimHost with the JS runtime: breakpoint, step into and over across the tick boundary, call stack and locals, continue to the goal, verify |
| gather in JS | `scripts/gather.js` | line-for-line port of `gather.lua` for the 500-drone benchmark (also gathers 20 drones in a test) |
| Benchmarks | `bench/workloads.ts`, `bench/jsvm-compare.run.ts`, `bench/browser/` | the same workloads in node (vitest) and in Chromium (a Web Worker, driven over CDP) |

### The subset as built

Accepted: `let`, `const`, function declarations and expressions, single-expression and block arrows, closures (with JS's fresh binding per loop iteration), `if`/`else`, `while`, `for(;;)`, `for…of` (arrays), `break`, `continue`, `return`; numbers, strings, booleans, `null`, `undefined`, template literals, array and object literals (shorthand allowed), member access, destructuring in declarations (`const [x, y] = pos()`, `const {x, y} = me`, holes, renaming); arithmetic, `%`, `<`/`<=`/`>`/`>=`, `===`/`!==`, `&&`, `||`, `!`, `??`, ternary, `+= -= *= /= %=`, `++`/`--`, unary `-`/`+`, `typeof`; `Math.floor/ceil/round/abs/min/max/sign/sqrt/trunc` and `Math.PI`; array `length`, `push`, `pop`, `includes`, `indexOf`, `slice`, `join`, `map`, `filter`, `find`, `findIndex`, `some`, `every`, `forEach`, `reduce`; `Object.keys`, `Object.values`, `Array.isArray`, `String(x)`, `Number(x)`; `arr.length = n` (shrinking only); string `.length` and `s[i]`.

Beyond the brief: `typeof`, `join`, `findIndex`, `forEach`, `Object.keys/values`, `Array.isArray`, `String`, `Number`, `Math.PI`. Each is deterministic and small, and players will reach for them.

Rejected at load, each with a friendly message and a line and column: `var`, `==`, `!=`, `this`, `class`, `new`, `async`/`await`, generators, `try`/`throw`, getters and setters, object methods (`f() {}`; use `f: () => ...`), `eval`, labels, `with`, regular expressions, `delete`, `switch`, `do…while`, `for…in`, spread and rest, default values, optional chaining, `**` (pow is not exact across engines), bitwise operators, `in`, `instanceof`, computed object keys, `__proto__`, `debugger`, the comma operator, assignment to a `const`, use before declaration (textual, same function), and globals such as `window`, `document`, `Date`, `console`, `JSON`, `Map`, `setTimeout`, `fetch` and `Math.random`. Each message says why or what to use instead:

```
drone:2: `var` is not supported: use `let` (or `const` if it never changes) (column 3)
drone:1: `Date` is not available: drones have no clock: count ticks in a variable instead
drone:1: `Math.random()` is not available: use `random()`, which is seeded per drone so every run repeats exactly
drone:1: `Math.sin` is not available. Math has: floor, ceil, round, abs, sign, sqrt, trunc, min, max and PI (they give exactly the same result on every machine)
```

Runtime errors name the expression and suggest names:

```
drone:3: `mee` is not defined; did you mean `me`?
drone:2: cannot read `x` of undefined (`me` is undefined)
drone:2: cannot read `r` of undefined (`v.q` is undefined)     <- inside a map() callback, reported at the player's line
drone:1: `f` is not a function (it is a number)
drone:1: arrays have no method `mapp`; did you mean `map`? (available: push, pop, ...)
drone:1: this value is read-only: it comes from plan() or a neighbour's broadcast; copy it into a new object to change it
```

As in JS, an undefined name is a runtime `ReferenceError`, not a load error. A load-time warning (lint) is cheap to add because the compiler already knows every unresolved name.

Programs run with strict-mode semantics: assigning to an undeclared name is an error, and so is writing to frozen data. Every accepted program is valid JS and means the same thing in V8, with the deviations listed in section 3.

### The drone API in JS

The same functions as in Lua, with JS shapes: `pos()` returns `[x, y]`, `neighbors()` returns an array of `{id, dx, dy, dist, data}`, `plan()` returns frozen data, and `random()` replaces `math.random()`. Ids are **0-based** in JS: `id()` is `0..n-1`, neighbour ids too, and plan rows start at 0, so `plan()[id()]` works. The engine keeps its 1-based ids internally; the adapter subtracts 1. The UI still labels drones from 1 (see section 7).

## 2. How it works

**Values** are plain JS values: numbers, strings, booleans, `null`, `undefined`, arrays and plain objects. So `+`, `<`, `===`, `String(x)` and key order follow JS exactly, because the host engine does them. Functions are `Closure` and `NativeFn` objects whose internals are behind symbol keys, out of reach of any string property name. Property reads go to the object directly and filter out function-valued results, which are inherited methods such as `toString` or `push`. That one check closes the prototype: `__proto__` is refused by name, and no other non-function property on `Object.prototype` or `Array.prototype` is reachable by a string. Host data (`plan()`, broadcast inboxes) is deep-frozen and shared, so a write throws and becomes the "read-only" message.

**Compiler.** acorn produces an ESTree. Pass 1 validates and finds the variables captured by closures. Captured variables live in heap boxes, fresh per loop iteration where JS requires it; all others live in plain stack slots. Pass 2 emits bytecode per function with:
- a line table;
- the source text of every member or call target, for the error messages;
- scope ranges of locals, for the inspector;
- a `LINE` instruction at each statement start, which drives the debugger.

A few superinstructions bring instruction counts near Lua's:
- `GETLP` (local.field);
- fused compare-and-branch (`JLT`, ...);
- `ADDI`/`SUBI`/`MULI`/`MODI` with a small integer constant;
- `ADDL` (`local += expr`);
- `INCL` (`i++`);
- `FOROFL` (a for…of step stored straight into the loop variable);
- `UNPACK`/`UNPACKO` for destructuring.

Conditions compile to jumps (`a && b` never materialises a value), and `while (true)` has no test.

**Interpreter.** There is one value stack per drone: slots, then the expression stack. The frame stack is an array of `{proto, closure, pc, base}`. `run()` is a single `switch` over numeric literal opcodes, keeping `pc`, `sp`, `base` and the budget in locals, and writing them back on calls, pauses and errors. Because all state is data, stopping is just returning from `run()`, and resuming is calling it again:
- **Budget:** checked before every instruction. In `abort` mode the frames are dropped and `step()` starts fresh next tick. In `yield` mode they are kept and the next `step()` continues with a fresh budget. Tested: an interrupted computation finishes with the same result and the same total instruction count as a straight run.
- **Breakpoints and stepping:** `LINE` checks a per-drone breakpoint bitmap (lines 1-8191) and the step mode, with the same depth rules as the Lua glue. step() is depth 1; into, over and out compare frame depths. It pauses *before* the line runs. Resuming skips the pause check once.
- **Call stack, locals, globals:** read from the frames, the slot ranges and the global table. Prelude frames (`Array.map`) show as `[C]`, like Lua C functions. The UI's inspector worked unchanged: frames, locals, `PAUSED`, line links.
- **Determinism:**
  - no clock or `Math.random`;
  - `random()` is the engine's Xoshiro128** seeded per drone;
  - arithmetic is IEEE double;
  - `String(number)`, `Math.round/floor/sqrt` and object key order are exactly specified by ECMAScript, so V8, JavaScriptCore and SpiderMonkey must agree;
  - transcendental functions are excluded.
  - Tested: same seed gives the same state and the same per-tick instruction counts; a different seed differs.

### The instruction cost model

- **Every bytecode instruction costs 1**, except `LINE`, which costs 0: statement boundaries are free, as in Lua, which has no line instructions. So counts are the same with and without the debugger (tested: thousands of pauses, identical counts and state).
- **A call to a builtin costs 1** (the `CALLN`/`CALLM` instruction), as a Lua call into C does.
- **Builtins that do per-element work** (`includes`, `indexOf`, `slice`, `join`, `Object.keys/values`, `Math.min/max`, `log`) cost **1 extra per element** touched. Lua leaves C-side work uncounted; this closes the "free O(n) work" hole that Lua patterns have today.
- **Callback methods** (`map`, `filter`, ...) are bytecode, so their loop and the callback count instruction by instruction. A budget can run out inside a callback and resume there.
- **Superinstructions** cost 1. Adding more of them lowers counts, so the cost model and the instruction set must be frozen together before budgets are tuned per level.

The same logic costs (instructions per drone step):

| Workload | Lua | JS | JS / Lua |
|---|---|---|---|
| 1-2 reference solution (whole run) | 20.7 | 20.4 | 0.98 |
| gather, 500 drones, ticks 1-220 | 1,274 | 2,065 | 1.62 |
| `n = n + 1` forever (per iteration) | 4 | 4 | 1.0 |
| `i = i + 1` on a local (per iteration) | 2 | 2 | 1.0 |
| sum of an 8-element array (per pass) | 49 | 98 | 2.0 |

Lua is register-based: `acc = acc + t[i] * 2` is about 3 instructions where a stack machine needs 6 to 8. The gap is widest in tight loops over arrays and narrowest in API-heavy code. Before the superinstructions, gather cost 2.1x Lua's count; now it costs 1.6x. A register-allocating compiler would close most of the rest. The alternative is to set budgets per language: they are per-level numbers in any case.

**Memory:** an approximate "values held" figure:
- strings: 16 B + length;
- arrays: 32 B + 8 B per element;
- objects: 32 B + 16 B per key;
- closures and boxes: a few words each;
- frozen host data is free.

Allocations add to a counter, and when the counter would pass the cap, the VM measures the reachable set (globals, stack, frames). It throws a memory error only if the live set really is over the cap. So garbage never counts, and the error is deterministic, because the walk depends only on the drone's state. `memoryUsed()` (the inspector) measures without touching the counters, so inspecting can't change a run. The figure is not the Lua allocator's exact byte count, so `memoryCap` values need re-tuning (1-1 shows 128 B used of 524,288).

## 3. What doesn't work, or was skipped

- **Rewind checkpoints:** `JsRuntime` has no `snapshot()`/`restore()` yet, so SimHost falls back to re-simulating from tick 0, like the mock runtime. The VM state is plain data (stack, frames, globals, boxes, RNG state), so a checkpoint is a deep copy with identity preserved: roughly half a day.
- **Code size score** still uses the Lua tokenizer (1-1 in JS scored "112 tok"); acorn's tokenizer would replace it.
- **UI wording:** the inspector prints tables in Lua syntax (`{x = 13, y = 4}`), drones are labelled from 1 while JS ids start at 0, the API docs and hover text are Lua's, `undefined` shows as `nil`/`null` (`LuaValue` has no `undefined`), and the editor uses CodeMirror's legacy JS mode, with no lint of compile errors as you type.
- **Levels 1-3 to 1-6** are not ported; neither are their decoys or the hint-stage tests.
- **Small semantic gaps** against real JS, all at the edges:
  - `String(f)` and `f + ""` give `function name` (JS gives the source text);
  - reading an inherited method as a value (`o.toString`, `arr.push` without calling it) is an error rather than a function;
  - strings have only `.length` and `[i]`;
  - `for…of` and array destructuring accept arrays only (JS accepts any iterable);
  - holes in array literals are rejected, but `arr[i] = v` may extend an array by up to 1,024 elements;
  - `arr.length = n` can only shrink.
- **Not measured:** Firefox and Safari; V8 garbage-collector pauses under sustained allocation at 500 drones (none were visible in the timings).

## 4. Performance

Same workloads, same process, interleaved Lua/JS then JS/Lua, 5 repeats each; medians, with the min-max spread and the 1-minute load average recorded before and after each measurement (16 cores). Timings are engine ticks (`World.run`), so they include the engine's own per-tick work, which is identical for both VMs.

- **(a) crossing-paths (1-2):** the reference solution, 12 drones, full runs to the goal (20 runs per sample).
- **(b) gather-500:** 500 drones, 120x90 map, comm range 4, 200 ticks after 20 warm-up ticks. The JS and Lua runs take different random choices (different RNGs), so the swarms diverge slightly; the instruction counts above show the work is comparable.
- **(c) tight loops:** one drone, budget 100,000 per step, aborted every step (300 steps). Rows show million instructions per second and million loop iterations per second.

### Node 26 (V8), vitest

Load average (1 minute) 1.97-2.35 across the run; 16 cores.

| Workload | VM | ms per tick, median | min-max | load avg 1m | Throughput (medians) |
|---|---|---|---|---|---|
| (a) crossing-paths, 12 drones | Lua | 0.0213 | 0.0176-0.0252 | 1.97-2.34 | |
| | **JS** | **0.0078** | 0.0050-0.0096 | 1.97-2.34 | **2.7x faster** |
| (b) gather-500 | Lua | 42.61 | 42.01-42.74 | 1.97-2.34 | |
| | **JS** | **8.79** | 8.43-9.83 | 2.10-2.35 | **4.8x faster** |
| (c) spin, global counter | Lua | 0.517 | 0.514-0.572 | 2.10-2.35 | 194 M instr/s, 48 M iter/s (4 instr/iter) |
| | JS | 0.339 | 0.328-0.381 | 2.10-2.35 | 295 M instr/s, 74 M iter/s (4 instr/iter) |
| (c) spin, local counter | Lua | 0.414 | 0.410-0.425 | 2.10-2.35 | 242 M instr/s |
| | JS | 0.450 | 0.440-0.475 | 2.10-2.35 | 222 M instr/s |
| (c) array sum | Lua | 0.492 | 0.467-0.513 | 2.10-2.35 | 203 M instr/s, 4.1 M passes/s (49 instr/pass) |
| | JS | 0.419 | 0.413-0.430 | 2.10-2.35 | 239 M instr/s, 2.4 M passes/s (98 instr/pass) |

In (c) a tick is one step() that burns the whole 100,000-instruction budget.

### Chromium 158 (V8 15.8), in a Web Worker, over CDP

Load average 2.49 at the start, 3.04 at the end (`uptime`; the browser can't read it); 16 cores. `performance.now()` in a worker is coarsened to 0.1 ms, so (a) times whole runs of about 150 ticks.

| Workload | VM | ms per tick, median | min-max | Throughput (medians) |
|---|---|---|---|---|
| (a) crossing-paths, 12 drones | Lua | 0.0157 | 0.0148-0.0359 | |
| | **JS** | **0.0069** | 0.0057-0.0121 | **2.3x faster** |
| (b) gather-500 | Lua | 80.51 | 79.67-82.59 | |
| | **JS** | **9.20** | 9.00-9.31 | **8.8x faster** |
| (c) spin, global counter | Lua | 0.608 | 0.587-0.608 | 165 M instr/s, 41 M iter/s |
| | JS | 0.458 | 0.435-0.475 | 218 M instr/s, 55 M iter/s |
| (c) spin, local counter | Lua | 0.422 | 0.417-0.435 | 237 M instr/s |
| | JS | 0.532 | 0.522-0.565 | 188 M instr/s |
| (c) array sum | Lua | 0.483 | 0.467-0.493 | 207 M instr/s, 4.2 M passes/s |
| | JS | 0.477 | 0.453-0.487 | 210 M instr/s, 2.1 M passes/s |

Lua's gather-500 is about twice as slow in Chromium as in node (80 vs 43 ms per tick). Each run creates a fresh wasm module, as the game does per world (`src/worker/runtime.ts`), so wasm tier-up or JS-to-wasm call overhead in the worker are the likely suspects; this was not investigated.

### Reading the numbers

**Headline:**
- gather-500: JS **8.8 ms per tick in node, 9.2 in Chromium**; Lua 42.6 and 80.5. At 20 ticks per second, 500 drones in JS use under a fifth of the frame budget, where Lua used most of it.
- 1-2: JS 0.008 ms per tick against Lua's 0.02. Both are negligible.
- Raw interpretation: JS 188-295 M instructions per second, Lua 165-242 M. Per instruction the two are level; JS is ahead on global variables and behind on a local counter.

- **Engine ticks are faster in JS** mostly because the JS VM shares values with the engine: `neighbors()` returns the engine's objects, with no encoding into wasm memory and no Lua tables built. Lua's gather cost is dominated by that marshalling (docs/design.md, M1).
- **Raw interpretation** in V8 is about as fast as Lua compiled to wasm, per instruction. JS executes twice as many instructions for the same array-heavy logic, so useful work per second in the array loop is 50-60% of Lua's.
- **One trap:** `case O.ADD:` (an imported constant) instead of `case 33:` made the interpreter 80x slower (2 M instr/s) under vitest. Non-literal case labels are compared one by one, and vitest's module transform makes every reference a getter call. The switch uses numeric literals, and a test keeps them in sync with `opcodes.ts`.

## 5. In-browser debugger (deliverable 3)

The full game UI runs 1-1 in JS with `?lang=js#/first-light`. `bench/browser/ui-debug-cdp.mjs` drives it in its own Chromium window:
1. It seeds the solution and a breakpoint on line 11 (`move(1, 0)`) and presses Run.
2. The UI pauses at "line 11 · drone #8". The Drone tab shows `step() line 11` with locals `me {x = 13, y = 4, r = 255, g = 70, b = 40}`, `x 11`, `y 4`, and `PAUSED`.
3. Step over leaves `step()` and follows the drone to "line 5" of the next tick; the next step reaches line 6.
4. Continue runs to the goal, and the automatic check verifies on the JS runtime: "Solved!", 1 of 1 test, goal at tick 18.

Screenshot: `docs/jsvm-spike-debugger.png`. The same flow is a headless test at the worker level (`src/worker/host.js.test.ts`).

## 6. Risks

1. **We own a compiler and a VM.** About 1,700 lines of compiler and builtins plus 1,300 of interpreter; Lua's VM is battle-tested. Mitigation:
   - differential testing against V8: every accepted program must give V8's results, which the test helper `sameAsJs` already does; a generator of random subset programs would make it a fuzzer;
   - strict validation, so the surface stays small.
2. **"Valid JS with JS semantics" is a promise players will test.** Players will paste JS from elsewhere and expect it to work. Each rejection needs a good message, and each accepted construct must match V8 exactly. The gaps in section 3 are small but real.
3. **Instruction counts differ from Lua's** (1.0-2x), and they move whenever a superinstruction is added. Freeze the instruction set before tuning level budgets, or count something more stable, such as statements plus calls plus loop iterations.
4. **Cross-engine determinism** rests on ECMAScript's exactly specified operations. It holds for the subset as built. Adding `Math.sin`, `**` or sorting with a comparator would need our own implementations, as Lua's musl libm in wasm gives today.
5. **The memory figure is approximate** (a reachability walk at trigger points). It is deterministic, but it is not bytes. A walk at 500 drones with large heaps costs time; it runs only when a drone's allocations since the last walk exceed its remaining headroom.
6. **Sandboxing is ours.** There is no wasm wall. Player values are host JS values, so any path from a player value to a host object is an escape. Audited: internals behind symbols, function-valued reads filtered, `__proto__` refused, host data frozen, `pos()` and `neighbors()` fresh per call. This needs a careful review and tests before release.
7. **Bundle:** acorn adds 118 kB minified (35 kB gzipped) to the worker, and to the main thread if the editor lints with it. A hand-written parser for the subset would be smaller but is more to own.
8. **Debugger granularity** is the statement (a `LINE` per statement start), not every source line of a multi-line expression. Lua's line hook fires per line.

## 7. Estimate for a full switch

| Work | Estimate |
|---|---|
| Port levels 1-3..1-6: starters, solutions, decoys, nudges and hints that quote Lua syntax, briefings | 1.5-2 days |
| 0-based ids everywhere: World, snapshots, UI labels, animals (id 0 = duck), assigned cells in level JSON, crash texts, all tests that assume 1-based | 1-2 days |
| Inspector and debugger UI: JS-style value printing, `undefined` in the protocol (`LuaValue`), frame kinds, plan "Copy as JS" | 1 day |
| Rewind checkpoints for the JS runtime, with the existing rewind tests | 0.5-1 day |
| Editor: `@codemirror/lang-javascript`, call highlighter keywords, live lint from the validator, API docs and hover rewritten for JS (`[x, y]`, `Math.floor`, 0-based ids) | 1.5-2 days |
| Scoring: JS token count; re-tune each level's instruction budget and memory cap | 0.5-1 day |
| Tests: hint stages, decoys, levels, verify, debugger integration on JS; a differential fuzzer against V8 | 2-3 days |
| Interpreter hardening: semantics review, sandbox review, error message polish, likely additions (`Object.entries`, a deterministic `sort`, a few string methods) | 2 days |
| Remove Lua: `native/`, `src/vm/generated/`, `src/vm/index.ts`, the Lua plan prelude, Lua-only tests (`test/vm`, M1 integration), docs/design.md sections | 1 day |
| **Total** | **about 11-15 working days (2.5-3 weeks)** |

## Reproducing

```sh
npx vitest run src/jsvm test/levels/js-levels.test.ts src/worker/host.js.test.ts
REPEATS=5 npx vitest run -c bench/vitest.config.ts --silent=false          # node table
BENCH_DIST=/tmp/benchdist npx vite build -c bench/browser/vite.config.ts   # browser bundle
(cd /tmp/benchdist && python3 -m http.server 8765 --bind 127.0.0.1) &
node bench/browser/cdp-run.mjs "http://127.0.0.1:8765/index.html?repeats=5"
npx vite build --outDir /tmp/appdist && (cd /tmp/appdist && python3 -m http.server 8766 --bind 127.0.0.1) &
node bench/browser/ui-debug-cdp.mjs http://127.0.0.1:8766 src/levels/js/solutions/first_light.js /tmp
```
