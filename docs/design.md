# SwarmGoals: design overview

This is a working summary of where the design stands. It mixes decisions that are made with ideas that are still open; section 10 lists the open ones.

## 1. Concept

SwarmGoals is a browser-based programming puzzle game. Each stage provides an environment, a goal and a set of robots: flying drones, and other chassis in later acts. The player writes **JavaScript** (a strict subset, run by our own interpreter) that the robots run. Every robot runs its own copy of the program and senses and talks only locally, so the solution has to come from **emergent behaviour under local rules**. There is no central brain.

The board "wins" when it reaches and holds a preconfigured correct state, as in *The Incredible Machine*. Solutions are scored the way Zachtronics games score them.

Influences: Zachtronics (TIS-100, Exapunks, Opus Magnum), *The Incredible Machine*, Screeps, and swarm-robotics research (ARGoS, the Buzz language).

### Audience and scope
- **Audience:** people who can code. Beginners ("noob coders") should be able to get through the first levels, helped by generous starter code and a gentle first act. People who can't code at all are not a target.
- **Scope:** a hobby game, released free on the web (possibly with a Hacker News launch post).
- **Visual bar for release:** properly polished, with flat- or cel-shaded low-poly robots rather than blobs. Spikes and the MVP can look rough.

## 2. Pillars

1. **Local rules only.** Robots sense neighbours within range and communicate only with them. Global state exists only where a level explicitly allows it.
2. **The limits are the puzzle.** Sensor range, comms bandwidth and latency, packet loss, battery, robot failures and the CPU budget are introduced one at a time.
3. **Deterministic and replayable.** The simulation is seeded with a fixed timestep, so the same code and seed always give the same result. This makes solutions shareable and verifiable, and makes replays and rewinds cheap.
4. **Robust solutions.** Each level ships a fixed list of named **test cases** ("Test 1", "Test 2: shuffled", ...), and verification always runs the same set, so results never vary between checks. Players never see or type a seed; a test may carry one internally for `random()` and generated spawns. Randomness arrives gradually, as a puzzle limit announced in the briefing where it first appears:
   1. One fixed test. Hard-coding is allowed; code size and ticks are the deterrent.
   2. The same pad with a shuffled id-to-cell order between tests.
   3. Positions randomised within zones (always `connected`).
   4. Random timing and failures.

   Every test must be winnable: the reference solution passes all of them.
5. **Scoring.** Histograms for code size, time, robots used and energy (plus per-act metrics, such as throughput in the warehouse).
6. **Debugging is the product.** Run, reset, step, breakpoints, per-robot inspection, visible comm links and a rewind timeline.

## 3. Content: one campaign, three acts

A possible framing is a swarm-robotics contractor taking jobs from different clients. Each act introduces a chassis and a family of constraints. The sensing, comms and groups API stays the same across chassis; only actuation differs, so skills carry over between acts.

### Act 1: Light shows (tutorial, quadcopters)
- The goal is easy to read (match the picture), and a solved level is itself a show worth sharing.
- The drones fly on a **horizontal plane**, like every chassis: left and right (x) and forward and back (y), at one fixed altitude. The show is laid out flat over the harbour or the field, and the audience watches from a raised viewpoint, so the pixel pictures read from above. The launch pad is the row of cells at the near edge, y = 0.
- New actuator: `light(r, g, b)`.
- A rough progression:
  1. Move to fixed points.
  2. Form a shape when a drone doesn't know which slot is its own (assignment and consensus).
  3. Keep in time across keyframes (clock sync, which motivates `broadcast`).
  4. Hold the shape while drones fail.

### Act 2: Warehouse (wheeled robots that lift shelves from beneath)
- Problems: task allocation, avoiding deadlock and gridlock, routing.
- Level fixtures such as conveyors, stations and chutes give it the Incredible Machine feel.
- Throughput (items per minute) is a natural scoring metric.

### Act 3: Capture the flag (endgame)
- Steal the enemy's flag while staying hidden, and defend your own.
- Needs a vision model: sensor cones and line of sight.
- The opponent AI is written in the **same JS API**, which dogfoods the API and keeps matches deterministic.
- Possible long tail after launch: async PvP between player solutions, Screeps-style, where every match is a replay.

These are candidates. Any of them may be cut, merged or reordered. The draft level-by-level progression for all three acts, with the engine backlog it implies, is in [levels-plan.md](levels-plan.md).

## 4. Robots, programs and groups

- **Chassis**: a robot type (quadcopter, wheeled lifter and so on) that defines physics and actuation. Identity, sensing and comms are common to all chassis, and so will be the swarm's shared memory (floor marks or a gossip board: open question 13 in [levels-plan.md](levels-plan.md)).
- **Programs** (also called roles): static. Each group of robots is assigned its own script *before* the run. Early levels have a single program; multiple programs unlock later.
- **Swarms**: ~~dynamic, Buzz-style (`swarm.join/leave/in_group`)~~ cut (2026-12-18): a role inside one program is a `let role` and a broadcast, so the API taught nothing.

## 5. Deployment

Each level sets a spawn mode:
- `fixed`: positions are predetermined. Used in early levels.
- `random_in_zone`: positions are randomised per seed inside zones. Used for robustness tests.
- `player_placed`: the player places robots inside zones. This is a later puzzle layer and is possibly scored. It is a deliberate leak of "central brain" knowledge, so it should be introduced intentionally.

## 6. Goals, checkpoints and verification

- A win means the goal predicate is **held for N ticks**, not just reached once, because swarms oscillate.
- Shape goals match **without caring which robot fills which slot** (an assignment with a tolerance), unless the level **assigns** cells: then a cell counts only when its own robot fills it (binding assignment, used from 1-2 on where the lesson needs it). The fiction makes it visible: every drone id has a fixed toy animal, shown on the drone and on its assigned tile.
- **Checkpoints** are intermediate predicates. They give partial credit and serve as debugging anchors ("failed at checkpoint 3 on Test 4").
- A level declares a time limit and lose conditions (collisions, battery, losing the flag and so on).
- A solution passes only if it wins every one of the level's test cases. Any test can be loaded into the live view to run, debug and rewind it, and a failed test in the results loads with one click.

## 7. Debugging and UI

- **Run / Reset / Step 1**, where one step is one simulation tick.
- **Click a robot** to open the inspector. It shows:
  - the engine-known current action (for example "moving to (40, 12), 63%")
  - the player's own variables and state
  - an optional label the player sets with `status("searching")`
  - the robot's log and its errors, with line numbers
- **Line-level stepping** (step into, over and out) and breakpoints, as in Visual Studio. Our JS VM keeps every drone's call stack as data, so pausing is returning from the interpreter loop and resuming is calling it again; the stack and locals are read straight from the frames.
  - Pausing one robot mid-tick is safe: movement is applied only after every robot has stepped, and messages arrive next tick, so nothing it does mid-tick is visible to others until the tick ends.
  - The CPU budget counts instructions, not wall-clock time, so a debug session produces exactly the same results as a normal run.
- **Rewind and timeline scrubbing.** This follows from determinism: re-simulate from tick 0, or restore a snapshot of the VM state taken every N ticks.
- Comm links between robots are drawn faintly.

### Layout and flow (after the first play test)
- **Layout (code on top, one tabbed dock underneath; redesigned 2026-12 after a review of the code column):** a slim top bar (the brand and build badge, the **level picker** button with the level number and title, three status pills: tick, run state or outcome, goal progress; the debug-report button), the **viewport** filling the rest of the width, and a **right column** (default `max(400px, 30%)`; drag the splitter, double-click resets, the width is remembered). The controls overlaid along the bottom of the viewport are world transport only: run, pause, step a tick, reset, back a tick, the timeline and speed; tooltips give the shortcuts (F5 run/continue, F6 pause, F8 step a tick, Shift+F8 back, Shift+F5 reset, F9/F10/F11/Shift+F11 as in Visual Studio, V for 3D/2D, Home or 0 to reset the camera). The canvas fills the viewport, keeps the grid centred with integer cell sizes, and keeps room for the control bar.
- **The code column, top to bottom:** the **editor bar** ("Code", the modified note, the **test chips**: the one test switcher, the active test named ("1 gappy") and the others as numbers, ✓/✕ from the last check or the live run, scrolling sideways rather than wrapping; and a `⋯` menu with **Reset to starter code**, behind a confirm); the **editor**, which gets every pixel the dock does not take; the **debug strip** under it (the one "where am I paused" readout, "line 17 · drone #5", amber while paused, with Continue, Step over, Step into, Step out and Clear breakpoints; idle, a breakpoint hint); a row splitter; and the **dock**: one panel with a tab strip and one scroll area per tab. Its height is `clamp(240px, 40% of the column, 440px)` until the player drags the splitter (remembered; double-click resets); a chevron collapses it to its tab strip (remembered) and gives the editor the whole column.
- **The dock's tabs:** **Brief** (lemon): who the job is for and a DRAFT pill, the **Goal**, **How to proceed**, the Plan (folded on request), **The job** (the story, open until the level's first run, folded after), Notes and the limits; the title is only in the top bar. **Drone** (lime, "#5"): the inspector; while paused the call stack and locals come first, then neighbours and globals side by side, then this tick's action, LED and resources, then events and the log. Every section folds from its heading (remembered); arrays and objects show as a summary (`Array(3) ▸`) that opens one level per click; top-level consts still as they were after setup sit in a Constants group, folded; while paused, an **Eval** box runs an expression as the paused drone, read-only, and **Pin** keeps it as a watch (per level), evaluated at every pause. **Results** (aqua, a ✕ / ✓ 5/5 / ▲ badge): an outcome card for the live run (a crash with the drones involved, their lines, Rewind 5 ticks, Inspect and per-drone step into; the goal; the time limit; or progress while it runs, with drones on someone else's pixel and error counts), a card for the check of every test (progress, **Solved!** with the score pills (the Drones pill only on levels whose `scoreDrones` says fleet size can vary; elsewhere every solution flies the same fleet), or Not solved with Load Test N), the code problems grouped by line (click: the line and the first drone), and the tests table (each test's last result; a row loads the test). Sandbox mode hides the Brief and the chips.
- **The dock switches itself** only for something the player did or a run ending, never takes the keyboard focus and never scrolls the editor; if collapsed, it expands. A new level opens on the Brief (scrolled to the top); selecting a drone (on the field, a neighbour pill, a crash or problem row, Inspect), hitting a breakpoint, or pausing or stepping a tick with a drone selected brings the Drone tab; a crash, a code error that stops the run, the start of a check and its verdict bring Results. Code errors in a run that continues only badge the Results tab. Each tab keeps its own scroll position; a revealed hint scrolls into view within the Brief only. Plan rows and the field still hover-link, because the Brief and the field are on screen together.
- **Level picker:** the title button in the top bar opens a popover with a labelled **Campaign / Sandbox** switch (returning to the last place in each mode) and the level list grouped by act ("Act 1 · Light shows, 1 of 6 solved", each level with ✓ solved and its best scores), or the sandbox list (premade worlds and the player's own sandboxes with Save as new, rename, duplicate and delete). It closes on a selection, Escape and a click outside; below 1100px the button keeps only the level number. Layout preferences live in `swarmgoals.ui.v1` (`src/ui/uiPrefs.ts`); the per-panel collapse flags of the old accordion are read and ignored.
- **Routes:** the URL hash names the place: `#/<levelId>[/<test>]` (test slug like `test-3`, or a 1-based index), `#/sandbox[/<premade>]`, `#/sandbox/my/<id>`. Selecting a level or test pushes a history entry, so Back and Forward move between levels. Hash routing works on GitHub Pages and with `?dev`. Without a hash the app opens on the first unsolved Act 1 level.
- **Modes:** the switch in the level picker flips between **Campaign** and **Sandbox**, returning to the last place in each. Sandbox mode lists the premade worlds and the player's own sandboxes (a named copy of a premade world plus code, saved through `src/storage.ts`; rename, duplicate and delete). `?dev` adds the developer controls: the runtime picker, mock programs, example scripts and the state hash.
- **Verification is automatic; there is no Submit button** (removed 2026-12-15 at the designer's request: letting a run reach its goal is how a solution is validated). When a live run of a puzzle reaches its goal, the code that ran is checked on every test case at once; the Results tab shows the progress and then **Solved!** with the scores, or which tests failed with a button to load the first one; a toast announces it (with a link to the next level). The level list updates immediately. (Play-test finding: when only a Submit button marked a level solved, winning a live run without pressing it left the level unsolved. A verdict toast closes when the player changes level; progress from a check that finishes later is still recorded.)
- **Crashes:** a burst at the crash cells, the crashed drones pulsing red until the crash is gone, a toast naming the root cause ("Crash at tick 42: drones 3 and 7 both moved into (5, 4)") with **Rewind 5 ticks** and **Inspect**, and the detailed report as the outcome card in the Results tab. Reset, a load, a test or level switch and a rewind to before the crash clear it.
- **Editor help:** hovering an API name shows its signature, description and return values; the same entries feed autocompletion. They live in one data file, `src/ui/apiDocs.ts`, for a later in-game manual.
- **Where step() ended:** between ticks (paused or idle), the selected drone's last `step()` is shown as a faint line highlight and in the inspector ("last tick ended at line 14: `move(1, 0)`"): the line of its last API call, or where it errored or ran out of budget. The VM reports the caller's line on every host call (`HostBridge.callSite`), and the World keeps it per drone (`DroneInspect.lastEnd`).
- **Orientation:** the 2D view draws every level, campaign and sandbox alike, as the flat grid seen from above: x to the right, y forward (away from the viewer), so y grows upwards on screen and row 0 is the bottom row. There is no per-level view setting.
- **Release views (design note):** the release has **two toggleable views** that read the same snapshots: the 3D isometric view as the default, and a polished top-down 2D **schematic view** for hard puzzles (exact cells, no occlusion, clearer links and labels). Today's Canvas renderer is the seed of the schematic view.
- **3D camera:** the 3D view opens at a fixed angle (yaw 20°, elevation 55°, orthographic) fitted to the field, and the player can move it (`OrbitControls` in `src/ui/scene3d/SceneRenderer.ts`): left drag orbits around the field's centre, right or shift drag pans along the floor (the orbit centre stays within the field), the wheel zooms towards the pointer (0.5x to about 110 px cells). The elevation stays between 20° and just short of straight down, so the floor is always below. A drag is not a click (more than 4 px of movement and the click does not select). Home or 0 (outside the editor), the round button under the 3D/2D toggle (shown only while the view is moved) and a level change reset the view; a resize keeps it. Picking and `droneScreenPos` read the live camera back (`basisFromMatrix`, `frustumFromCamera` in `geometry.ts`), billboards turn to it and the ground and clip planes are re-laid on each move; frames are still drawn only on change. The camera is not saved.

### Visual direction and themes (decided)
- **Act 1 is Candy Neon Night** (direction 5 of the style study): a funfair at dusk. Warm grape and plum surfaces, glass panels with thin translucent borders, glow instead of drop shadows, bubblegum pink, aqua and lemon accents, lime for success, tangerine red for danger. A dark field makes lit LEDs and target tiles the brightest things on screen, which is the information the puzzle needs.
- **One identity everywhere:** rounded toy shapes (20px panel radii, full pills), flat shading, chunky rounded display type (Fredoka), Outfit for the UI and JetBrains Mono for code, and the same layout and behaviour in every act.
- **A theme is a backdrop, a palette and lighting.** Each act names its theme; later acts get daytime themes, designed later. The UI frame stays recognisable across themes: panels, editor and toolbar keep their structure and mostly their surfaces, and take accent colours from the theme.
- **Backups:** the **focus** variant (the same style with the volume down: only LEDs, target tiles, the selection and crash markers glow; no ambient effects; quieter panels) is kept for later, as a toggle or automatic while editing and stepping. **Paper Theatre** is the alternative direction if a more original identity is wanted.
- **Readable without colour:** crash and success differ by words ("Lights out" with ✕; "Showtime" with ★ and "Solved!"), icons and position as well as red versus lime; passed and failed tests carry ✓ and ✕. Text tokens are checked for WCAG AA (4.5:1) by `src/ui/theme/contrast.test.ts`. UI motion respects `prefers-reduced-motion` (the 2D crash burst becomes a steady ring).
- **Theme system** (`src/ui/theme/`): a typed `Theme` holds `ui` colours (background, panel, raised panel, surface, line, text, muted, three accents, success, danger, warning), `code` colours (syntax, gutter, paused and "last" lines, breakpoints, errors), `fonts` (display, UI, mono), a `scene` palette for the renderers (field, grid line, pad, ghost tiles, drone body, shadow, link, selection, paused, crash, glow on or off) and the toast kicker `words`. `applyTheme(id)` writes the `ui`, `code` and `fonts` tokens as CSS custom properties on `<html>` (`--panel-raised`, `--code-keyword`, `--font-mono`) and sets `data-theme`; all CSS (`src/ui/style/app.css`) and the CodeMirror theme read only those properties. Renderers read `currentTheme().scene` and can subscribe with `onThemeChange()`. A level's theme is `themeForLevel(level)`: its optional `theme` field, else `ACT_THEMES[act]`, else `DEFAULT_THEME` (`neon-night`, which the sandbox also uses). A focus variant would be a partial token override plus `scene.glow = false`.
- **Fonts are self-hosted** (`public/fonts/<family>/`, variable woff2, Latin subset, each with its `OFL.txt`); the game makes no requests to Google.

### Debugger implementation (M2)
- **VM** (`src/jsvm/`, see [jsvm.md](jsvm.md)): a `LINE` instruction at each statement start, and again whenever evaluation reaches a later line (free in the instruction count), checks a per-drone breakpoint bitmap (lines 1-8191) and the step mode; step modes (into, over, out) compare the paused frame's call depth. `"paused"` results carry `depth` and `reason`. `getLocals()` and `getCallStack()` read a suspended drone's frames, which are plain data. Inspecting never changes a drone's memory counters, so it cannot change a run. Multi-line conditions and call chains step line by line; a pause, an error and the call stack report the same line. A breakpoint doesn't fire inside a callback written on its own line (`xs.some(r => r === null)`): it belongs to the statement there (jsvm.md, section 7).
- **Breakpoints per drone:** a breakpoint is a line (every drone) or `{ line, drone }` (`src/engine/breakpoints.ts`). The gutter's plain click toggles an all-drones breakpoint; right-click, Shift+click, a long press or Shift+F9 opens a small menu: break for all drones, only for the selected drone #N, only for a drone id typed in, or remove. A filtered breakpoint's dot carries the drone id as a badge (tooltip "Breakpoint: only drone #7"). `World.setBreakpoints` gives each drone's VM only its own lines, so a filter costs nothing at run time, in setup and in `step()` alike. Prefs (`swarmgoals:breakpoints:<level>`) and debug reports store the same list; older saves, plain line numbers, still load.
- **Engine:** `World.advance()` runs a tick until it ends or a drone pauses; `resume(mode)` continues. `step()` keeps its old meaning and never stops. When a step leaves `step()`, the debugger follows that drone to its first line in the next tick. A breakpoint hit in another drone cancels the pending step, as in Visual Studio. A test drives thousands of pauses and step commands and checks that the result matches a straight run exactly.
- **Setup phase:** every drone's top-level code (and `init()`) runs once, in id order, before tick 1, each with a full instruction budget. The VM compiles first (`compile()`) and runs setup through the same resumable path as `step()` (`setup()`), so breakpoints, stepping, the call stack and locals work there too. SimHost runs setup at load and Reset (`World.runSetup()`): without a breakpoint in it, setup finishes at once and the top-level variables are visible at tick 0; with one, the reset ends paused there (drone 0 first; Continue moves to the next drone, then into tick 1). A setup pause is `tick 0`: the tick pill reads "tick 0 (setup)", the debug strip "setup · line 11 · drone #0", the Drone tab "Setup (before tick 1)". Setting a breakpoint on a top-level line once setup has run shows a hint to Reset. Headless `World`s (verify, tests) run setup in the constructor, so `loadErrors()` is complete at once; with `deferSetup` it holds compile errors until setup has run, and SimHost reports top-level errors found after a setup pause as `setupErrors`. Rewinding to tick 0 lands after setup. During setup only reads work (`id`, `pos`, `neighbors`, `plan`, `random`) and `log()`; actions (`move`, `stop`, `broadcast`, `light`, `status`) throw "move() only works inside step(): top-level code runs once, before tick 1. Call it from step() instead.", a load error that fries the drone (`World.noActionInSetup`). The rule is the phase, not the function: a helper that acts is fine when `step()` calls it.
- **Staggered boot:** a level (or one of its tests) may give each drone a boot tick (`LevelConfig.boot`, by id). A drone booting at tick *B* > 1 is skipped by the setup phase and runs no code before tick *B*: it sits dark in its cell (an obstacle like any drone), sends nothing, and neighbours list it with empty `data`. In tick *B*, in its id-order turn, its top-level code runs and then, at once, its first `step()`; its own tick counts therefore start late. Its top level is debuggable in that tick exactly like setup (the pause carries `booting: true`; the debug strip reads "boot · line N · drone #k", the Drone tab "Booting (tick B, ...)"), and actions there throw "...top-level code runs once, when the drone boots (tick B)...". An error in a late top level is a runtime error at tick *B* (the run ends with onError "end"), not a load error. Snapshots mark such a drone `booting`; the 2D view draws it powered down with a dashed edge, the 3D view rests it on the field; the inspector's pill says "booting". `id()`, `pos()` and `plan()` are unchanged; the state hash is unchanged (boot ticks follow from the level); rewind checkpoints carry the boot state and the VMs' setup progress.
- **Rewind:** every 25 ticks the host keeps a checkpoint: the runtime's `snapshot()` of every VM plus a generic deep copy of `World`'s fields. A rewind restores the nearest checkpoint and re-simulates the rest. The JS runtime's `snapshot()` copies every drone's state as plain data, keeping frozen host data by reference (see [jsvm.md](jsvm.md)). A runtime without `snapshot()` (the mock) rebuilds the world and re-simulates from tick 0.

## 8. Tech architecture

| Area | Decision |
|---|---|
| Platform | Browser |
| Game code | TypeScript |
| Player language | **A strict subset of JavaScript** (decided 2026-12-16, after the spike in [jsvm.md](jsvm.md)), run by our own bytecode interpreter in TypeScript (`src/jsvm/`): acorn parses, a validator rejects everything outside the subset with a friendly message, and a stack VM runs it. Every accepted program is valid JS that means the same thing in a browser. Ids, `plan()` rows and frames count from 0, so `plan()[id()]` is a drone's own row. |
| Isolation | One VM (value stack, frames, globals, RNG) per robot; host data such as `plan()` and broadcasts is deep-frozen and shared |
| Simulation | Web Worker with a fixed timestep (for example 20 ticks/s), separate from the render frame rate. A clear message protocol connects the worker and the UI. |
| World model | **Integer grid** for every chassis, lying flat: drones move on a **horizontal plane** (x right, y forward), never up and down in y. Altitude, if it comes, is a separate extension of a few discrete z layers (see *Robot deaths*), not y. |
| Orientation (decided) | The grid is a horizontal plane. The release camera is an **isometric view looking down** at it; the 2D schematic view looks straight down, with y upwards on screen. Act 1 was first drafted as a vertical side-on plane (y as altitude); that was dropped so that every act, and the later z layers, share one plane. |
| Grid positions | Positions read like `6, 54`, not `6.4342, 54.4556`. This is less realistic, but much easier to play, and integer maths removes floating-point determinism problems. The renderer interpolates between cells so motion still looks smooth. |
| Rendering | **The simulation is 2D; the release renderer is 3D** (proposed). Spikes and the MVP use Canvas 2D. The release uses Three.js: instanced, flat- or cel-shaded low-poly meshes under a fixed isometric (or slightly tilted orthographic) camera looking down at the flat grid, with shadows, and glow on the light-show LEDs. Debug overlays (comm links, labels, crash markers) are drawn in a flat layer on top. The renderer only reads world snapshots, so swapping it touches nothing else. Two toggleable views: 3D isometric (default) and a top-down 2D schematic view for hard puzzles, grown from today's Canvas renderer (see section 7). |
| Build tooling | Missing tools run in a **podman** container (the browser smoke tests use a Playwright image), since nothing is installed on the host. Node, npm and bun are on the host. |
| Web tooling | Vite, TypeScript and Vitest |

Rejected: the Buzz language itself (we copy its concepts instead), QuickJS (its interrupts aren't exactly deterministic), raw JS with `new Function` (no real sandbox), Godot and Unity (not needed for this scope). Until 2026-12-16 drone code ran on an earlier embedded runtime; [jsvm-spike.md](jsvm-spike.md) records why our own JS interpreter replaced it: engine ticks are faster, and players already know JavaScript.

### JS runtime
The details, measurements and risks are in [jsvm.md](jsvm.md).
- **The subset:** `let`, `const`, functions and arrows, `if`, loops (`for`, `for...of`, `while`), arrays, objects, destructuring (`const { x, y } = pos()`), template literals, `===` (with `same(a, b)` to compare contents), `??`, `?.` and a deterministic part of `Math`. Rejected at load with a message saying why and what to use: `var`, `==`, `class`, `new`, `this`, `try`, regular expressions, `Math.random`, `Date`, `console` and so on.
- **Style for starters:** plain top-level `const` for constants and plan data, top-level `let` for state, `const { x, y } = pos()`.
- **Missing values are errors**, not a silent `undefined`: reading a missing property or an index past the end, `let x;` without a value, calling a function with too few arguments, and using the result of a function that returned nothing. Code that expects a gap says so: `n.data.count ?? null`, `"count" in n.data`, `o?.x`, a destructuring default. The exact rules are in [jsvm.md](jsvm.md), section 2.
- **`random()`** is a seeded RNG for each robot (`Math.random` is rejected).
- **CPU budget:** every bytecode instruction costs 1 (statement boundaries are free), a builtin call costs 1 plus 1 per element it touches. What happens when a robot exceeds the budget is set per level: it skips the tick, it is "fried", or it **yields and continues next tick**, so it simply thinks more slowly. The budget is also a visible game mechanic. Act 1's budgets (50,000) are about 200 times the reference solutions' peak use.
- **Memory cap:** an approximate "values held" figure, measured by walking the reachable values when a drone's allocations could pass the cap; garbage never counts, so the error is deterministic.
- **Pausing:** the frame stack is data, so stopping mid-`step()` (budget yield, breakpoint, single step) is returning from the interpreter and resuming is calling it again.
- **Determinism:** no clock or `Math.random`; arithmetic is IEEE doubles; `String(number)`, `Math.round` and object key order are exactly specified by ECMAScript; transcendental functions are left out.
- **Sandbox:** player values are host JS values, so the VM keeps its internals behind symbols, filters function-valued property reads and freezes host data. This needs a careful review before release.
- **Callback-taking array methods** (`map`, `filter`, `find`, ...) are written in the subset itself and compiled as hidden bytecode, so a budget can run out inside a callback and resume there.

### Script models
- **Now:** a per-tick `step()` (plus an optional `init()`), suited to reactive behaviour such as gathering or avoiding collisions.
- **Deferred:** a sequential `main()` with blocking helpers (`move_to`, `wait`, `wait_for`). The JS VM's frames are data, so a blocking call can suspend the whole stack; players would write plain code (`if`, loops, functions) and never see generators or `await`. This would be purely additive later.

## 9. Robot API (Buzz-inspired)

```js
id()  pos()  battery()                 // id() counts from 0; pos() is {x, y} (also [x, y]): integer cells, x right, y forward
move(dx, dy)  stop()                   // one cell per tick on the horizontal plane; applied after all robots step
neighbors()                            // live robots in comm range (radio): [{id, dx, dy, dist, data}] (plus carrying: true/false where robots carry shelves); dead robots don't transmit
plan()                                 // the level's read-only data, the same for every robot; plan()[id()] where rows are per robot
broadcast(key, value)  listen(key, fn) // delivered next tick; size-limited
sense()                                // physical sensing in sensor range (Act 2): [{kind, dx, dy}], kind "wall", "pallet", "edge", "shelf" (resting, with its name) or "station"; later wrecks, chargers, the desk
lift()  drop()  carrying()             // warehouse robots (from 2-2): lift the shelf overhead, put it down, the carried shelf's name or null
log(text)  status(label)  random()     // random(): seeded per robot, in [0, 1)
light(r, g, b)                         // the LED (a status lamp on ground robots)
// planned for Act 2: a shared memory for the swarm, floor marks (mark(n), read through sense()) or a
// gossip board (board.put / board.get, merged with neighbours each tick): open question 13 in levels-plan.md.
// It replaces the old stigmergy.put/get idea. swarm.join/leave/in_group was cut (2026-12-18).
// array methods (neighbors().filter(...), .map, .some, ...) replace the old neighbors_filter/map/reduce idea
```

### Simulation tick
1. Deliver messages.
2. Run `step()` for every robot in id order (0, 1, 2, ...).
3. Resolve moves (see *Movement and conflicts* below) and apply them.
4. Check win, lose and checkpoint predicates.

### Movement and conflicts
- **Moves:** start with 4-way moves; 8-way is the target. Diagonals add corner-cutting and diagonal-crossing rules, so they come second. Comm and sensor range use Chebyshev distance once moves are 8-way, so that range matches movement.
- **Speed:** one cell per tick. Faster or slower chassis, and bigger or smaller robots, are a later stage.
- **Collisions end the run.** There is no bump or partial-damage mechanic. Every robot declares an intended target cell, and any of the following is a crash that fails the run:
  - Two or more robots moving into the same cell.
  - A robot moving into a wall, an obstacle or the edge of the map.
  - Two robots swapping cells (passing through each other).
  - A robot moving into a cell whose occupant stays put. This repeats until nothing changes, so a crash can propagate along a queue of robots.
- **Allowed:**
  - Following: a robot may move into a cell that its occupant leaves in the same tick (a train of robots).
  - Longer rotations (A→B→C→A), since no two robots pass through each other.
- The rules are symmetric and don't depend on id order: there is never a "winner" in a conflict.
- **A crash is a debugging moment, not just a fail screen.** The UI should name the tick and the robots involved, show where they were heading, and offer to rewind a few ticks and jump to each robot's code.
- **Collisions must be avoidable using local information.** Sensor range must be at least 2 cells (Chebyshev distance), so that any robot that could reach the same cell next tick is visible. Level validation enforces this (`comm.range` and `sensorRange` are integers >= 2, and a level with pallets must give its robots `sense()`). Live robots are seen through `neighbors()`; static things (walls, pallets, the map edge, later wrecks) through `sense()`.
- **`sense()` (built 2026-12-19, roadmap item 9):** returns a fresh array of frozen `{kind, dx, dy}` entries for every cell within `sensorRange` (Chebyshev, level setting, default 2) of the robot, its own cell included, that holds something: `"wall"` (the fixture layer: `obstacles` and `walls`), `"pallet"` (the object layer: `pallets`, replaced per test) or `"edge"` (a cell beyond the map, one entry per cell, so `blocked(dx, dy)` treats the edge like a wall). Free cells and robots aren't listed. Sorted by `dy`, then `dx`. It is a read, so it works in top-level code too. Cost: 1 instruction for the call plus 1 per entry; the array is charged to memory, the entries are shared. Gated per level (`api`); it arrives in 2-1 Night shift. A pallet is an obstacle to every robot: driving into one is an `obstacle` crash with `hit: "pallet"` ("drone 0 hit a pallet at (1,3)").
- **Shelves and stations (built 2026-12-19, roadmap items 10 and 11):** three layers: fixtures (walls, stations), objects (pallets, shelves) and robots. A shelf has a name, a cell, a home cell and `carriedBy`. **The under rule:** an empty robot drives under resting shelves; a laden robot moving into a cell with a resting shelf crashes (`obstacle`, `hit: "shelf"`); a laden robot may follow another into the cell it leaves (that shelf is carried, not resting). `lift()` and `drop()` are the robot's action for the tick, like a move (the last call wins). Each move is a transaction: the engine asserts that every carried shelf is on its carrier's cell and its carrier is a live robot carrying it, resolves the moves, puts each carried shelf on its carrier's final cell, applies the lifts and drops, and asserts again; a broken assertion is an internal engine error (thrown, reported by the worker, failing any content test), never a player crash. Player mistakes (`lift()` with no shelf here or while carrying, `drop()` while empty or on a station) are runtime errors at the call. An order names a shelf; it is done once the shelf has stood on a station for the order's pick time (tick ends in a row, default 1) and has then been dropped in its home cell; the `"orders"` goal wants every order done.
- **Chassis (built 2026-12-19):** `chassis: "air" | "ground"` (default `"air"`). Ground robots are drawn as wheeled lifters (2D: four wheels at the sides; 3D: a squat body on four wheels, no rotors, no hover); the rules are the same. A ground level may not schedule `failures` yet: a ground robot that dies must leave a wreck (roadmap item 8), which arrives with 2-7 Low battery.

### Robot deaths
- **Deaths caused by the player's code end the run.** These are bugs: collisions, runtime errors and hitting the memory cap. Going over the CPU budget is not a death: the robot skips the tick or continues on the next one, depending on the level.
  - **Built (2026-12-15):** `LevelConfig.onError` defaults to `"end"`, which every campaign level and sandbox world uses. A runtime error or memory death in `step()` ends the run at the end of that tick as a `crash` outcome, exactly like a collision: the `CrashReport` has reason `"error"` or `"memory"`, the drone, its cell, the error message and the line. The errored drone's move that tick is dropped; the other drones' moves still resolve, and errors are listed before collisions of the same tick. The UI is the crash UX: the toast ("Crash at tick 3: drone 0's code failed at line 7: cannot read `r` of undefined (`me` is undefined)"), the red pulse and burst, the details report (with a button to the line), and **Inspect**, which selects the drone and moves the editor to the line. `"skip"` and `"fry"` remain only for engine tests. The content tests require `"end"` (or no `onError`) in every level.
  - **Level-caused deaths (built 2026-12-16, roadmap item 6):** `LevelConfig.failures` (replaced per test like `boot`) schedules failures: each happens at a tick (`tick`) or `delay` ticks after a checkpoint (`afterCheckpoint`, 1 = the first keyframe), and takes drones by id (`drones`), whoever is in some cells then (`cells`), or `randomLit` live drones with a lit LED, drawn from the test seed and the failure's index (so a rewind or a rerun draws the same). An optional `cause` ("battery failure") is the level's word for it. A failure happens at the start of its tick, before any drone runs: `World.kill(drone, "dead", "level")` marks the drone `lost` and it vanishes, with no wreck, no cell (move resolution skips it, so another drone may fly into its cell at once), no radio and no place in `neighbors()`. The run goes on: a level death never reaches `endRun()`, the crash report or `stats.fried`. Goal predicates ignore it like any dead drone. It is kept apart from booting (a drone may be lost before it boots). Snapshots carry `lost: {tick, cause}` per drone and `failures` (the events so far); the inspector says "LOST: battery failure at tick 21"; the event joins the drone's events as kind `lost` (never its `lastError`); the timeline marks each failure and the status bar counts them; the 2D view fades the drone out with a small spark, the 3D view shrinks it with a spark ring. The state hash counts a lost drone as its own state. Checkpoints copy the failure log like any other field; the debugger doesn't follow a drone into the tick it fails in.
- **Deaths caused by the level are a mechanic, and the run continues.** Examples: a turret, random failures injected at seeded times, an empty battery, and the CTF enemy. They reward robust swarm logic over hard-coded plans. Goals in these levels tolerate some loss, e.g. "show at least 90% of the picture", which makes spare robots a strategy.
- **What happens to the body depends on the chassis:**
  - A flying robot drops out of the show and disappears from the grid.
  - A ground robot leaves a **wreck**: an obstacle in its cell, visible to `sense()` but not to `neighbors()`.
- **Coordination is a core lesson.** Two identical programs heading for the same cell will crash. Breaking the symmetry, by reserving cells over `broadcast`, by priority on `id()`, or with `random()` back-off, is worth a level of its own.
- **Later:** cells smaller than robots, where a robot has a footprint such as 2×2. This allows finer positioning and robots of different sizes.
- **Later: a 3D engine for flying chassis.** Cells become `(x, y, z)` with a small number of discrete altitude layers stacked over the horizontal (x, y) plane; y stays forward, never altitude. Drones can then pass over each other, and over ground robots, and duck under cover; obstacles get a height. Collision rules carry over unchanged, applied to 3D cells.
  - Keeping the door open costs almost nothing now. `pos()` can later gain a `z` property (and a third element), and `const { x, y } = pos()` and `const [x, y] = pos()` still work. `move(dx, dy)` can later accept an optional `dz` that defaults to 0. Internally, store positions in a way that can gain a `z` field without changes everywhere else.

Neighbour queries use a spatial hash grid. All randomness comes from one world PRNG, plus one PRNG per robot derived from it. The simulation never uses `Math.random`, wall-clock time or unstable iteration order.

### Level format (draft JSON)
Map size, obstacles, spawn mode and zones, chassis and count for each program group, targets, physics, comms parameters (range, latency, loss, bandwidth), budgets (CPU, memory, battery), goal predicate with hold duration, checkpoints, time limit and test cases.

A test case (`src/engine/testcase.ts`) may replace the level's `spawn`, `seed`, `boot`, `droneCount`, `goal`, `plan`, `failures` and `pallets`; `applyTestCase` builds the config it runs with, and the level file validator normalises every test's config and places its spawn, naming the test in any error (a test with its own drone count needs a spawn and boot list of that size). The live view (its pad, Plan tab and ghost) follows the shown test. Broadcast limits are comm options, `maxKeys` (default 16 per tick) and `maxValueBytes` (default 256 bytes of JSON per value); a level that sets smaller ones lists them in the Brief's technical line, and a refused broadcast's error names the limit ("...this level's radios carry 1 key per tick, and `l` was already sent, so `r` can't go too...", "...carry at most 3 bytes per value: a whole number up to 999, or down to -99").

## 10. Open questions

- Which acts go in, and in what order. Is light shows → warehouse → CTF right?
- Whether the default spawn mode should be fixed, zoned or placed, and when placement unlocks.
- The CTF opponent: scripted AI only, or async PvP as well?
- The default behaviour when the CPU budget is exceeded: skip, fry, or yield and continue.
- Whether, when and how to add the coroutine `main()` model.
- Scoring metrics for each act.
- What exactly the first stage looks like: map, goal, starter code, what it teaches.
- Grid rules still open: diagonal corner-cutting and crossing rules for 8-way moves (diagonal crossings will likely count as collisions); whether rotations should also count as collisions.
- Mobile support: playing and writing code on a phone or tablet, or only watching and sharing replays there?

## 11. Milestones

### M1: technical spike
1. A drone VM: load a script, run and resume `step`, a per-tick instruction budget, a memory cap, deterministic iteration order.
2. A Web Worker hosting N = 20 robots with one state each, running the fixed-timestep loop.
3. The minimal API: `id`, `pos`, `move`, `neighbors`, `broadcast`, `log`.
4. A Canvas 2D renderer that draws robots, with comm links drawn faintly.
5. A sample script using only `neighbors()` that suits the grid (boids is a continuous-space demo): for example, scattered robots gather into a compact cluster without collisions, or spread out to cover the area.
6. Things to prove:
   - the gathering or spreading behaviour emerges
   - `while (true) {}` is cut off by the budget and the simulation keeps running (and test a yield-on-budget variant)
   - allocating without limit hits the memory cap cleanly
   - the same seed gives an identical hash of positions after 1,000 ticks, including a script that iterates string keys with `Object.keys`
   - a line hook can pause and resume a drone mid-`step`
   - time per tick at 20, 100 and 500 robots

**Status: done (2026-12-15).** `test/integration/m1.test.ts` runs the checks on the JS runtime (`scripts/*.js`).
- `gather.js` and `firefly.js` reach their goals on every seed tested.
- An infinite loop costs exactly one budget event per drone per tick, and the run continues. Memory hogs die cleanly at the cap (since errors end the run, the first one ends it with a memory crash report).
- The state hash after 1,000 ticks is identical for the same seed and differs between seeds.
- The line pause works, and stepping into called functions works too (VM tests).
- The budget is exact to one instruction. Instruction counts are the same with and without the debugger.
- Maths uses only exactly specified ECMAScript operations, plus our own correctly rounded `**`/`Math.pow` (see [jsvm.md](jsvm.md)).
- Performance running `gather.js` (node, 2026-12-16):

  | Robots | ms per tick |
  |---|---|
  | 20 | 0.15 |
  | 100 | 1.6 |
  | 500 | 9.6 |

- **Known gaps:**
  - Not yet tested in Firefox or Safari.
- **Spike decisions:**
  - ~~Drone ids start at 1 (confirmed).~~ Superseded with the switch to JS (2026-12-16): ids start at 0, like JS arrays, so `plan()[id()]` works.
  - ~~Fried drones appear in `neighbors()`.~~ Superseded by *Robot deaths*. Errors and memory deaths now end the run (done), and `neighbors()` lists only live robots (done, 2026-12-16). `sense()` is done too (2026-12-19).
  - Still awaiting review:
    - In yield budget mode, a pending move applies on the tick `step()` completes.
    - `random_in_zone` spawns have an opt-in `connected` flag that redraws them deterministically until the swarm starts comm-connected.
    - The sandbox removes `warn`, `utf8` and `string.dump`, and `setmetatable` rejects `__gc`.

### M2
A code editor (CodeMirror or Monaco) with syntax highlighting; run, reset, step and an inspector; three hand-made levels; scoring.

### M2 status: levels, goals, scoring (draft content)
- **Level files:** `src/levels/act1/*.json`, validated by `src/levels/schema.ts` and loaded by `src/levels/index.ts`. A file wraps the engine's `LevelConfig` (`config`: `maxTicks` is the time limit, `vm` the CPU and memory limits) with `id`, `act`, `order`, `title`, `client`, `briefing`, `goal` (text), `hints`, `starter` (a `.js` file in `src/levels/starter/`; levels have no language field, drone code is always JS), `tests` and `meta.draft`. Each test is `{name, label?, seed?, spawn?}`. `spawn` replaces the level's spawn (for example an explicit `fixed` cell list), and `seed` defaults to 1. Names must be unique, and every test's spawn must place. First light and Crossing paths have one test each. On the beat has five, with pad orders frozen as explicit lists: in id order, three shuffles, and reversed. Sandbox demos run one implicit test; `?seed=N` in the URL overrides its seed, for development only. Reference solutions live in `src/levels/solutions/` and are only used by tests, never bundled. **Decoys** (wrong solutions that must fail) live in `src/levels/decoys/<levelId>/<name>.js`, first line `// decoy: <reason>`; `test/levels/decoys.test.ts` checks that every level's reference passes every test and each decoy fails at least one, and that a `crash-` decoy ends the run (collision, error or memory) on at least one. The rule is written at the top of that file.
- **`plan()`:** read-only level data, the same for every drone (`config.plan`). The World hands it to each drone's VM with `DroneVM.loadPlan()` before loading the player's code, so nothing is prepended and line numbers are unchanged. The JS VM deep-freezes it once and shares it between drones; a write raises "this value is read-only" at the player's line. Arrays count from 0: with `planIndex: "id"`, row *i* belongs to drone *i*. `src/engine/plan.ts` checks a level's plan against depth and size limits when the level loads.
- **Plan panel** (`src/ui/planPanel.ts`, model and "Copy as JS" text in `src/ui/planView.ts`): the Brief tab shows the level's plan under the goal and the hints, in a collapsible **Plan** block (its open state is remembered; no plan, no block). One line says every drone gets this same data from `plan()`, and, where the level sets `planIndex: "id"` (1-1, 1-2), that `plan()[id()]` is your own row. An array of records is a compact mono table: the index (with the drone's animal where the field shows animals and rows are drone ids), then the fields in the shared order **x, y, r, g, b, then the rest alphabetically**, with a colour swatch after b. Other shapes render generically: maps as key-value rows, nested tables under their path (`plan().frames[1]`), scalars inline; at most 600 rows are drawn, the block scrolls inside itself. **Hover linking:** a row highlights its cell (records with x, y) and, in `plan()[id()]` levels, its drone, through the renderers' `highlight` (a soft ring in the selection colour, 2D and 3D); hovering a drone or tile on the field marks its rows and shows the row's cell. **Copy as JS** copies a readable JavaScript literal equal to `plan()` (tested in the real VM). The inspector prints tables in the same field order.
- **Orientation:** there is no per-level view. Every level is a horizontal plane drawn with y upwards on screen (row 0 at the bottom). Act 1 levels put the launch pad on row 0, the near edge, so in code `y` grows forward, away from the pad, with no flipping anywhere in the engine or the API. (An earlier draft had `config.view = "side"`, with y as altitude; it was removed.)
- **Picture goal:** every target cell holds a live drone whose LED is within `tolerance` (per channel, default 40) of the cell's colour. Any drone may fill any cell, unless the cell has a `drone` id (an **assigned cell**): then only that drone fills it, and a wrong drone there doesn't count (and, filling nothing, must be dark like any other). Every other live drone inside `frame` (default: the whole map) must be dark, with every channel at most `darkMax` (default 16). Fried drones are ignored: they don't fill cells and don't need to be dark. `GoalState` reports `filled` (cells filled correctly) and `wrongDrone` (assigned cells held by another drone) from the last evaluation; the status bar shows "pixels 9/12" and "(6, 6) wants the duck (drone 0), not the pig (drone 4)", the inspector a "mascot" row with the drone's own spot, and Submit's timeout reason the same.
- **Toy animals:** every drone id has a fixed, purely cosmetic animal, cycling through twelve (`src/ui/animals.ts`, by id from 0: 0 duck, 1 frog, 2 cat, 3 bear, 4 pig, 5 bunny, 6 fox, 7 panda, 8 mouse, 9 owl, 10 penguin, 11 lion). They are drawn with canvas paths into one sticker atlas (white border, readable on lit and dark bodies). 3D: a billboard topper on the far-left corner of the top face (the id stays readable in the middle); on assigned tiles a faint icon while empty and an upright place card at the near corner once occupied, ringed in the crash colour when the wrong drone is there. 2D: a sticker on each drone's top-left corner, the tile's animal faint in the middle or as a corner badge (ringed when wrong). Shown when the level assigns cells or has at most 64 drones, and cells are at least 14 px; `?animals=on|off` overrides. Cost: three instanced draws; at 500 drones (forced on, SwiftShader in the container) 15.9 fps against 17.1 fps without.
- **Sequences and checkpoints:** `{type: "sequence", keyframes: [{label, predicate, holdTicks?}]}`. Keyframes are worked on in order: keyframe k is evaluated only after k-1 has been held, from the next tick. Every keyframe is a checkpoint, and a plain goal is one checkpoint. `GoalState` carries `checkpoint`/`checkpoints`/`checkpointTicks`, the current keyframe and label, and its picture cells (for ghost drawing).
- **Scoring** (`src/engine/scoring.ts`; lower is better, each metric's best kept separately):
  - **Code size:** JavaScript tokens (acorn's tokenizer), excluding comments and whitespace. A whole string literal is one token; semicolons are free, so code scores the same with or without them.
  - **Ticks:** the tick the goal completed, worst case over the test cases.
  - **Drones:** the level's count; the largest when tests differ in size.
  - **Energy:** cells moved plus drone-ticks with the LED not fully off, worst case over the test cases.
- **Verification:** `verify` runs the code on every test case in a second worker (`SimHost` handles the message), streaming `verifyProgress` and then `verifyResult`. Progress, best scores and the player's code are stored in `localStorage` (`src/levels/progress.ts`).
