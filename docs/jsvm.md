# The drone JS VM (`src/jsvm/`)

Drone code is a strict subset of JavaScript, compiled to bytecode and run by our own interpreter in TypeScript. Every accepted program is valid JS and means what it means in V8. The few deliberate deviations are listed in section 8. A differential fuzzer checks this against V8 (section 9).

This document is the reference: the language, the cost model and instruction set (frozen), memory accounting, the sandbox, snapshots, and debugger line events. The spike that chose this design, with its comparison against the previous runtime and browser numbers, is in [jsvm-spike.md](jsvm-spike.md).

| Piece | File |
|---|---|
| Parser (acorn), subset validator, compiler | `compile.ts` |
| Instruction set (frozen) | `opcodes.ts` |
| Interpreter, `JsDroneVM`, `JsRuntime`, snapshots | `vm.ts` |
| Values, conversions, errors | `values.ts` |
| Builtins: drone API, `Math`, `Object`, `Array`, `Number`, `JSON`, string, number and array methods | `builtins.ts` |
| `pow` (correctly rounded) and `hypot` (V8's algorithm) | `mathx.ts` |
| Callback array methods and `sort`, written in the subset | `prelude.ts` |
| Fuzzer (generator + comparison with V8) | `fuzz.ts`, `testutil.ts` |

Tests: `language.test.ts` (each construct against V8, each refusal), `jsvm.test.ts` (spike tests: budget, debugger, memory, determinism), `sandbox.test.ts`, `snapshot.test.ts`, `debugger.test.ts` (multi-line statements), `costs.test.ts` (pinned instruction counts), `mathx.test.ts`, `fuzz.test.ts`.

## 1. The language

**Accepted.**

Declarations and functions:
- `let` and `const`;
- function declarations and expressions, and arrows;
- closures, with a fresh binding per loop iteration as JS requires;
- default parameters, which may refer to earlier ones;
- rest parameters (`...args`);
- destructuring patterns in parameters, declarations, `for…of` and assignments. Patterns may nest and take defaults and rest (`const {a, b: c = 1, ...more} = o`, `[x, [y] = []] = arr`, `[a, b] = [b, a]`).

Statements:
- `if`/`else`, `while`, `do…while`, `for(;;)`, `for…of` (arrays and strings, by code point);
- `switch` with fall-through and `default` anywhere;
- `break`, `continue`, `return`;
- labelled statements, with `break label` and `continue label`.

Expressions:
- template literals, array and object literals (with shorthand);
- spread in array literals, object literals and calls;
- member access and optional chaining (`a?.b`, `a?.[k]`, `f?.()`, `o.m?.()`);
- arithmetic, `**`, and `%` with JS's sign rules;
- comparisons, `===`/`!==`, `&&`, `||`, `!`, `??`, the ternary;
- compound assignment (`+= -= *= /= %= **=`), `++`/`--`;
- `typeof`, and `in` on objects and arrays.

Library:
- **Drone API:** `id`, `pos`, `move`, `stop`, `neighbors`, `broadcast`, `light`, `status`, `log`, `plan`, `random`. Ids are 0-based.
- **Math:** `floor`, `ceil`, `round`, `trunc`, `abs`, `sign`, `sqrt`, `min`, `max`, `hypot`, `pow`, `PI`, `E`.
- **Object:** `keys`, `values`, `entries`.
- **Array:** `Array.isArray`.
- **Number:** `Number(x)`, `isInteger`, `isFinite`, `isNaN`, `MAX_SAFE_INTEGER`, `MIN_SAFE_INTEGER`, `EPSILON`, `POSITIVE_INFINITY`, `NEGATIVE_INFINITY`.
- **Global functions:** `String(x)`, `parseInt`, `parseFloat`.
- **JSON:** `JSON.stringify(v, null, indent)` and `JSON.parse(text)`.
- **Strings:** `length`, `s[i]`, `at`, `charAt`, `charCodeAt`, `codePointAt`, `indexOf`, `lastIndexOf`, `includes`, `startsWith`, `endsWith`, `slice`, `substring`, `split`, `toUpperCase`, `toLowerCase`, `trim`, `trimStart`, `trimEnd`, `padStart`, `padEnd`, `repeat`, `concat`, `toString`.
- **Numbers:** `toString(radix)` and `toFixed(digits)`. **Booleans:** `toString`.
- **Arrays:** `length` (assigning it can only shorten), `push`, `pop`, `shift`, `unshift`, `includes`, `indexOf`, `lastIndexOf`, `slice`, `splice`, `join`, `toString`, `concat`, `reverse`, `fill`, `flat`, `at`, `map`, `filter`, `find`, `findIndex`, `some`, `every`, `forEach`, `reduce`, `sort`.
- **Objects:** their own fields, plus `hasOwnProperty`.
- **Methods and builtins as values:** `xs.map(Math.floor)`, `["1"].map(Number)` and `const p = arr.push` all work. As in JS, calling a detached method is a TypeError. `String(f)` gives the function's source text, or `function floor() { [native code] }` for a builtin, as in V8.

`sort()` without a comparator is accepted when every element is a string (or undefined), because the default order is then the obvious one. For numbers it is refused: the default sorts as text (`[10, 9, 1].sort()` gives `[1, 10, 9]`), which is never what a player means. The message suggests `.sort((a, b) => a - b)`.

**Rejected at load.** Each rejection has a message and a line and column:
- syntax and declarations: `var`, `class`, `new`, `this`, `arguments`, `async`/`await`, generators, getters and setters, object methods (`f() {}`), computed object keys, `__proto__` anywhere, `debugger`, `with`, labels on functions;
- statements: `try`/`throw`, `for…in`, `delete`;
- operators: `==`/`!=`, bitwise operators, `instanceof`, the comma operator, `||=`/`&&=`/`??=`, regular expressions;
- semantic checks: assigning to a `const`, use before declaration (textually, in the same function), array holes, and destructuring into anything but variables;
- shadowing: a declaration (`let`, `const`, a function name, a function or arrow parameter, a `for`/`for…of` loop variable, a destructured name) whose name is visible from an enclosing scope, top level included, wherever in that scope it is declared: `` `rank` is already declared on line 3, in an enclosing scope. Give this one a different name. `` A declaration may not take a builtin's name either (`id`, `pos`, `move`, `stop`, `neighbors`, `broadcast`, `light`, `status`, `log`, `plan`, `random`, `Number`, `String`, `parseInt`, `parseFloat`, `Math`, `Object`, `Array`, `JSON`): `` `pos` is a built-in; pick another name, like `p` or `here` ``. Sibling scopes may reuse a name (two functions each with a local `x`, two loops each with `i`). A named function expression's own name is not a binding here and is not checked. The prelude (section 3) is exempt;
- unavailable globals: `globalThis`, `window`, `document`, `eval`, `Function`, `Reflect`, `Proxy`, `Symbol`, `Map`, `Set`, `WeakMap`, `BigInt`, `Intl`, `Date`, `console`, `setTimeout`, `fetch`, `require`, `Math.random`, `Math.sin` and the like;
- namespaces used as values (`const M = Math`).

**Refused at run time**, with an "Unsupported" error, where JS would silently give something unhelpful or engine-specific:
- writing past the end of an array by more than 1,024 elements;
- growing an array through `length`;
- reading `Object.prototype` names (`o.toString`, `o.constructor`) on a script object;
- `__proto__` under any spelling of a computed key;
- `JSON.parse` of a `__proto__` key;
- fractional powers other than 0.5;
- `toString(radix)` of a fraction;
- numeric `sort()` without a comparator;
- an object with its own `toString`/`valueOf` used where JS would call them.

## 2. Values and errors

Values are host JS values: numbers, strings, booleans, `null`, `undefined`, arrays and objects. Functions are `Closure`, `NativeFn` and `MethodFn` objects; their internals sit behind symbols.

**Objects.** Script objects have a single, shared, frozen prototype that itself has a `null` prototype (`Object.create(OBJ_PROTO)`). Plain literals would give V8's fast shapes but `Object.prototype` behind them. `{__proto__: null}` drops V8 into dictionary mode, which was 7x slower to create in a 2M-object benchmark. This choice is as fast as literals.

**Arrays** never have holes. Writing past the end fills the gap with `undefined`.

**Conversions.** Every conversion of a script value to a primitive is our own code (`toPrimitive`, `toStr`, `toNum`, `toKey` in `values.ts`), following the spec: arrays join, objects give `"[object Object]"`. No host conversion ever runs on a script object. Property keys are normalised before any host property access, so `o[["__proto__"]]` is caught as `__proto__`.

**Errors** carry a JS class (`TypeError`, `ReferenceError`, `RangeError`, `SyntaxError` for compile errors), or our own `Unsupported` (section 1), `Memory`, or `Budget`. Messages name the expression and suggest fixes, for example ``cannot read `x` of undefined (`me` is undefined)``. `JsDroneVM.lastErrorKind` exposes the class, for the fuzzer.

## 3. Cost model (frozen)

- **Every instruction costs 1**, except `LINE`, which costs 0. So counts are the same with and without the debugger, and the same as long as the compiler emits the same code.
- **A builtin call costs 1** (`CALLN`, `CALLM`). Builtins that touch many elements cost 1 more per element touched:
  - array methods: `indexOf`, `includes`, `slice`, `concat`, `join`, `flat`, `splice`, `reverse`, `fill`, and so on;
  - `Object.keys`, `values` and `entries`;
  - `Math.min`, `max` and `hypot` with many arguments;
  - spreads (`SPREADA`, `CALLV`, `OBJSPREAD`, `RESTA`, `RESTO`);
  - `JSON.stringify` and `JSON.parse`, per value.
- **String builtins** cost 1 more per 16 characters they scan or produce, rounded up: `indexOf`, `includes`, `split` (plus 1 per part), `toUpperCase`, `trim`, `padStart`, `repeat`, `slice`, `join`, `log`, and so on. `+` and template literals cost 1 instruction whatever the length: their cost is in memory (section 4).
- **Callback methods** (`map`, `filter`, `find`, `findIndex`, `some`, `every`, `forEach`, `reduce`, `sort`) are bytecode from `prelude.ts`. Their loops and the callbacks count instruction by instruction, and a budget can run out inside a callback and resume there.
- **Superinstructions** cost 1 like any other instruction:
  - `GETLP` (local.field);
  - `JLT`…`JSNE` (compare and branch);
  - `ADDI`/`SUBI`/`MULI`/`MODI` (with a small integer);
  - `ADDL` (`local += expr`);
  - `INCL` (`i++`);
  - `FOROFL`;
  - `UNPACK`/`UNPACKO` (simple destructuring).

`costs.test.ts` pins the counts of reference programs. Examples: a counted loop costs 7 per iteration; `map`+`filter`+`reduce` over 20 elements costs 1,293; sorting 20 numbers with a comparator costs 3,616. Gather-500 costs the same 956,703 instructions per tick as at the end of the spike (about 1,900 per drone). Changing the compiler's output, the prelude or a builtin's charge changes these numbers, and level budgets are tuned against them, so such a change must update the test and this section together.

### Instruction set

97 opcodes. Inline Int32 operands follow each opcode. The interpreter's `switch` uses numeric literal case labels, because an imported-constant label made it 80x slower under vitest (spike, section 4). `opcodes.ts` documents each opcode's operands and stack effect. By group:

| Group | Opcodes |
|---|---|
| constants | `CONST k`, `UNDEF`, `NULL`, `TRUE`, `FALSE`, `INT n` |
| stack | `POP`, `DUP`, `DUP2` |
| locals | `LOAD s`, `STORE s`, `SET s`, `INCL s d`, `ADDL s` |
| boxes (captured variables) | `LOADB`, `STOREB`, `SETB`, `NEWBOX`, `WRAPBOX`, `COPYBOX` |
| upvalues, globals | `LOADU`, `STOREU`, `SETU`, `LOADG`, `STOREG`, `SETG`, `DEFG`, `UNDEFREF k`, `LOADBI id` |
| properties | `GETP k`, `GETLP s k`, `GETE`, `SETP k`, `SETE`, `IN` |
| arithmetic, logic | `ADD`, `SUB`, `MUL`, `DIV`, `MOD`, `POW`, `NEG`, `POS`, `NOT`, `TYPEOF`, `INC`, `DEC`, `ADDI`, `SUBI`, `MULI`, `MODI` |
| comparison | `LT`, `LE`, `GT`, `GE`, `SEQ`, `SNE` |
| jumps | `JMP`, `JF`, `JT`, `JFK` (`&&`), `JTK` (`\|\|`), `JNNK` (`??`), `JLT`, `JLE`, `JGT`, `JGE`, `JSEQ`, `JSNE`, `JNIL t d` (`?.`), `JNUNDEF` (defaults) |
| calls | `CALL argc`, `CALLM k argc`, `CALLN id argc`, `CALLV`, `CALLMV k`, `RET`, `RETU`, `CLOSURE p` |
| literals, spread | `ARR n`, `OBJ k n`, `APPEND`, `SPREADA`, `OBJSPREAD`, `OBJSET k`, `TEMPLATE n` |
| iteration, destructuring | `FOROF_INIT`, `FOROF s t`, `FOROFL s t d`, `UNPACK n`, `UNPACKO k n`, `TOARR`, `OBJCHK`, `RESTA n`, `RESTO k` |
| debugger | `LINE line` (free) |

## 4. Memory accounting

Memory is an approximate "bytes held" figure:
- strings: 16 + length;
- arrays: 32 + 8 per element;
- objects: 32 + 16 per key, plus their key strings;
- closures: 32 + 8 per upvalue;
- boxes: 16.
- **Frozen host data** (plan, inboxes) is free: it is shared, not the drone's.

Allocations add to a counter. When the counter passes `allocLimit`, the VM measures the reachable set (globals, stack, frames, the pending result) with an iterative walk, and throws only if the live set plus the pending allocation is over the cap. Then `allocLimit` becomes the remaining headroom. Garbage never counts, and the error is deterministic, because the walk depends only on the drone's state. `memoryUsed()` measures without touching the counters, so inspecting cannot change a run.

**Bounded before building.** Builtins that make big things compute the size first and charge it before allocating:
- `repeat`, `padStart`/`padEnd`, `join`, `concat`, `flat` (which counts its output first; shared sub-arrays can make that exponential);
- template literals and `+` on strings: every string build checks a string limit equal to the memory cap;
- `JSON.stringify`;
- `broadcast` payloads, measured with `JSON.stringify`'s bounds before the engine serialises them.

So `"x".repeat(1e9)`, doubling a string in a loop, or joining a 2^40-leaf DAG all stop with "not enough memory" before the host allocates anything big.

## 5. The sandbox

No script value is or leads to a host object, function or prototype:
- **Globals** that would reach the host are compile errors: `globalThis`, `window`, `self`, `eval`, `Function`, `Reflect`, `Proxy`, `this`, `arguments`, and the rest of section 1.
- **Property reads** go through `getSlow` unless the fast path proves an own data property of a script object or array. `getSlow` serves only:
  - own properties;
  - the documented string, number, boolean and array methods, as `MethodFn` values, never the host's;
  - `name` on functions.

  Everything inherited is refused: `constructor`, `prototype`, `call`, `apply`, `bind`, `length` and `caller` on functions, and `toString` or `__defineGetter__` on objects. So is `__proto__` under any key.
- **Engine objects** (neighbour inboxes, which the engine deep-freezes after a JSON round trip) still have `Object.prototype`. Reads are own-property checks, so none of it is reachable. `sandbox.test.ts` probes it through every path.
- **Prototype pollution** is impossible. Script objects' prototype is frozen and has no setters. A write to `__proto__` is refused. `JSON.parse` refuses `__proto__` keys. Writes to `Object.prototype` names create own properties on the script object.
- **Recursion** stops at 1,000 frames: "too much recursion" (RangeError), including through callbacks. Deep data stops at 1,000 levels in every recursive builtin (conversion, `join`, `JSON`, `flat`); the memory walk, snapshot encoding and the inspector are iterative or bounded. Deeply nested source (20,000 parentheses) is a compile error, not a host stack overflow.

### Engine data: share frozen, or copy?

`plan()` data is copied once per runtime into frozen script-prototype objects and shared by all drones. `neighbors()` returns fresh wrapper objects on each call (`{id, dx, dy, dist, data}`, writable, the drone's own). `data` is the engine's frozen inbox itself. `pos()` returns a fresh array. A write to frozen data throws ``this value is read-only: it comes from plan() or a neighbour's broadcast; copy it …`` (also from `push`, `sort`, `splice`, `fill`, `reverse` and `length =`). So engine values cannot be changed by a script, and players get a clear error instead of a silent copy.

The alternative, a fresh mutable copy on each `neighbors()` call, is available as `new JsRuntime({ hostData: "copy" })`. It is charged to the drone's memory and gives identical results (same state hash). It costs about 30% more per tick on gather-500:

| gather-500, node 26, 200 ticks after 20 warm-up, 7 interleaved repeats | ms per tick, median | range |
|---|---|---|
| share (default) | 20.1 | 19.3-22.6 |
| copy | 26.2 | 25.0-28.8 |

Load average 1.76 before and 3.53 after (16 cores), with other jobs running, so only the ratio means much. `bench/jsvm-handoff.run.ts` reproduces it. The default is **share**.

## 6. Snapshots (rewind)

`JsDroneVM.snapshot(): DroneSnapshot` and `restore(s: DroneSnapshot)` capture and restore a drone's complete state as plain, structured-cloneable data:
- the heap, as tagged entries with `{r: index}` references, so identity, cycles and sharing are preserved;
- the value stack, frames, globals and `step` function;
- the pending result;
- the debugger state (mid-step, pause line and depth, step mode, breakpoints);
- memory counters;
- the random generator's state.

Frozen host data is kept by reference (`t: "x"`), not copied. Snapshots can be taken between ticks, while paused at a breakpoint (even inside a callback under a prelude frame), or while suspended on budget in yield mode. Restoring and continuing gives exactly the straight run's logs, globals, memory and instruction counts (`snapshot.test.ts`). JSON is not a faithful encoding: `NaN`, `-0`, `Infinity` and `undefined` don't survive it. Use `structuredClone` or keep the object.

`JsRuntime.snapshot()` and `restore()` implement `DroneRuntime`'s optional pair for all of a runtime's drones, so `World.canCheckpoint` is true and SimHost's rewind restores checkpoints instead of re-simulating from tick 0. Restore throws if drones were created or disposed since the snapshot.

**Cost** (gather-500 at tick 60, node 26, median of 7):
- size: 464 bytes per drone (`byteLength`), 502 bytes as JSON;
- snapshot: 8.5 µs per drone;
- restore: 3.7 µs per drone.

That is about 4 ms and 230 kB for 500 drones.

## 7. Debugger line events

`LINE` is emitted at every statement start. A further `LINE` is emitted whenever evaluation reaches a later source line within a statement: the next line of a multi-line `if` condition, the next `.map(...)` of a chain, an argument on its own line. The line table records the current event line at each instruction. So pauses, breakpoints, runtime errors, budget stops and the call stack all name the same line: the line of the part being evaluated, not only the statement's first line. A breakpoint on a continuation line hits. Step over walks the lines of a multi-line statement. Step into also enters callbacks.

**Breakpoints and callbacks on the same line.** A line breakpoint fires when execution reaches that line in the function where the line's statement lives. It does not fire inside a function expression or arrow that starts on the breakpoint's line: in `if (xs.some(r => r === null)) {` the breakpoint pauses once, for the `if`, not again for each call of `r => r === null`. A callback whose body is on its own lines hits breakpoints on those lines as usual, once per call. A one-line function *declaration* (`function twice(x) { return x * 2; }`) is not inline: its breakpoint fires on every call. Stepping is unaffected: step into still enters the inline arrow. The compiler marks each function expression's proto with its start line (`FuncProto.inlineLine`), and `LINE` skips a breakpoint on that line inside it.

**Breakpoints for one drone** are the engine's business: `setBreakpoints(lines)` is per VM, and `World.setBreakpoints` gives each drone only the lines that apply to it (`src/engine/breakpoints.ts`), so a drone filter costs nothing in the interpreter.

The update clause of a `for` loop sets its line without an event. Parameter defaults use the same rule as statements. `debugger.test.ts` pins the exact pause sequences.

## 8. Deviations from V8

All are deliberate and tested:
- **`**` and `Math.pow`** with an integer exponent are correctly rounded (exact BigInt arithmetic, or 256-bit arithmetic for huge exponents). V8 on Linux calls the C library's `pow`, which is 1 ulp off for some large results. Examples: `23 ** 32`, `10 ** 23`. It happens in 26 of 4,941 cases with |x| ≤ 40 and 0 ≤ y ≤ 60, and in 59 of 8,991 cases with x ≤ 1,000 and y ≤ 10. Fractional exponents other than 0.5 are refused, because they differ between engines.
- **`Math.hypot`** is a port of V8's algorithm (scale by the largest value, then a Kahan sum). It matches V8 bit for bit; other engines may differ in the last bit.
- **`sort`** follows V8's `array-sort.tq`: binary insertion under 8 elements, and one run plus binary insertion under 64. Below 64 elements it matches V8 even for an inconsistent comparator (NaN, random answers). From 64 up it is a stable merge sort, which matches V8 whenever the comparator is consistent.
- **Callback methods** visit the indices that exist when they start, as JS does. When a callback shortens the array, `map` puts `undefined` where JS leaves a hole.
- **Arrays have no holes**, `length` can only shrink, and the "Unsupported" refusals of section 1 apply.

## 9. The differential fuzzer

`fuzz.ts` is a typed, grammar-based generator of random programs. It covers:
- numbers, strings, booleans, arrays and objects, and mixed "any" expressions that exercise conversions and TypeErrors;
- string, array, `Object`, `JSON`, `Math` and `Number` builtins;
- destructuring with defaults and rest, spread, optional chaining, `switch`, `do…while`, `for…of`, and functions with defaults;
- block scoping. Callback parameters whose body nests other expressions get unique names, because shadowing is refused (section 1).

Each program runs in our VM and in V8 (`node:vm`, a fresh context, strict mode). Their `out(v)` values are compared in a canonical form that keeps `-0`, `NaN` and `undefined`, together with the error class. Our compile errors count as V8's `SyntaxError`. Programs that exhaust our budget, and our documented "Unsupported" refusals, are skipped.

- `fuzz.test.ts`: seeds 1-200, about 2-3 s.
- `npm run fuzz:jsvm`: 20,000 seeds; set `FUZZ_N` and `FUZZ_SEED` to change that. It prints every divergence with its program.

Last long run: 30,000 programs, **0 divergences**; 129 skipped on budget, 117 as Unsupported.

Bugs found by fuzzing and differential tests:
- `sort` with comparators that return NaN ordered differently from V8, so the V8 algorithm was ported;
- generator precedence bugs (`-1.toFixed`, `typeof x.split`), fixed in the generator itself.

Found by the language tests against V8:
- `Math.floor.name` gave `"Math.floor"`;
- callback methods re-read the array's length;
- V8's `pow` rounding (section 8).

Found by sandbox review:
- `o[["__proto__"]]` coerced to `__proto__` behind the spike's check. It is closed by key normalisation and null-prototype objects.
- `f.prototype` read as `undefined` instead of being refused.
- Frozen-data mutation through `push` surfaced as an internal engine error.

## 10. Embedding API (`src/jsvm/index.ts`)

- `compileProgram(source)` → `Program`, or throws `CompileError {message, line, column}`. Use it for lint as you type.
- `disassemble(proto)`.
- `JsRuntime(opts?: { hostData?: "share" | "copy" })`: `createDroneVM`, `snapshot`, `restore`, `vms`.
- `JsDroneVM`: the `DroneVM` interface, plus `snapshot()`, `restore()`, `globalValue(name)` (raw value, for tests) and `lastErrorKind`.
- `MAX_FRAMES` (1,000); the types `DroneSnapshot`, `SnapHeap`, `SnapValue`.
- `ARRAY_METHOD_NAMES`, `STRING_METHOD_NAMES`, `NUMBER_METHOD_NAMES`, `NATIVES`, `NAMESPACE_CONSTANTS`, `FORBIDDEN_GLOBALS`: what a script can use, for editor completion and the API docs.

Host ids pass through unchanged (0-based). `inspectGlobals()` keeps `undefined` as `undefined` (a `DroneValue`): it survives `postMessage`, and the UI shows it.
