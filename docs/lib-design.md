# SwarmGoals: the carried library (draft design)

Status: **shelved (designer decision, 2026-12-18).** Nothing here is built. A review against the 11 Act 1 reference solutions found that Act 1 teaches ideas more than reusable code: once the signatures were made correct, most prescribed functions were one-liners or had no later use, while the cost to the player (a second tab, a private lib scope, stubs, golden versions, lib checks, split code size) was high. Revisit for Act 2, where `sense()`-aware movement, reservations on a one-way loop and the flow field are real infrastructure, and program groups (roadmap item 17) bring several tabs anyway.

Review findings to carry into any revisit:

- Lib and main cannot share one scope: the VM's no-shadowing rule (`checkShadow` in `src/jsvm/compile.ts`) would reject a lib parameter named like a main top-level (Encore's `target`). Lib must be a sibling scope: main sees lib's functions, lib's state stays private.
- Before fixing any API table, write one reference lib that passes every level, as a CI test. That would have caught the problems below.
- Signatures that were wrong: `settled` lacked the frame number; `countOff` cannot survive 1-8's one-key limit (a smaller unit, `nearest(dir)`, fits both 1-5 and 1-8); `frameAt` and the tick-clock pair were not worth having; `slotAt(slots, x)` is the real 1-6/1-9 helper.
- Prescribing signatures spoils late puzzles; from the hard levels on, prescribe a name and purpose only.
- "Restore lib from when solved" rolls back the shared lib everywhere; use "run against its golden lib" or a lib history instead. Bests are merged per metric, so "the golden pair" needs defining.
- Reachability scoring must strip unreachable lib code before compiling, or unreferenced top-level code runs free. General lib code costs more tokens than inlined code, so golfers will bypass lib.
- Function tests, if wanted: non-blocking "lib checks", built as tiny real-engine scenarios, only for pure functions and the tricky ties.
- Cheaper alternative if reuse is wanted before then: a "bring a function from a solved level" picker that copies code into main.

The original draft follows.

## 1. The idea

The editor gets two tabs, **main** and **lib**. Lib is one file that travels with the player from level to level; main belongs to the level. Act 1 teaches a toolkit (moving to a cell, ranking, clocks, reservations, heartbeats, gossip), and today the player rewrites it every level. With a carried lib, the toolkit becomes something the player owns and improves.

Decisions already made by the designer:

1. **Two tabs, main and lib. Lib carries over** between levels.
2. **Golden versions.** Each solved level stores "lib as it was when solved" (with its main). Changing lib later never breaks a solved level.
3. **Act 1 prescribes signatures.** A level that introduces a lib function says exactly what to implement (name, arguments, return value) and adds a stub for it to lib. The player implements the stub **and wires it into main themselves**; main is never pre-wired, so the level is not fill-in-the-blanks. Prescribing the API means later levels know what lib contains.

## 2. Program model (how lib and main run together)

- Each drone runs its own copy of both, as today. Lib runs first (its top level), then main's top level, then `step()` every tick.
- Lib and main share one scope. The VM forbids shadowing, so a name defined in lib cannot be redeclared in main; the error must name lib ("`rank` is already defined in lib, line 12").
- Lib's top-level `let` is per-drone state, like main's. Stateful lib functions (a clock, a ranking protocol) keep their state in lib top-level variables and must be called once per tick from `step()`. The doc comment of each such function says so.
- Lib may only define functions, constants and state. Rule: lib's top level runs no API calls that act (`move`, `light`, `broadcast`). Reading (`pos()`, `plan()`, `id()`) is allowed. *Open: enforce with a lint, or leave as a convention?*
- Stub: `function countOff() { todo("countOff"); }`. `todo(name)` is a new VM builtin that ends the run with "`countOff` in lib isn't written yet (see the Brief)". Calling a stub is the most likely first error in a level that introduces a function, so the message is written for it.

## 3. Act 1 lib API

One function (sometimes two) per level, introduced in the level whose lesson it is. "Used by" lists later levels whose reference solution would call it.

| Introduced | Function | Contract | Used by |
|---|---|---|---|
| 1-1 First light | `stepToward(target, first)` | One `move()` toward `target` (`{x, y}`), finishing axis `first` (`"x"` or `"y"`) before the other. Returns `true` if already at `target` (no move). | almost every level after |
| 1-1 First light | `show(c)` | `light(c.r, c.g, c.b)` for any object with `r, g, b`. | every level |
| 1-2 Crossing paths | `ticks()` and `tickClock()` | `tickClock()` is called once at the start of every `step()`; `ticks()` returns how many ticks this drone has run, counting from 1. | 1-6, 1-7, 1-10, 1-11 |
| 1-3 Out of the van | (none: the lesson is "position, not id", one line in main) | | |
| 1-4 Head count | `rankFromLeft()` | The number of drones to my left among `neighbors()` (assumes everyone is in range). | 1-11 (as a fallback), Act 2 lineups |
| 1-5 Count off | `countOff(key)` | Relay ranking along a line, one hop a tick, over broadcast key `key`. Call every tick. Returns my rank from the left (counting from 0) or `null` until known. | 1-8 (see 5.3), Act 2 lineups |
| 1-6 On the beat | `frameAt(beat)` | With `ticks()`, which frame of a show we are in when every frame gets `beat` ticks (stays on the last frame). | 1-9 (and its failure is the lesson) |
| 1-7 Dibs (old numbering; claiming is now 2-6 The board's lesson, and 1-8 is Merge, a radio-free give-way rule) | `claim(key, cell)` and `granted(key)` | Two-phase reservation. `claim` broadcasts the cell I want this round; `granted` (next tick) is `true` if no neighbour with a lower id claimed the same cell. | 1-11 (optimisation path), 2-3, 2-4, 3-4 |
| 1-8 Centre stage | `pack(a, b, base)` and `unpack(v, base)` | Two small non-negative integers in one number and back (`unpack` returns `[a, b]`). | Act 3 (overheard radio, small messages) |
| 1-9 Wake-up call | `settled(key, placed, need)` | The streak protocol: call every tick with whether I'm in place; returns `true` once everyone within `need` hops has been in place for long enough. | 2-7, 3-3 |
| 1-10 The show must go on | `heartbeat(key, value)` and `heard(key, value)` | Broadcast my value every tick; `heard` tells whether any live neighbour broadcast `value` on `key` this tick. | 2-8, 3-5 |
| 1-11 Encore | `gossip(key, mine, n)` | Everyone's value, shared by flooding: returns an array of `n` entries once every drone's value has reached me, otherwise `null`. | 2-4, 3-6 |

### Act 2 and 3 extensions (outline)

Later levels **extend** functions and never change existing calls: a new optional argument, or a new function beside the old one.

- 2-1 `sense()`: `stepToward(target, first, avoid)`: an optional `avoid(cell)` predicate; the player adds "go around" to their own function.
- 2-3 Rush hour: `claim` gains use as a per-step reservation on a one-way loop.
- 2-4 The board: `claim` on orders instead of cells; ties by lowest id again.
- 2-8 Peak season: `heartbeat` becomes the healing flow field.
- 3-5 Jammed: `heard` gains a tick stamp (`heardSince(key, value, ticks)`).

## 4. Golden versions, storage and reopening

- **Solve** stores per level: main, lib, score, and the lib version id.
- **Reopen a solved level**: main is the saved main; lib is the **current** lib, with a "restore lib from when solved" action. Reason: the usual reason to reopen is to try improved functions. A banner says when current lib differs from the golden one.
- **Replays and stored scores** always use the golden pair.
- **"Check my solved levels"** (optional button): reruns every solved level with the current lib and main, headless, and lists which now fail. No background reruns.
- **Unsolved levels**: lib is the current lib, plus any new stubs the level introduces, appended if the name isn't already defined. A player who skipped a level gets the stub and its doc comment, and the Brief says which level teaches it.
- **Migration**: existing saved code is treated as main; lib starts empty plus the stubs of the current level.

## 5. Problems to settle

### 5.1 Scoring code size

If lib is free, the exploit is to put everything in lib. If all of lib is charged, every level pays for code it doesn't use. Proposal: code size = main plus the lib functions main reaches (transitively), computed statically. Stated in Results ("main 40 + lib 25").

### 5.2 Function tests (designer is unsure)

Because signatures are prescribed, each level could also test its new lib function directly with fixed inputs, separately from the simulation (e.g. `stepToward` with `{x: 3, y: 1}` from `(0, 0)` and `first = "x"` must move east).

- For: a function that passes its level by luck (the test map never needs the other axis) fails at the level that introduces it, not three levels later in a mystery. The test cases are also documentation.
- Against: a second kind of failure, which feels like homework; stateful functions (`countOff`, `settled`, `gossip`) can't be tested without a fake world of neighbours, which is a lot of machinery; and the simulation already tests what matters for the level.
- Middle options: tests only for the pure functions (`stepToward`, `pack`/`unpack`, `frameAt`); or tests shown as warnings that don't block solving.

### 5.3 Comm limits versus lib

1-8 limits broadcasts to one key and a small number, so `countOff` as written in 1-5 can't be used there unchanged (the level needs both directions packed into one value). Options: accept it as the lesson ("your library has assumptions"), or have `countOff` take a direction so two counts can be packed by main. The same issue comes back in Act 3 (overheard radio).

### 5.4 Broadcast keys

Lib functions broadcast. Every stateful function takes its key as an argument so main controls the key namespace and two uses don't clash.

### 5.5 Spoonfeeding still applies

Early levels state the approach outright. The lib stub's doc comment gives the contract; the Brief gives the approach; the hints go from "here is the idea" to "here is nearly the code" for the lib function. Main wiring hints stay vaguer, because wiring is what the player does themselves.

### 5.6 Later interplay

- **2-7 program groups** (several scripts per level): one lib shared by all groups, each group has its own main.
- **3-2 enemy source tab**: the enemy has its own lib, readable. Seeing the enemy use the same `claim` the player wrote is a good moment.
- **Sharing solutions**: an exported solution inlines the lib functions main reaches, so it runs on its own.

## 6. Cost

- VM: `todo()`, the lib-first scope with lib-aware errors, the reachability walk for scoring. S.
- UI: two editor tabs (errors, breakpoints, debugger, Format code per tab), restore-golden, check-solved-levels. M.
- Storage: per-level golden pair, lib store, migration. S.
- Content: retrofit 11 levels (starter main, lib stubs, solutions split into main + lib, decoys, Brief and hints). M.
- Function tests if chosen: S for pure ones, M with a fake neighbour world.
