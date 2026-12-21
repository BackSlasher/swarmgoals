# The drone JS VM (`src/jsvm/`)

Drone code is a strict subset of JavaScript, compiled to bytecode and run by our own interpreter in TypeScript. Every accepted program is valid JS and means what it means in V8, except that a missing value is an error where JS would quietly give `undefined` (section 2, "Missing values"). The few other deliberate deviations are listed in section 8. A differential fuzzer checks this against V8 running under the same rules (section 9).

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
| V8 under the strict rules (a source transform plus traps) | `strictv8.ts` |

Tests: `language.test.ts` (each construct against V8, each refusal), `jsvm.test.ts` (spike tests: budget, debugger, memory, determinism), `sandbox.test.ts`, `snapshot.test.ts`, `debugger.test.ts` (multi-line statements), `costs.test.ts` (pinned instruction counts), `mathx.test.ts`, `fuzz.test.ts`, `strict.test.ts` (the missing-value rules, each against strict V8).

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
- **Drone API:** `id`, `pos`, `move`, `stop`, `neighbors`, `sense`, `route`, `broadcast`, `light`, `status`, `log`, `plan`, `random`. Ids are 0-based.
- **Math:** `floor`, `ceil`, `round`, `trunc`, `abs`, `sign`, `sqrt`, `min`, `max`, `hypot`, `pow`, `PI`, `E`.
- **Object:** `keys`, `values`, `entries`.
- **Array:** `Array.isArray`.
- **Number:** `Number(x)`, `isInteger`, `isFinite`, `isNaN`, `MAX_SAFE_INTEGER`, `MIN_SAFE_INTEGER`, `EPSILON`, `POSITIVE_INFINITY`, `NEGATIVE_INFINITY`.
- **Global functions:** `String(x)`, `parseInt`, `parseFloat`, `same(a, b)` (ours: compares contents; section 2, "Comparing contents") and `assert(cond, msg)` (ours; section 2, "Assertions").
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
- semantic checks: assigning to a `const`, use before declaration (textually, in the same function), array holes, destructuring into anything but variables, and `let x;` without a starting value (section 2, "Missing values");
- shadowing: a declaration (`let`, `const`, a function name, a function or arrow parameter, a `for`/`for…of` loop variable, a destructured name) whose name is visible from an enclosing scope, top level included, wherever in that scope it is declared: `` `rank` is already declared on line 3, in an enclosing scope. Give this one a different name. `` A declaration may not take a builtin's name either (`id`, `pos`, `move`, `stop`, `neighbors`, `sense`, `route`, `broadcast`, `light`, `status`, `log`, `plan`, `random`, `Number`, `String`, `parseInt`, `parseFloat`, `same`, `Math`, `Object`, `Array`, `JSON`): `` `pos` is a built-in; pick another name, like `p` or `here` ``. Sibling scopes may reuse a name (two functions each with a local `x`, two loops each with `i`). A named function expression's own name is not a binding here and is not checked. The prelude (section 3) is exempt;
- unavailable globals: `globalThis`, `window`, `document`, `eval`, `Function`, `Reflect`, `Proxy`, `Symbol`, `Map`, `Set`, `WeakMap`, `BigInt`, `Intl`, `Date`, `console`, `setTimeout`, `fetch`, `require`, `Math.random`, `Math.sin` and the like;
- namespaces used as values (`const M = Math`);
- game built-ins the level's robots lack (`LevelConfig.api`, `src/engine/api.ts`; omitted, every one is there). Any mention of one is refused, not only a call: a reference, an assignment, `{ random }` and also `typeof random` (unlike an undeclared name, whose `typeof` is `"undefined"`: a drone can't test for a built-in it will never have, so the strict answer is the helpful one). The message names the level that brings it in Act 1, `` `random()` isn't available yet: it arrives in 1-7 Right of way ``, and otherwise says `` `light()` isn't available here: these drones don't have it ``. The name stays reserved: declaring it is refused with `` `random` is the name of a drone built-in (it arrives in 1-7 Right of way); pick another name, like `r` or `roll` `` (code carried forward to the level that has it would break there). "Did you mean" suggestions never offer one, and `Math.random` stops pointing at `random()`. Language built-ins (`Math`, `Object`, `Array`, `Number`, `String`, `JSON`, `parseInt`, `parseFloat`, `same`) are never gated;
- certain mistakes (below).

**Certain mistakes.** Two mistakes are compile errors when the code itself shows they are mistakes. This is not a type checker: anything the compiler can't be sure of is left to the run-time checks (section 2, "Numbers").
- *An array passed straight to a `Math` function.* An argument is certainly an array when it is an array literal; the result of `.map`, `.filter` or `.flat` (strings and numbers have none of these); the result of `.slice` or `.concat` on a certain array (strings have those too); `Object.keys`, `values` or `entries`; `neighbors()` or `pos()`; or a `const` bound to one of those, wherever it is declared (names can't be shadowed, so the name means that `const`). Passing one, not spread, as an argument the function checks (the first for one-argument functions, the first two for `pow`, all for `min`, `max` and `hypot`; calls with a spread are left to run time) is the run-time error, word for word, at compile time: ``Math.max takes numbers, not an array (`left_ranks`): did you mean `Math.max(...left_ranks)`?``. It catches `const left_ranks = neighbors().filter(...).map(...); Math.max(left_ranks)`. A `let`, a parameter or a field is never flagged.
- *Comparing with a literal.* `===` or `!==` with an array or object literal on either side is always false (or always true): ``this is always false: arrays are compared by identity, not contents. Compare the elements, e.g. `n.dx === 1 && n.dy === -1`, or use `same([n.dx, n.dy], [1, -1])`.`` The `same()` call quotes both sides when they are short enough to write out (`same(a, b)` otherwise; `!same(...)` for `!==`). The example is written out from the code when it can be (`[n.dx, n.dy] === [1, -1]` suggests `n.dx === 1 && n.dy === -1`; `d === [1, 0]` suggests `d[0] === 1 && d[1] === 0`; `p === {x: 1}` suggests `p.x === 1`); for objects the wording says objects and fields.

Both carry the length of the code they are about (`CompileError.span`), so the editor's live check underlines the whole argument or comparison. The prelude is exempt. `strictv8.ts` has its own implementation of both (`lintCertainMistakes`), so the fuzzer compares two.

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

### Missing values

Reading something that isn't there is an error, unless the code says it expects it. JS would give `undefined`, which then surfaces far away as `NaN`, `"undefined"` in a string, or a crash on a later line. The rules:

1. **Strict reads.** Reading a property an object doesn't have, an array or string index past the end, a negative one, or one that isn't a whole number (`xs[0.5]`, `xs[null]`) is a TypeError. The message names the expression and, when there are few, the keys that are there:
   - ``` `n` has no property `x`; did you mean `dx`? (it has: id, dx, dy, dist, data) ```;
   - ``` index 8 is past the end of `xs` (length 8): indexes run from 0 to 7 ```;
   - ``` index -1 of `xs` is before the start: indexes count from 0; for the last element use `xs.at(-1)` ... ```.

   A property that exists and holds `undefined` is not missing. Writing a new key, or an element at the end, is still fine. Calling a missing method is ``` `o` has no method `g` (it has: f) ```. Reading a property *of* `undefined` or `null` was already JS's own TypeError, and still is, soft or not (rule 2).
2. **Soft reads** give `undefined` without an error. A read is soft when it is:
   - on the left of `??`, along its whole member chain: in `o.a.b ?? 0` both `.a` and `.b` are soft (but if `o.a` is missing, reading `.b` of `undefined` is still an error, as in JS). Parentheses don't end the chain; a call does (`f().k ?? 0` reads `.k` softly, but whatever `f` reads is its own business). A `??` that is itself soft makes its right operand soft too, so `o.p ?? o.q ?? 4` is soft all along;
   - right after `?.`: `o?.x`, `o?.[k]`, and the method lookup in `o.m?.()`. Only the link after the `?.` is soft: `o.c?.x` still needs `o.c`;
   - the operand of `typeof`, along its whole member chain.

   `"key" in obj` checks without reading. The compiler marks soft reads (`markSoft` in `compile.ts`) and emits `GETPS`, `GETLPS` or `GETES` for them, so a normal read pays nothing beyond the existence check its slow path already made. Prelude code (the callback methods) reads softly throughout.
3. **`let` needs a starting value.** `let x;` is a compile error: ``give `x` a starting value, e.g. `let x = 0` or `let x = null` ``.
4. **Too few arguments.** Calling a script function with fewer arguments than its required parameters is an error: ``` `f` expects 2 arguments (a, b) but got 1 ```, or ``expects at least 1 argument (a, b = 2)`` when some have defaults. The required count is the position of the last parameter without a default or `...rest`. An explicit `undefined` counts as an argument. Extra arguments are fine. Builtins keep their JS behaviour, and callbacks get what the array method passes. `step()` and `init()` are called with no arguments, so a required parameter on them is a load error.
5. **Using the result of a function that returned nothing.** A script function "returns nothing" when it falls off its end or runs a bare `return;`. `return undefined` is a value. Each call site is compiled with a mode in the high bits of `CALL`/`CALLM`'s argument count (and an operand of `CALLV`/`CALLMV`):
   - *discard*: an expression statement (`g();`), which may return nothing;
   - *pass*: `return g()` and an arrow's expression body (`() => g()`), which hand the result to their own caller. If that caller uses it, the error names `g()`;
   - *use*: everything else: an initializer, an assignment, an argument, an operand, a condition, an array element, the left of `??`.

   Returning nothing to a *use* site is a TypeError reported at the call's line: ``` `my_rank()` didn't return a value, but its result is used here: end it with `return ...`, or call it on its own line if you don't need a result ```. Callbacks of `map`, `filter`, `find`, `findIndex`, `some`, `every`, `reduce` and `sort` are uses, with a hint for each method (``the function given to `filter()` didn't return a value: return true to keep the element``). `forEach` callbacks are discards.
6. **Builtins keep their JS results.** `find`, `pop` and `shift` on an empty array, and `at` past the end, return `undefined`. `findIndex` and `indexOf` return -1. Using that `undefined` later is a clear error. Arithmetic, numeric `+`, unary `-`/`+`, `++`/`--`, compound assignment and `<` `<=` `>` `>=` all refuse an `undefined` operand (and any other non-number: see "Numbers" below): ``` `f` is undefined in `f + 1` (arithmetic on undefined gives NaN). If it may be missing, give it a default: `(f ?? 0)` ```. Reading a property of it gives ``cannot read `x` of undefined (`f` is undefined)``. String concatenation, template literals, `===`/`!==`, `??`, `typeof` and truthiness accept `undefined` as in JS. Only the slow paths check this, so the fast paths for numbers are unchanged.
7. **Destructuring** follows the same rules. An array pattern needs as many elements as its last element without a default (holes and rest need nothing): ``cannot destructure `[1]` into `[a, b]`: it has only 1 element``. A missing key is an error unless the pattern gives it a default: `const { r = 0 } = me`. This holds in declarations, assignments, parameters and `for…of`.
8. **Engine data** follows the same rules. A neighbour's broadcast that wasn't sent is a missing key, so the idioms are `n.data.count ?? null` and `"count" in n.data`. `pos()` returns a frozen array `[x, y]` that also has `x` and `y` properties, so `pos().x`, `const { x, y } = pos()` and `const [x, y] = pos()` all work. The inspector and `log` show it as `{x: 3, y: 4}`.

### Numbers

Arithmetic and `Math` take numbers. JS would convert an array, a string, `null` or a boolean and carry on with `NaN` or a wrong number, which then leaks far from its cause: `Math.max(left_ranks)` (an array) is `NaN`, `NaN === null` is false, a broadcast sends it as `null`, and `plan()[NaN]` is missing. The rules:

1. **`Math` functions take numbers.** Every `Math` function the VM has (`floor`, `ceil`, `round`, `trunc`, `abs`, `sign`, `sqrt`, `min`, `max`, `hypot`, `pow`) refuses anything else with a TypeError that names the argument and says how to fix the call:
   - ``Math.max takes numbers, not an array (`left_ranks`): did you mean `Math.max(...left_ranks)`?``;
   - ``Math.floor takes a number, not an array (`xs`): to apply it to each element, use `xs.map(Math.floor)` ``;
   - ``Math.round takes a number, not a string (`s`): convert it first, e.g. `Number(s)` ``;
   - ``Math.abs takes a number, not null (`r`): if it may be null, check for that first, or give it a default: `(r ?? 0)` ``;
   - ``Math.floor takes a number, but it got none``.

   One-argument functions check only their first argument, and `pow` its first two, so `xs.map(Math.floor)` (which also passes the index and the array) works as in JS. `min`, `max` and `hypot` check all of theirs: `Math.max()` is `-Infinity` and `xs.map(Math.max)` is an error. The compiler records the source text of a `Math` call's arguments (in `CALLN`'s description), so the message can quote them. A spread call, or a call from a callback method, names the position instead (`argument 2`). The message comes from `mathArgMessage` in `values.ts`, which the compile-time check (section 1, "Certain mistakes") shares.
2. **Arithmetic needs numbers on both sides.** `-` `*` `/` `%` `**`, unary `-` and `+`, `++`/`--` and compound assignment refuse an operand that is not a number: ``` `xs` is an array in `xs * 2`, but arithmetic needs numbers: use an element (`xs[0]`) or its length (`xs.length`) ```. Each type gets its hint: `Number(s)` for a string, a default for `null`, `(b ? 1 : 0)` for a boolean, the fields for an object, a call for a function. `undefined` keeps its own messages (rule 6 of "Missing values").
3. **`+`** adds two numbers, and joins text when either side is a string (the other side is converted as in JS: `"a" + [1, 2]` is `"a1,2"`, `"x" + null` is `"xnull"`). Anything else is an error: `1 + null`, `[1] + [2]`, `true + 1`.
4. **Comparisons** `<` `<=` `>` `>=` need two numbers or two strings. A string against a number is ``` `a < 9` compares a string with a number: convert the string first, e.g. `Number(a)`, or compare two strings ```; `null`, arrays, objects and booleans are errors as in rule 2. `===` and `!==` compare anything, as in JS, except two different objects with the same contents (next section).
5. **`NaN` is a number.** `0 / 0`, `Infinity - Infinity` and `Math.sqrt(-1)` are real arithmetic and give `NaN` as in JS; `NaN` and the infinities pass every check above. They stop at `broadcast`, which refuses `NaN`, `Infinity` and `-Infinity` anywhere in the value, with its path (``can't broadcast NaN: the value for `best` has NaN at `.score[2]`, and JSON would send it as null``), instead of letting JSON turn them into `null`. The check is in the engine (`World.broadcast`), so it holds for every runtime.
6. **A comparator must return a number.** `sort((a, b) => a > b)` returns a boolean, which JS turns into 1 or 0 and an order that depends on the engine: ``the function given to `sort()` must return a number (negative: first argument first, positive: second first, 0: keep their order), but it returned a boolean: e.g. `(a, b) => a - b` ``.

### Comparing contents

`===` compares arrays and objects by identity: `[1, 2] === [1, 2]` is false, and so is `pos() === pos()` (each call makes a new array) or a neighbour's broadcast against a value you built. That quiet `false` is a classic bug, so:

1. **`same(a, b)`** (a builtin of ours, always there, never gated by `LevelConfig.api`) is true when `a` and `b` have the same contents:
   - numbers, strings, booleans, `null` and `undefined` compare with `===`: `same(NaN, NaN)` is false (as `NaN === NaN`), `same(0, -0)` is true, `same(1, "1")` is false;
   - arrays element by element, with the same length. An array's own named fields are not elements: `same(pos(), [3, 4])` is true, though `pos()` also has `x` and `y`;
   - objects by their own keys, in any order, and the values under them: `same({x: 1, y: 2}, {y: 2, x: 1})` is true; `{a: undefined}` is not the same as `{}`;
   - an array is never the same as an object (`same(pos(), {x: 3, y: 4})` is false);
   - functions by identity only (comparing code is not meaningful, and an error would make objects that carry a callback uncomparable);
   - cycles end: a pair of objects already being compared counts as the same (the usual coinductive rule), so `a.self = a` against `b.self = b` is true. Shared parts are walked once per pair. Nesting deeper than 1000 is the usual `RangeError`.
   - It takes exactly two arguments: `same(x)` is an error.
   Frozen host data (`pos()`, `plan()`, broadcast data) compares like any other value.
2. **`===` and `!==` refuse two different objects with the same contents.** When both operands are arrays or objects (not functions, not `null`) and not the same one, the VM runs `same()` on them; if it is true, the result would be a misleading `false` (or `true` for `!==`), so the run stops at that line instead: ``` `===` compares identity: `p` and `q` are different arrays with the same contents. Use `same(p, q)` to compare contents. ``` (for `!==`, `` Use `!same(p, q)` ``). The operands are quoted from the code (`a` and `b` when too long). Identical objects, objects with different contents, and everything else behave as in JS. A `switch` case compares with `===` too, and gets ``` `switch` compares with `===`, which compares identity: `d` and the case `LEFT` are different arrays with the same contents. Use `if (same(d, LEFT))` to compare contents. ``` Only the operators are checked: `includes`, `indexOf`, `lastIndexOf` and `find` keep JS's results (a copy is not found), since their callers usually search mixed arrays and the check would cost a walk per element.
3. **Cost.** `same()` costs 1 for the call plus 1 per array element and per object key compared (section 3). The `===` check costs nothing unless both sides are different objects; then its walk is charged the same way. It is a TypeError (the fuzzer's V8 side, `strictv8.ts`, has the same `same()` and an `__eq` helper that throws on the same pairs).

This only rejects: a program that runs means the same in a browser (with a `same` function defined as above).

### Assertions

`assert(cond)` and `assert(cond, msg)` (a builtin of ours, always there, never gated by `LevelConfig.api`; its name is reserved like every builtin's) do nothing when `cond` is truthy, as `if` sees it, and return `undefined`. When it is falsy, the run stops at that line with a runtime error of class `AssertionError`: `assert failed: <msg>`, or `assert failed` without a message (or with `undefined`). `msg` may be any value and is formatted as `log()` formats it. The error is the player's own: it ends the run like any other runtime error (`onError` unchanged), and the crash reads "drone 3's code failed at line 12: assert failed: lost my berth" (the Results card says the drone "stopped: its own assert() failed"). It costs 1 instruction (the call); formatting the message on a failure is not charged, since the run ends there. The fuzzer's V8 side defines the same `assert` (an `Error` named `AssertionError`).

Template literals, `String(x)`, `Number(x)`, `parseInt` and the other explicit conversions are unchanged: converting is fine when the code says so. As with the missing-value rules, the checks are on the slow paths only: two numbers take the same fast path as before, and the instruction counts are unchanged (section 3).

**Display.** The inspector, the "Top-level variables" view, the call stack's locals and `log()` show `NaN`, `Infinity` and `-Infinity` as themselves: values reach the page by structured clone (`postMessage`), which keeps them. The debug report is JSON, so it writes them as the strings `"NaN"`, `"Infinity"` and `"-Infinity"` rather than `null`.

**Errors** carry a JS class (`TypeError`, `ReferenceError`, `RangeError`, `SyntaxError` for compile errors), or our own `Unsupported` (section 1), `AssertionError` (a failed `assert()`), `Memory`, or `Budget`. Messages name the expression and suggest fixes, for example ``cannot read `x` of undefined (`me` is undefined)``. `JsDroneVM.lastErrorKind` exposes the class, for the fuzzer.

## 3. Cost model (frozen)

- **Every instruction costs 1**, except `LINE`, which costs 0. So counts are the same with and without the debugger, and the same as long as the compiler emits the same code.
- **A builtin call costs 1** (`CALLN`, `CALLM`). Builtins that touch many elements cost 1 more per element touched:
  - array methods: `indexOf`, `includes`, `slice`, `concat`, `join`, `flat`, `splice`, `reverse`, `fill`, and so on;
  - `Object.keys`, `values` and `entries`;
  - `Math.min`, `max` and `hypot` with many arguments;
  - `same(a, b)`, per array element and object key compared; and `===`/`!==` on two different objects, which walk them the same way (section 2, "Comparing contents");
  - spreads (`SPREADA`, `CALLV`, `OBJSPREAD`, `RESTA`, `RESTO`);
  - `JSON.stringify` and `JSON.parse`, per value;
  - `sense()`, per entry it returns;
  - `route(x, y, avoid)`, per cell in `avoid` and per cell its search explores (a breadth-first search out from the target that stops when it reaches the drone: at most the map's size, 192 cells on a 16 x 12 map).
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

`costs.test.ts` pins the counts of reference programs. Examples: a counted loop costs 7 per iteration; `map`+`filter`+`reduce` over 20 elements costs 1,293; sorting 20 numbers with a comparator costs 3,616. The missing-value rules added no instructions to existing code: with the same script, gather-500 executes exactly the same count on the VM before and after them. `scripts/gather.js` itself was rewritten for the rules (`?? null` for broadcasts not yet heard) and is cheaper: 959,880 instructions per tick against 1,090,384 before, averaged over ticks 21-220 of seed 1 (about 1,900 per drone). Time, gather-500 on the same script, old VM against new, interleaved, 15 repeats of 200 ticks after 20 warm-up: medians 17.1 and 19.9 ms per tick, minimums 11.4 and 11.8. The machine was busy (load average 17-19 on 16 cores before and after) and single runs ranged up to 138 ms, so only an upper bound is solid: the strict checks cost at most a few percent where the machine was quiet enough to tell. The number rules (section 2, "Numbers") likewise add no instructions: gather-500 runs the same count (801,297 on tick 220 of seed 1, all drones) and the same state hash before and after. Time, interleaved, 15 repeats of 200 ticks after 20 warm-up, node 26: medians 18.3 ms per tick before and 19.5 after, minimums 15.5 and 15.3, on a machine at load average 11-18; the difference is inside the noise (single runs ranged up to 132 ms). Changing the compiler's output, the prelude or a builtin's charge changes these numbers, and level budgets are tuned against them, so such a change must update the test and this section together.

### Instruction set

100 opcodes. Inline Int32 operands follow each opcode. The interpreter's `switch` uses numeric literal case labels, because an imported-constant label made it 80x slower under vitest (spike, section 4). `opcodes.ts` documents each opcode's operands and stack effect. By group:

| Group | Opcodes |
|---|---|
| constants | `CONST k`, `UNDEF`, `NULL`, `TRUE`, `FALSE`, `INT n` |
| stack | `POP`, `DUP`, `DUP2` |
| locals | `LOAD s`, `STORE s`, `SET s`, `INCL s d`, `ADDL s` |
| boxes (captured variables) | `LOADB`, `STOREB`, `SETB`, `NEWBOX`, `WRAPBOX`, `COPYBOX` |
| upvalues, globals | `LOADU`, `STOREU`, `SETU`, `LOADG`, `STOREG`, `SETG`, `DEFG`, `UNDEFREF k`, `LOADBI id` |
| properties | `GETP k`, `GETLP s k`, `GETE`, their soft forms `GETPS k`, `GETLPS s k`, `GETES` (section 2, "Missing values"), `SETP k`, `SETE`, `IN` |
| arithmetic, logic | `ADD`, `SUB`, `MUL`, `DIV`, `MOD`, `POW`, `NEG`, `POS`, `NOT`, `TYPEOF`, `INC`, `DEC`, `ADDI`, `SUBI`, `MULI`, `MODI` |
| comparison | `LT`, `LE`, `GT`, `GE`, `SEQ`, `SNE` |
| jumps | `JMP`, `JF`, `JT`, `JFK` (`&&`), `JTK` (`\|\|`), `JNNK` (`??`), `JLT`, `JLE`, `JGT`, `JGE`, `JSEQ`, `JSNE`, `JNIL t d` (`?.`), `JNUNDEF` (defaults) |
| calls | `CALL argc`, `CALLM k argc` (the call mode in the high bits of argc), `CALLN id argc`, `CALLV mode`, `CALLMV k mode`, `RET`, `RETU`, `CLOSURE p` |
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

`plan()` data is copied once per runtime into frozen script-prototype objects and shared by all drones. `neighbors()` returns fresh wrapper objects on each call (`{id, dx, dy, dist, data}`, writable, the drone's own). `data` is the engine's frozen inbox itself. `pos()` returns a fresh frozen array with `x` and `y` properties. `route()` returns a fresh array of fresh `[dx, dy]` arrays (the drone's own, charged to its memory). `sense()` returns a fresh array (the drone's own, charged to its memory) of frozen `{kind, dx, dy}` entries, one script object per distinct entry, cached by the runtime and shared by every drone (so the entries cost no memory, and two reads of the same thing are `===`). A write to frozen data throws ``this value is read-only: it comes from plan(), pos(), sense() or a neighbour's broadcast; copy it …`` (also from `push`, `sort`, `splice`, `fill`, `reverse` and `length =`). So engine values cannot be changed by a script, and players get a clear error instead of a silent copy.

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

**Eval while paused** (`JsDroneVM.evaluate(expr)`, the Drone tab's Eval box and watches). The expression runs as the paused drone, in the scope of the innermost frame of the player's code: its locals and upvalues are passed as the arguments of `const __eval_expr__ = (locals...) => (expr)`, compiled after the script (so the script's globals and functions keep their indexes, and the level's missing APIs fail to compile as in the script). It is read-only by construction: the VM snapshots the drone (section 6) before and restores it after, whatever the expression did, so memory, counters, the random generator and the debugger state are exactly as before; acting builtins (`move`, `stop`, `lift`, `drop`, `broadcast`, `light`, `status`, `log`) throw "eval is read-only: ..."; host reads (`pos`, `neighbors`, `sense`, `route`, `plan`, `carrying`, `id`) change nothing in the world; call sites are not reported. An assignment written in the expression itself is refused before it runs; a change made by a function it calls is undone and reported (`undone`). It has its own budget (`EVAL_BUDGET`, 200,000 instructions); errors, running out of budget or memory are its result, never the drone's. `eval.test.ts` and `host.debug.test.ts` check that runs with evals at every pause match runs without. `random()` in an eval returns the value the drone's next call will get.

## 8. Deviations from V8

All are deliberate and tested:
- **`**` and `Math.pow`** with an integer exponent are correctly rounded (exact BigInt arithmetic, or 256-bit arithmetic for huge exponents). V8 on Linux calls the C library's `pow`, which is 1 ulp off for some large results. Examples: `23 ** 32`, `10 ** 23`. It happens in 26 of 4,941 cases with |x| ≤ 40 and 0 ≤ y ≤ 60, and in 59 of 8,991 cases with x ≤ 1,000 and y ≤ 10. Fractional exponents other than 0.5 are refused, because they differ between engines.
- **`Math.hypot`** is a port of V8's algorithm (scale by the largest value, then a Kahan sum). It matches V8 bit for bit; other engines may differ in the last bit.
- **`sort`** follows V8's `array-sort.tq`: binary insertion under 8 elements, and one run plus binary insertion under 64. Below 64 elements it matches V8 even for an inconsistent comparator (NaN, random answers). From 64 up it is a stable merge sort, which matches V8 whenever the comparator is consistent.
- **Callback methods** visit the indices that exist when they start, as JS does. When a callback shortens the array, `map` puts `undefined` where JS leaves a hole.
- **Arrays have no holes**, `length` can only shrink, and the "Unsupported" refusals of section 1 apply.
- **Missing values** and **numbers** (section 2) are errors where JS gives `undefined`, `NaN` or a conversion nobody meant. These are the deviations the fuzzer doesn't see as ones, because its V8 side runs under the same rules.

## 9. The differential fuzzer

`fuzz.ts` is a typed, grammar-based generator of random programs. It covers:
- numbers, strings, booleans, arrays and objects, and mixed "any" expressions that exercise conversions and TypeErrors;
- string, array, `Object`, `JSON`, `Math` and `Number` builtins;
- destructuring with defaults and rest, spread, optional chaining, `switch`, `do…while`, `for…of`, and functions with defaults;
- block scoping. Callback parameters whose body nests other expressions get unique names, because shadowing is refused (section 1).

It covers the number rules: operators and `Math` given every type, `Math` with too few arguments, `xs.map(Math.floor)` and `xs.map(Math.max)`, comparators that return a boolean or a string, and the compile-time checks (an array passed to `Math`, directly or through a `const`, and `===` against a literal). It also generates `same(a, b)` on mixed values and `xs.slice() === xs` (the identity check's error), and a rare `assert(cond, msg?)` statement with a mixed condition. Mixing types is now mostly an error, so the generator keeps "any" operands rare elsewhere and keeps number-typed fields (`a`, `x`, `y`) apart from the others, so that programs still get far.

It also covers the missing-value rules: strict reads of missing properties and out-of-range indexes, soft reads under `??`, `?.` and `typeof`, `in`, calls with too few arguments, functions that return nothing (used, dropped, and as `map` callbacks), short array patterns and object patterns with and without defaults, and reads of `pos()`, `neighbors()` and `plan()` (stubs that match `fuzzHost()` and `FUZZ_PLAN` in `testutil.ts`).

Each program runs in our VM and in V8 (`node:vm`, a fresh context, strict mode). V8 runs it under the missing-value rules (`strictv8.ts`):
- The prototypes of arrays, strings, numbers and booleans, and of every object literal and `JSON.parse` result, lead to a trap that throws on a missing string key.
- Soft reads go through views that give `undefined`: a deep view for `??` and `typeof` chains, and a one-level view after `?.`.
- Destructuring defaults go through a view that is soft only for the keys with defaults, in pattern order. Array patterns check their length.
- Functions check their arity before their defaults run. A function that returns nothing returns a sentinel, which uses (and callbacks of the methods in rule 5) reject.
- Operators check their operands' types (`__bin`, `__un`, `__nu`): numbers, or a string on either side of `+`, or two strings in a comparison. `Math`'s functions are replaced in the context by wrappers that check their arguments the same way, and `sort` comparators must return numbers. Their `out(v)` values are compared in a canonical form that keeps `-0`, `NaN` and `undefined`, together with the error class. Our compile errors count as V8's `SyntaxError`. Programs that exhaust our budget, and our documented "Unsupported" refusals, are skipped.

- `fuzz.test.ts`: seeds 1-200, about 2-3 s.
- `npm run fuzz:jsvm`: 20,000 seeds; set `FUZZ_N` and `FUZZ_SEED` to change that. It prints every divergence with its program.

With the identity check and `same()` (section 2, "Comparing contents"): 3,000 programs from seed 1, **0 divergences**; 19 ended in the identity check's error on both sides.

With `assert()` (section 2, "Assertions"): 3,000 programs from seed 1, **0 divergences**; 35 ended in an `AssertionError` on both sides.

Last long run (with the number rules and the compile-time checks): 20,000 programs, **0 divergences**; 17 skipped on budget, 36 as Unsupported. 2,889 ran to the end, 14,663 ended in the same TypeError on both sides and 2,395 in a compile error (SyntaxError in V8). Our messages by rule: missing property 4,412, non-number operand 3,689, index out of range 1,380, `Math` argument 1,351, compile-time array to `Math` 1,232, compile-time comparison with a literal 1,163, reading a property of undefined 1,008, short array pattern 614, no return value 431, too few arguments 331, undefined operand 171, sort comparator 96. Fewer programs run to the end than before (about 14% against 28%) because mixing types is now an error; the generator keeps such mixing rare.

The run before (with the missing-value rules only): 20,000 programs, **0 divergences**; 29 skipped on budget, 53 as Unsupported. 5,548 ran to the end and 14,370 ended in the same TypeError on both sides. The run prints which rule our message came from: missing property 6,048, index out of range 1,840, reading a property of undefined 1,313, undefined operand 1,580, short array pattern 1,086, no return value 668, too few arguments 474.

Bugs found by fuzzing and differential tests:
- `sort` with comparators that return NaN ordered differently from V8, so the V8 algorithm was ported;
- generator precedence bugs (`-1.toFixed`, `typeof x.split`), fixed in the generator itself;
- the strict V8 harness made every read of a repeated destructuring key soft when one occurrence had a default (`{ a: p, a: q = 0 }`); it now follows the pattern's order.

Found by the language tests against V8:
- `Math.floor.name` gave `"Math.floor"`;
- callback methods re-read the array's length;
- V8's `pow` rounding (section 8).

Found by sandbox review:
- `o[["__proto__"]]` coerced to `__proto__` behind the spike's check. It is closed by key normalisation and null-prototype objects.
- `f.prototype` read as `undefined` instead of being refused.
- Frozen-data mutation through `push` surfaced as an internal engine error.

## 10. Embedding API (`src/jsvm/index.ts`)

- `compileProgram(source, { api? })` → `Program`, or throws `CompileError {message, line, column}`. Use it for lint as you type. `api` is the level's list of game built-ins (`LevelConfig.api`); the VM gets it as `DroneVMOptions.api`, and its compiled-program cache is keyed by it.
- `disassemble(proto)`.
- `JsRuntime(opts?: { hostData?: "share" | "copy" })`: `createDroneVM`, `snapshot`, `restore`, `vms`.
- `JsDroneVM`: the `DroneVM` interface, plus `snapshot()`, `restore()`, `globalValue(name)` (raw value, for tests) and `lastErrorKind`.
- `MAX_FRAMES` (1,000); the types `DroneSnapshot`, `SnapHeap`, `SnapValue`.
- `ARRAY_METHOD_NAMES`, `STRING_METHOD_NAMES`, `NUMBER_METHOD_NAMES`, `NATIVES`, `NAMESPACE_CONSTANTS`, `FORBIDDEN_GLOBALS`: what a script can use, for editor completion and the API docs.

Host ids pass through unchanged (0-based). `inspectGlobals()` keeps `undefined` as `undefined` (a `DroneValue`): it survives `postMessage`, and the UI shows it.
