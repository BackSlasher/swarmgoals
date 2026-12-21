# SwarmGoals: level progression plan (draft)

A draft plan for every level after the three that exist: Act 1 in full, Acts 2 and 3 in outline, the engine backlog the levels imply, and the product calls left for the designer. Nothing here is built. Numbers (field sizes, tick limits, drone counts) are first guesses to be tuned in play tests.

Conventions used below:

- Maps are drawn as the 2D view shows them: x to the right, y forward (up on screen), row 0 at the bottom. `d` is a drone on the pad, other marks are explained under each map.
- **NEW** marks an engine feature that does not exist today. Everything else was checked against the current engine (`src/engine/types.ts`, `level.ts`, `world.ts`).
- "Checked by simulation" means the sketched algorithm was run in a throwaway model of the collision rules (contest, swap, blocked, edge) over a few thousand random cases. It was not run in the real engine with real drone code, so treat it as strong evidence that a solution exists, not as a reference solution.

---

## 1. Design principles

### 1.1 What each act teaches

| Act | Chassis | The player learns | Feel |
|---|---|---|---|
| 1. Light shows | Quadcopters, `light()` | The swarm toolkit: shared clocks, position over identity, `neighbors()`, `broadcast()`, relaying, rules of the road, agreement, surviving losses | Tutorial that turns into real puzzles. Every solved level is a small show. |
| 2. Warehouse | Wheeled lifters, `lift()`/`drop()`, `sense()` | Systems that run forever: traffic rules, queues, task allocation, a resource with a cliff (battery), digging out, surviving breakdowns; CPU as a score | Throughput optimisation; the Incredible Machine side of the game. |
| 3. Capture the flag | Quadcopters, 8-way, vision | An adversary: stealth, prediction, the cost of talking, defence, unreliable radio | Endgame. The enemy runs the same API and its code can be read. |

Act 1 goals are static pictures, so the player can always see what "right" looks like. Act 2 goals are rates, so the player learns to think about steady state. Act 3 goals are contests, so the player has to think about someone else's program.

### 1.2 Rules for every level

1. **One new idea per level.** Each level has one lesson and one "aha". If a level needs two new things, it becomes two levels.
2. **Never "more drones".** Drone count only grows when the idea needs it (a relay needs a long line; a reservation needs a crowd).
3. **The previous level's solution should fail visibly.** The most natural wrong answer is the code the player just wrote. Each level is built so that code crashes or draws a broken picture, and the failure points at the lesson.
4. **Hard-coding is harmless or defeated.** In 1-1 and 1-2 there is one fixed test and a hard-coded table is allowed; it costs tokens. From 1-3 the tests differ in exactly the thing a table would encode.
5. **Collisions are avoidable locally.** Every level's safe solution uses only what a drone can see within range 2. Where a level has obstacles the plan doesn't describe, `sense()` must exist first (Act 2).
6. **Every histogram has a story.** Each level description says what a player chasing code size, ticks or energy would try. Where a histogram is flat by construction (ticks in 1-1), that is said, and it is acceptable only in the first levels.
7. **Each level ships three scripts for the content tests:** the reference solution (passes every test), and at least one named *decoy* (the naive solution, which must fail at least one test). A level whose decoy passes is broken. This is a cheap content-pipeline check, built: see roadmap item 1 and the rule at the top of `test/levels/decoys.test.ts`.
8. **A job, a client, a joke.** Briefings are two short paragraphs: what the client wants, and what is different this time. New rules (a randomness step, a limit) are announced in the briefing in plain words.
9. **Spoonfeed early (designer review, 2026-12-16).** The audience knows some code but not swarm programming. In the first levels the starter and the first "How to proceed" hint state the intended approach outright, and the player implements it. Without that, players invent mechanisms far more complex than the lesson (a play-tester read 1-2 as "drones must negotiate swapping places"). Each later hint goes one step further, ending with nearly the code. Hints get less explicit as the act goes on. Starters also model good JavaScript for players to copy: plain top-level `const NAME = ...` for constants and plan data, top-level `let` for state, both declared once at the top, and `const { x, y } = pos()`. Ids, plan rows and frames all count from 0, so `plan()[id()]` is a drone's own row; the starters' comments say "counting from 0" wherever an index appears.

### 1.3 Difficulty curve

Act 1 rises in three steps, with a breather after each hard level:

```
difficulty
5 |                                                                         #
4 |                                                 #     #     #     #     #
3 |                         #                 #     #     #     #     #     #
2 |       #           #     #     #     #     #     #     #     #     #     #
1 | #     #     #     #     #     #     #     #     #     #     #     #     #
   1-1   1-2   1-3   1-4   1-5   1-6   1-7   1-8   1-9   1-10  1-11  1-12  1-13
```

- 1-1 to 1-3 are solvable by a beginner who knows `if` and a variable. Starter code runs and nearly works.
- 1-4 to 1-8 need a loop over `neighbors()` and one piece of state. Starter code contains the loop skeleton.
- 1-9 to 1-13 are real puzzles. Starter code gives helpers only (1-11 and 1-12 also give the parts of the answer that aren't the lesson).

Act 2 starts back at difficulty 2 with three calm levels (new chassis, old skills: 2-1 to 2-3), rises through traffic and queueing (2-4, 2-5) to three hard levels (2-6 to 2-8), and ends at 5 with Peak season. Act 3 starts at 3.

### 1.4 When each API feature and limit arrives

| Level | New API | New limit | Randomness step | `plan()` holds |
|---|---|---|---|---|
| 1-1 First light | `id pos move light plan` | (none) | 1: one fixed test | Full assignment: `plan()[id()]` |
| 1-2 Crossing paths | a tick counter of your own | collisions matter | 1 | Full assignment, and it is binding |
| 1-3 Out of the van | (none) | | **2: shuffled ids** | Pixels in pad order |
| 1-4 Head count | `neighbors()` | | 2, plus pad gaps per test | Pixels, left to right |
| 1-5 Count off | `broadcast()` | **comm range** (2) | 2 | Pixels, left to right |
| 1-6 On the beat | (none; a tick counter as a clock) | | 2 | Frames, by pad column |
| 1-7 Right of way | `random()` available | time limit as a constraint | **3: random positions in a zone** | Field size only |
| 1-8 Merge | (none) | | 3, plus a private berth per drone | Each drone's own berth: `plan()[id()]` |
| 1-9 Centre stage | (none) | **broadcast size** (1 key, 3 bytes): send only what matters | 3: drone count varies | A palette only |
| 1-10 Wake-up call | (none) | time limit 240 | **4a: boot times** | Frames, by pad column |
| 1-11 The show must go on | (none) | **level-caused failures** | **4b: failures** | Pixels and spare bays |
| 1-12 Musical chairs | `route()` (the autopilot's path planner) | all of the above, default sizes | 3 | **The picture only** |
| 1-13 Encore | (none) | comm range 2; the drone count varies and nothing gives it | 3: drone count varies, heap wider than the radio | The picture for every possible count (`faces[n]`) |
| 2-1 Night shift | `sense()` | sensor range (2) | 3: pallets per test | The bays; nothing about pallets |
| 2-2 Pick and place | `lift() drop() carrying()` | the under rule | 1 | Each robot's order |
| 2-3 Standing order | (none) | **throughput goal**, stall report | 2 | A repeating order list per lane |
| 2-4 Rush hour | (none) | | 2, plus the order mix | One shared order stream |
| 2-5 Orderly queue | (none) | pick times | 2 | Orders with pick times |
| 2-6 The board | the gossip board: `board.put() board.get()` (open question 13) | **order deadlines** | **4a: order arrival** | Nothing; orders arrive by radio from the desk |
| 2-7 Low battery | `battery()` | **battery** | 3: starting charge | Orders; the chargers |
| 2-8 Back of the cupboard | (none) | | 2, plus the orders | Orders |
| 2-9 Peak season | (none) | CPU as a **score**, not a limit | **4b: breakdowns** | Nothing; orders from the desk |
| 3-1 | 8-way `move`, `face()` | being seen | 4a: guard phase | Map |
| 3-2 | `tag()`, flags (the guards' code stays hidden; the Brief describes what they do) | | 4a | Map |
| 3-3 | | **radio is overheard** | 4a | |
| 3-4 | `tag()`, `player_placed` | | 4: raider scripts | |
| 3-5 | | **latency and packet loss** | 4 | Nothing |
| 3-6 | | **memory** (small cap) | 4: enemy strategies | Nothing |

The "New API" column is enforced: each level's `config.api` lists the game built-ins its robots have (roadmap item 7a), so 1-1 to 1-3 have `id pos move stop light status log plan`, `neighbors` joins at 1-4, `broadcast` at 1-5, `random` at 1-7 (Right of way, whose API notes warn about random back-off; Dibs keeps it) and `route` at 1-12 (Musical chairs; every later level keeps it, Act 2 included). (`stop`, `status` and `log` are there from 1-1: `stop` goes with `move`, and the other two are debugging aids.) Naming one a level lacks doesn't load: "`random()` isn't available yet: it arrives in 1-7 Right of way".

The `plan()` column is the difficulty knob from the brief: full assignment, then ordered slots, then partial data, then only the picture, then nothing.

CPU and memory stay at today's generous defaults (50,000 instructions per tick, 512 KB) for all of Act 1 and Act 2. CPU becomes a scored metric in 2-9, never a limit; memory becomes a limit in 3-6.

### 1.5 How the randomness steps are spread

- **Step 1 (one fixed test): 1-1, 1-2, 2-2.** New verbs are learned without tests getting in the way.
- **Step 2 (shuffled ids): 1-3, 1-4, 1-5.** Announced in 1-3's briefing ("the crew loads the pad however the drones come out of the van"). 1-4 extends it within the same idea: which pad cells are used also changes, still as explicit cell lists.
- **Step 3 (random positions in zones): 1-7, 1-8, 1-9, 1-12, 1-13.** Announced in 1-7 ("the wind decides where they are"). 1-8 keeps the scatter and gives each drone a berth of its own; 1-9 varies how many drones there are; 1-13 does both, in a heap no radio spans.
- **Step 4 (timing and failures): 1-10 (boot times), 1-11 (failures).** Split in two so each gets its own level. Announced as "they don't all wake up together" and "some of them won't finish the show".
- **Act 2 reuses the steps:** step 2 (shuffled ids) in 2-3 to 2-5 and 2-8, where the order mix also differs between tests; step 3 for the pallets in 2-1 and the starting charge in 2-7; step 4a for order arrival in 2-6, and 4b for breakdowns in 2-9.

Tests stay a fixed, named list at every step. "Random" always means "differs between named tests, and the designer picked the cases"; nothing is rolled at Submit.

---

## 2. Act 1: Light shows

Shared settings unless a level says otherwise: 4-way moves, 1-tick message latency, CPU 50,000 instructions per tick, memory 512 KB, broadcast limits at the engine defaults (16 keys, 256 bytes per value), hold 10 ticks. Scoring is the existing set: code size (tokens), ticks, drones, energy (cells moved plus lit drone-ticks).

Summary:

| # | Title | Lesson in one line | Diff. | Beginner | Experienced |
|---|---|---|---|---|---|
| 1-1 | First light | Read your pixel from the plan and fly to it. | 1 | 10 min | 2 min |
| 1-2 | Crossing paths | Take turns: a tick counter is a shared clock, and ids break ties. | 2 | 30 min | 8 min |
| 1-3 | Out of the van | You are where you stand, not what your id says. | 1 | 15 min | 3 min |
| 1-4 | Head count | `neighbors()`: count the drones to your left and you know your place. | 2 | 30 min | 8 min |
| 1-5 | Count off | `broadcast()`: when you can't see the whole line, pass the count along it. | 3 | 45 min | 12 min |
| 1-6 | On the beat | Frames on a shared clock: everyone starts together, so a padded timer keeps the swarm in step. | 2 | 20 min | 5 min |
| 1-7 | Right of way | Everyone runs the same code and sees the neighbours: agree who goes first (down before sideways), and no radio is needed. | 2 | 30 min | 8 min |
| 1-8 | Merge | One-way lanes make a neighbour's next cell predictable from where it is: give way to the lane where traffic merges, and no radio is needed. | 3 | 60 min | 20 min |
| 1-9 | Centre stage | Count in from both ends at once: the nearer end's count arrives first, so one small number per message is enough. | 4 | 90 min | 25 min |
| 1-10 | Wake-up call | Nobody moves on until everyone is ready, and "everyone" needs a protocol. | 4 | 90 min | 30 min |
| 1-11 | The show must go on | Notice who has gone quiet, and close the gap. | 4 | 90 min | 30 min |
| 1-12 | Musical chairs | Claim the nearest free pixel, tell `route()` to go round the filled ones, give way to lower ids. | 3 | 45 min | 15 min |
| 1-13 | Encore | Count the swarm by gossip until everyone knows the same facts; then everyone computes the same plan. | 5 | 2-3 h | 45 min |

---

### 1-1 First light (existing, keep)

- **Client:** Lumen & Daughters, event lighting.
- **Briefing (as shipped):** Lumen & Daughters have booked their first drone show with us: a sunrise chevron laid out over the harbour at dawn. Eight quadcopters, one pixel each. Our intern wrote the flight software. The drones fly out beautifully. They also stop in a neat line straight ahead of the launch pad, which is not where the client's pixels are. Please finish it before the client sees the rehearsal.
- **Lesson:** `step()` runs every tick on every drone; `plan()[id()]` is my pixel; `pos()` tells me where I am; `move()` gets me there.
- **Newly introduced:** `id`, `pos`, `move`, `light`, `plan`. Randomness step 1.

```
11 . . . . . . . . . . . . . . . .
10 . . . . . . . . . . . . . . . .
 9 . . . . . . . # # . . . . . . .
 8 . . . . . . # . . # . . . . . .
 7 . . . . . . . . . . . . . . . .
 6 . . . . # . . . . . . # . . . .
 5 . . . . . . . . . . . . . . . .
 4 . . # . . . . . . . . . . # . .
 3 . . . . . . . . . . . . . . . .
 2 . . . . . . . . . . . . . . . .
 1 . . . . . . . . . . . . . . . .
 0 . . . . 0 1 2 3 4 5 6 7 . . . .
   0 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5      16 x 12, # = pixel, digits = drone ids
```

- **Drones:** 8. **Plan:** `plan()[id()] = {x, y, r, g, b}`. **Goal:** the chevron, held 10 ticks. **Tests:** one.
- **Limits:** comm range 3 (unused).
- **Solutions:**
  - *Intended:* the starter plus an `else if` for x: forward to the row, then sideways.
  - *Naive failures:* the starter itself (a neat line, wrong picture); `move(0, 1)` with no stop condition flies off the far edge, which is the player's first crash report.
  - *Optimisation:* ticks are fixed at 9 plus the hold whatever the route (the far pixels are 9 cells away), so the ticks histogram is one bar. That is fine for a first level: it is where the player meets the histograms. Energy rewards lighting up only on arrival (about 60 moves plus 80 lit ticks). Code size rewards dropping the intern's comments-as-code.
- **Engine:** existing.
- **Change proposed:** none to the mechanics. Add a hint that names the crash if the player flies off the edge.
- **Difficulty 1.** Beginner 10 min, experienced 2 min.

---

### 1-2 Crossing paths (existing, revised)

- **Status (2026-12-15):** revised as below, with the designer's mascots in place of the lanterns: each drone carries a toy animal a child picked (drone 0 the duck, 1 the frog, 2 the cat, ...), each mascot has its own spot, and the tile shows it. Pixel *k* is assigned to drone *k*; picture, plan, pad and reference are unchanged. The decoy `reassign-by-pad-order` (the old loophole: non-crossing reassignment, solved in 17 ticks without turn-taking) now fails. Still marked draft.
- **Colourless (2026-12-16):** the heart's cells carry no colour (picture cells may omit `color`; such a cell counts when its drone is on it, whatever the LED shows), the plan rows are just x and y, and the starter no longer calls `light()`. The lesson is taking turns and using a free lane; colour was noise. 1-1 already teaches `light()`.
- **Client:** Lumen & Daughters.
- **Briefing draft:** The sunrise went down well. Lumen & Daughters now want a heart for a wedding, twelve drones over the marquee. Each drone carries a paper lantern painted by a guest, and the seating plan says exactly where each lantern hangs: lantern 0 at pixel 0, and so on. The ground crew loaded the pad from both ends at once. Last season a rival flew a file like this straight out and across. The groom still talks about it.
- **Lesson:** take turns. Every drone starts on the same tick, so a counter of your own is a clock everyone shares, and `id()` gives everyone a different turn.
- **Newly introduced:** collisions as the puzzle; a private tick counter. Still step 1.
- **The fix for the known issue:** today any drone may fill any pixel, so a player can pick a non-crossing assignment and never take turns. The lanterns make the assignment binding: the goal only counts pixel *k* when drone *k* is in it. This needs **NEW: assigned picture cells** (an optional `drone` id on a picture cell). The pad order, picture, plan and reference solution stay as they are. The hint "any drone may fill any pixel" is removed.
  - *Fallback without engine work:* keep free assignment and put a wall with a one-cell archway between the pad and the heart (obstacles exist today). Then every assignment has to queue through the arch. It teaches the same lesson but loses the "crossing" picture and needs the wall's position in the plan. Suggested default: the lanterns.

```
 9 . . . . . . . . . . . . . . . .
 8 . . . . . . . . . . . . . . . .
 7 . . . . . . . . . . . . . . . .
 6 . . . . . . 0 1 . 2 3 . . . . .
 5 . . . . . 4 . . 5 . . 6 . . . .
 4 . . . . . . 7 . . . 8 . . . . .
 3 . . . . . . . 9 . a . . . . . .
 2 . . . . . . . . b . . . . . . .
 1 . . . . . . . . . . . . . . . .
 0 . . 0 2 4 6 8 a b 9 7 5 3 1 . .
   0 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5      16 x 10; pad shows ids (a = 10, b = 11);
                                        the heart shows which drone owns each pixel
```

- **Drones:** 12. **Plan:** `plan()[id()]`, binding. **Goal:** the heart with every lantern in its own pixel, held 10 ticks. **Tests:** one.
- **Limits:** comm range 3 (unused).
- **Solutions:**
  - *Intended (the shipped reference):* drone *n* waits `n * GAP` ticks (ids count from 0, so drone 0 leaves at once), flies to a travel lane on row 1, slides to its column and flies forward. The file lists the farthest pixels first, so nobody is blocked by a finished drone. About 100 ticks with `GAP = 8`.
  - *Naive failure:* the starter (1-1's solution): fly out, then slide. Drones from the two ends meet in the middle of row 6 and the crash report names them.
  - *Second naive failure:* a gap of 1 or 2 with one shared lane. Left-loaded and right-loaded drones meet head-on in the lane.
  - *Optimisation (ticks):* even ids come from the left and odd ids from the right, so the two halves can run in parallel if they never share a lane. Only row 1 is free below the heart's tip, which is the squeeze: the second lane has to go round the outside. Shrinking the gap needs the realisation that following into a vacated cell is legal. Well under half the reference's time should be possible (a guess, not measured). *Code size:* the gap formula is short; the interesting trim is the lane logic. *Energy:* stay dark until parked.
- **Engine:** assigned picture cells (built; the level now uses them, with toy-animal mascots instead of lanterns in the briefing). Everything else exists.
- **Difficulty 2.** Beginner 30 min, experienced 8 min.

---

### 1-3 Out of the van (built)

- **Client:** Lumen & Daughters.
- **Briefing draft:** A corporate smile for a dental conference. Ten drones, one wide grin. New on this job, and on every job from now on: the crew loads the pad however the drones come out of the van. Your code now runs against several tests, and the pad order is different in each. Test 1 is in id order, to be kind. The others are not.
- **Lesson:** `id()` is a name, not a place. The pixel for the *k*-th pad cell belongs to whoever is standing there.
- **Newly introduced:** **randomness step 2** (shuffled id-to-cell order) and the test tabs. No new API.

```
 9 . . . . . . . . . . . . . . . .
 8 . . . . . . . . . . . . . . . .
 7 . # . . . . . . . . . . . . # .
 6 . . . . . . . . . . . . . . . .
 5 . . # . . . . . . . . . . # . .
 4 . . . . # . . . . . . # . . . .
 3 . . . . . . # # # # . . . . . .
 2 . . . . . . . . . . . . . . . .
 1 . . . . . . . . . . . . . . . .
 0 . . . d d d d d d d d d d . . .
   0 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5      16 x 10; pad is x = 3..12; one pixel per rank, left to right
```

- **Drones:** 10. **Plan:** `plan()[k]` is the pixel for pad cell *k*, counting from 0 at the left (pixels are in strictly increasing x). The pad's first column is given in the briefing and in the starter's comment. **Goal:** the smile, any drone in any pixel, held 10 ticks. **Tests:** four: in id order, two shuffles, reversed.
- **Limits:** comm range 3 (unused).
- **Solutions:**
  - *Intended:* `const x0 = pos().x; const me = plan()[x0 - 3];` at the top of the script, so it is read on the pad and kept; slide along the pad row to the pixel's column, then fly forward.
  - *Naive failure:* `plan()[id()]`. It passes Test 1 and crashes in Test 2, where the shuffled drones cross on the pad row. Passing one tab and failing the next is the lesson about tests.
  - *Why the intended route is safe:* drones keep their left-to-right order and the pixels have distinct columns, so two drones sliding on row 0 never want the same cell, and a drone leaves row 0 the moment it reaches its column. Flying forward first and sliding second, as in 1-1, also works on this picture. (Both routes checked by simulation; the `plan()[id()]` decoy crashed on every shuffle but 11 of 2,000, and on the reversed pad.)
  - *Optimisation:* ticks are bounded by the farthest drone (8 or 9). Code size is the contest: computing the index without storing it, since rank never changes during the slide.
- **Engine:** existing (per-test `spawn` cell lists).
- **Difficulty 1.** Beginner 15 min, experienced 3 min. A deliberate breather after 1-2.

---

### 1-4 Head count (built)

- **Client:** Harbourside Astronomical Society.
- **Briefing draft:** The Society would like the Plough over the harbour for their anniversary, including Alcor, "which most people miss". Eight stars, eight drones. The quay is wet, so the crew sets the drones down wherever there is a dry patch. The pad is fourteen cells wide and which eight cells are used changes from test to test. The radios are good: every drone can hear every other.
- **Lesson:** `neighbors()`. My place in line, counting from 0, is the number of drones to my left.
- **Newly introduced:** `neighbors()` and its `dx`. Step 2 continues: the tests now differ in which pad cells are occupied as well as in id order.

```
11 . . . . . . . . . . . . . . . .
10 . . . . . . . . . . . . . . . .
 9 . . . . . * . . . . . . . . . .
 8 . . . . * . . . . . . . . . . .
 7 . . * . . . * . . . . . . . . .
 6 . . . . . . . . * . . . . * . .
 5 . . . . . . . . . . . . . . . .
 4 . . . . . . . . . * . . . . . .
 3 . . . . . . . . . . . . * . . .
 2 . . . . . . . . . . . . . . . .
 1 . . . . . . . . . . . . . . . .
 0 . d d . . d d d . . d . d . d .
   0 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5      16 x 12; * = star; the pad cells shown are one test's
```

- **Drones:** 8. **Plan:** the eight stars, left to right, with brightness (Alcor is dim). **Goal:** the constellation, any drone any star, held 10 ticks. **Tests:** five pad layouts with shuffled ids: bunched left, bunched right, spread, two clumps, and one contiguous block (so 1-3's code passes exactly one tab).
- **Limits:** comm range 16, the whole field. The briefing says so, which sets up 1-5.
- **Solutions:**
  - *Intended:*
    ```js
    let rank = 0;
    for (const n of neighbors()) {
      if (n.dx < 0) rank += 1;
    }
    const me = plan()[rank]; // then: slide along the pad, then fly forward
    ```
  - *Naive failures:* 1-3's `plan()[x0 - 3]` either indexes a pixel that doesn't exist (a runtime error naming the line) or sends two drones' worth of gaps into the picture: a Plough with stars missing. `plan()[id()]` crosses on the pad row and crashes, as in 1-3.
  - *Feasibility:* rank assignment was checked by simulation over 3,000 random pad layouts with no collision, for both routes (slide then forward, and forward then slide) and with the rank either stored once or recomputed every tick (the left-to-right order never changes in flight). Worst case 13 ticks to form.
  - *Optimisation:* code size by recomputing rank every tick and keeping no state at all. Energy by lighting on arrival. Ticks are near their bound already; the level is about the idea.
- **Engine:** existing.
- **Difficulty 2.** Beginner 30 min, experienced 8 min.

---

### 1-5 Count off (built)

- **Client:** Tidewater Arts Festival.
- **Briefing draft:** Tidewater wants a wave rolling the length of the seafront: twelve drones in a long line. To pay for the extra four, procurement bought cheaper radios. They reach two cells. A drone at one end of the pad has never heard of the drone at the other. Somebody will have to pass the word along.
- **Lesson:** `broadcast()`. What I can't see, a neighbour can tell me. The leftmost drone says 0; everyone else says one more than the drone on their left.
- **Newly introduced:** `broadcast` and `neighbors()[i].data`; the first limit, **comm range** (2). One-tick latency is seen for the first time: the count ripples down the line one drone per tick, which is worth lighting up.

```
 9 . . . . . . . . . . . . . . . . . .
 8 . . . . . . . . . . . . . . . . . .
 7 . . . . ~ . . . . . . . . . . ~ . .
 6 . . ~ . . ~ . . . . . . . . ~ . ~ .
 5 . ~ . . . . . ~ . . . . . ~ . . . .
 4 . . . . . . . . . . . . . . . . . .
 3 . . . . . . . . ~ . . ~ . . . . . .
 2 . . . . . . . . . . ~ . . . . . . .
 1 . . . . . . . . . . . . . . . . . .
 0 . d d . d d d . d d d . d d . d d .
   0 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5 6 7  18 x 10; ~ = wave pixel; pad gaps are never wider than one cell
```

- **Drones:** 12. **Plan:** the twelve pixels, left to right. **Goal:** the wave, any drone any pixel, held 10 ticks. **Tests:** five pad layouts (gaps of at most one cell, so the line stays connected at range 2) with shuffled ids.
- **Limits:** comm range 2. Broadcast at defaults.
- **Solutions:**
  - *Intended:*
    ```js
    let t = 0;
    let rank = null;
    function step() {
      t += 1;
      if (rank === null) {
        let left = null; // the nearest drone on my left
        for (const o of neighbors()) {
          if (o.dx < 0 && (left === null || o.dx > left.dx)) left = o;
        }
        if (left === null) rank = 0;
        else if ("n" in left.data) rank = left.data.n + 1;
      }
      if (rank !== null) broadcast("n", rank);
      if (t <= plan().length) return; // let the count reach the far end
      // then as in 1-4: slide to plan()[rank].x, fly forward, light up
    }
    ```
    Number *k* is learnt on tick *k* + 1, so by tick 12 everyone knows and all leave together. Leaving together is what keeps the slide safe.
  - *Naive failure 1:* 1-4's code. With range 2 nobody counts more than two drones on their left, so ranks come out 0, 1, 2, 2, 2 and so on, and a crowd converges on `plan()[2]`. A crash, and the inspector shows nine drones that all believe they are number 2.
  - *Naive failure 2:* "take any left neighbour's number and add one". With range 2 a drone often hears the drone two places left before the one next to it, and ends up one short. Two drones share a number. The fix (use the *nearest*) is the level's small second insight.
  - *Naive failure 3:* leave as soon as you know your number. The drone slides into a neighbour that is still waiting for its own number: a "blocked" crash.
  - *Optimisation (ticks):* count from both ends at once. The rightmost drone knows it is number 11 because the plan has twelve pixels, so the ripple meets in the middle and the wait halves. Range 2 also lets a contiguous stretch pass the count two cells per tick. *Code size:* one counter, one loop. *Energy:* dark until parked.
- **Engine:** existing (`comm.range = 2` is the engine's minimum).
- **Difficulty 3.** Beginner 45 min, experienced 12 min.

---

### 1-6 On the beat (built, an early clock level)

- **Status (2026-12-16):** built and kept as an easy frames level right after Count off (`on_the_beat.json`). Every drone starts on the same tick, and a frame only has to be held for *at least* 10 ticks, so a padded shared clock is the intended solution: the starter declares `let t = 0;` and says what it is for, the first nudge states the clock approach, the last gives nearly the code and names the optimisation (give each frame its real flight time plus the hold instead of 20 ticks). The goal text says the finale just stays. The reference is the clock (53 ticks). The synchronisation lesson moved to 1-10 Wake-up call, which reuses its frame format and its old streak reference.

---

### Dibs split (2026-12-18)

The designer found that the old 1-7 Dibs (eight drones land anywhere on the pier, reference: two-phase reservation) was beaten by a short radio-free convention, "down has right of way": fly down your column; on row 1, sidestep east only into a cell nobody is directly above. It passed all six tests, shorter and faster than the reservation. On that map every drone wants the same thing (down, else east), so a neighbour's next move can be read from where it is, and a fixed priority is enough. The reservation only becomes necessary when a neighbour's intent can't be read from its position. So the level became two:

- **1-7 Right of way** is the old map, tests and curfew, unchanged, with the convention as the lesson and the reference. The old reservation still passes there, more slowly.
- **1-8 Dibs** keeps the name and the lesson "reserve before you move": each drone now has its own berth, so the drone above a cell may be coming down into it or flying on along its lane, and only the radio can say which.
- **Saved progress:** levels are keyed by id. Right of way takes the new id `right-of-way` and the new Dibs keeps `dibs`, so links and the decoy folder name stay meaningful. What a player saved under `dibs` before the split was written for the old map, which is now Right of way, so a one-time migration (`migrateSavedLevels` in `src/levels/progress.ts`, run at start-up) moves the solved flag, best scores, code, breakpoints and revealed nudges from `dibs` to `right-of-way`. Their old code (the reservation) passes there; the new Dibs starts fresh, with no "solved" tick for a level they haven't played and no revealed nudges spoiling it.
- `random()` still arrives at 1-7: Right of way is where random back-off is a natural wrong try, and its API notes keep "Two drones can toss the same coin". Dibs has it too (API lists only grow).
- Every later Act 1 level moved up one: Centre stage 1-9, Wake-up call 1-10, The show must go on 1-11, Encore 1-12.
- **Update (2026-12-19): 1-8 Dibs became 1-8 Merge.** The designer solved the new Dibs without the radio too, with one-way lanes and "give way at the merge", and Fable's review (2026-12-19) agreed: on an open grid, a positional convention beats cell reservation whenever a neighbour's intent can be computed from its position, its id and the shared plan, and here it always can (the lanes are one-way, and `plan()` lists every berth). A simulation showed claiming did no better than the radio-free "yield if a visible drone is closer". So 1-8's lesson is now lanes and merging, and the claiming ("dibs") lesson moves to 2-6 The board, where an order's taker really can't be read from anyone's position. A 1-9 Dibs with interchangeable berths was considered and rejected for the same reason: whoever is nearest a free berth can be seen, so "the nearest visible drone takes it" needs no claim. See 1-8 Merge below.

---

### 1-7 Right of way (built)

- **Status (2026-12-18): built** as `src/levels/act1/right_of_way.json` (`order: 7`), from the old Dibs: same map, the same six scatters (seeds 4, 174, 111, 12, 332, 296 with the same labels), curfew 60, hold 5, comm range 3. Starter, reference and six decoys. Still marked draft.
- **Client:** Office of the Harbour Master.
- **Briefing (as built):** There is no show tonight. There was one this afternoon, then there was wind, and now eight of our drones are hovering over the west end of the harbour, wherever the gust left them. The Harbour Master wants them down on the pier by curfew. Every drone needs a cell of its own: two on one cell is a crash. / From this job on, starting positions are not ours to choose: each test scatters the drones differently. The pier is the near edge, row 0, sixteen cells for eight drones. Curfew is tick 60.
- **Lesson:** a rule of the road. When everyone runs the same code and you can see your neighbours, agree a fixed priority (down before sideways) so nobody's move is a surprise; no radio needed.
- **Newly introduced:** **randomness step 3** (random positions inside a zone, always comm-connected); the time limit as a real constraint; `random()` (in the API notes, because some players try random back-off).

```
 9 . . . . . . . . . . . . . . . .
 8 . . . . . d . . . . . . . . . .
 7 . . . . . . d . . . . . . . . .
 6 . . . . . d . d . . . . . . . .
 5 . . . . . . . . . . . . . . . .
 4 . . d . . . d . . . . . . . . .
 3 . . . d . . . d . . . . . . . .
 2 . . . . . . . . . . . . . . . .
 1 . . . . . . . . . . . . . . . .
 0 _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _
   0 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5      16 x 10; _ = pier (row 0); drones start anywhere in x 0..7, y 2..8
```

- **Drones:** 8. **Plan:** `{width: 16, height: 10}` only. **Goal:** every drone on row 0 (`inZone`), held 5 ticks, within **60 ticks** (the curfew). **Tests:** six named scatters from `random_in_zone` (x 0..7, y 2..8, `connected`, comm range 3), one seed each: 4 "scattered", 174 "two stacks", 111 "a tall stack", 12 "against the west wall", 332 "two towers", 296 "down the middle". Every one has a column with two or more drones.
- **The geometry that keeps it fair:** a drone flies back along its column. If its pier cell is taken it sidesteps east along row 1 until it finds a free one. The scatter zone is the west half and the pier is sixteen cells for eight drones, so going east always works, nobody ever needs to go west, and no two drones ever meet head-on. The only cell two drones can want at once is a row 1 cell: from above and from the left.
- **Solutions (measured in the real engine):**
  - *Intended (the reference, no radio):*
    ```js
    function step() {
      const { x, y } = pos();
      if (y === 0) return; // landed on the pier
      const nbs = neighbors();
      const taken = (cx, cy) => nbs.some((n) => x + n.dx === cx && y + n.dy === cy);
      if (!taken(x, y - 1)) {
        move(0, -1); // straight down
      } else if (y === 1 && !taken(x + 1, y) && !taken(x + 1, y + 1)) {
        move(1, 0); // sidestep east: nobody above that cell, so nobody is coming down into it
      }
    }
    ```
    Goal at ticks 16, 20, 23, 21, 20, 21 (scores 120 tokens, 23 ticks, energy 61): at least 60% of the curfew to spare. Over seeds 1-400 it never failed; worst 23 ticks.
  - *Alternative (passes, slower and longer):* the old Dibs reference, a two-phase reservation on a shared clock (odd ticks: claim the cell you want and broadcast it; even ticks: move unless a lower id claimed it): goal at ticks 28, 36, 42, 38, 36, 38 (224 tokens, 42 ticks). It is not a decoy: a content test keeps it passing, and it is the next level's lesson.
  - *Naive failure 1* (the starter, decoy `crash-down-or-sidestep`: down if free, else east along row 1, with no priority) crashes on Tests 1, 3, 4 and 6, at ticks 4-7 (27% of seeds 1-400).
  - *Naive failure 2* (turns by id, as in 1-2): `GAP = 16` is safe and lands everyone at ticks 119-131, but on most scatters `GAP = 5` or `6` would land everyone safely under the curfew, so the tests are picked so that every gap fails: gaps 1-3 crash on Test 1 or 3, gaps 4-8 crash on Test 2 ("two stacks"), gaps 2-7 also crash on Test 5, and from 7 up the curfew is missed. A content test runs gaps 1-16; the decoys are `turns-by-id` (`GAP = 16`, time limit) and `crash-turns-short-gap` (`GAP = 6`, crashes on Tests 2 and 5).
  - *More decoys:* `crash-random-backoff` (a coin toss each tick: crashes on Tests 1, 3 and 6, since two drones can both win the toss); `straight-down` (no sidestep: stuck on row 1); `everyone-yields` (claims with no tie-break: nobody lands on four tests). Claiming and moving on the same tick moved to Dibs, where claims are the subject.
- **Starter and nudges (spoonfed, rule 9):** the starter is naive failure 1 with a five-line header: what it does, how it fails (a row 1 cell taken from above and from the left), and the fix ("down goes first: only sidestep into a cell nobody is directly above"), with a TODO on the sidestep line. No story in the starter. Nudges: the approach starting from the starter's own rule, naming the conflict, then the fix (and why turns are too slow); the check `taken(x + 1, y + 1)` in words; the finished sidestep line. A content test pastes the last nudge's line over the starter's and passes.
- **Pier:** the goal is `inZone` on row 0. The 3D view draws a one-row `inZone` goal as the pad (`padFor` in `src/ui/scene3d/timeline.ts`) when the drones start scattered; the 2D view draws no pads, for any level.
- **Optimisation:** ticks are near their bound (the swarm lands as fast as the columns drain). Code size: the reference is about as short as it gets. Energy: identical moves for every safe rule.
- **Engine:** existing.
- **Difficulty 2.** Beginner 30 min, experienced 8 min.

---

### 1-8 Merge (built)

- **Status (2026-12-18): built** as Dibs (a radio reservation); **reworked 2026-12-19** into Merge, keeping the id `dibs` (saved progress), the map, berths, tests, curfew, goal and API list (`broadcast` stays available; it just isn't needed). Changed: the title, the Brief, the starter header and its TODO, the nudges and hints, the reference and the decoys. Still marked draft.
- **Why:** see "Dibs split", update of 2026-12-19. In short: the lanes are one-way, so a neighbour's next cell can be read from where it is, and a positional convention beats a reservation.
- **Client:** Office of the Harbour Master.
- **Briefing (as built):** The Harbour Master was glad to have the drones back before curfew. She was less glad about where they ended up: wherever there was room. Tonight each drone has its own berth on the pier, marked with its mascot, and the berth list is in the plan: plan()[id()] is yours. The wind has scattered them over the west end of the harbour again, differently in every test. / The harbour has two flight lanes along the pier, and they are one-way: row 1 for drones heading east, row 2 for drones heading west. Each drone comes down its column into its lane, flies along it and drops onto its berth. Where a drone comes down into a lane, it joins whatever is already flying along it. Curfew is tick 60.
- **Lesson:** lanes and merging. With one-way lanes, a cell can be entered only from above or from the cell before it in the lane, so you can tell from where a neighbour is whether it may take your cell next. Give the lane priority: a drone coming down into a lane waits while a drone is on the cell before its own. This is Right of way's rule with the priority flipped (there, down went first), and the reason it flips: a drone above a row 1 cell is often only flying along row 2.
- **Newly introduced:** private targets (`plan()[id()]`, a berth per drone, `planIndex: "id"`), on top of Right of way's scatter; one-way lanes. No new API or limit.

```
 9 . . . . . . . . . . . . . . . .
 8 . . . 6 1 4 . . . . . . . . . .
 7 . . . . . 0 . . . . . . . . . .
 6 . . . . . . . . . . . . . . . .
 5 3 . . . . . . . . . . . . . . .
 4 . . . . 2 . . . . . . . . . . .
 3 . . . . . . . . . . . . . . . .
 2 . . . . . 7 5 . . . . . . . . .    row 2: the westbound lane
 1 . . . . . . . . . . . . . . . .    row 1: the eastbound lane
 0 2 0 7 5 _ _ 3 _ 1 4 6 _ _ _ _ _
   0 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5      16 x 10; Test 1. Digits above row 0: drones by id;
                                        on row 0: whose berth it is; _ = free pier
```

- **Drones:** 8, scattered as in Right of way (x 0..7, y 2..8, connected, comm range 3). **Plan:** `plan()[id()]` is the drone's berth `{x, y: 0}`; eight distinct cells of the sixteen on the pier, different in every test. **Goal:** a `picture` of the eight berths, each cell assigned to its drone (`drone: i`, so the tile shows its mascot), held 5 ticks, within **60 ticks**. **Tests:** six, each with its own seed, `plan` and `goal`: 147 "scattered", 247 "far down the pier", 163 "both ends of the pier", 209 "a crowd at the west end", 150 "high over the water", 155 "two columns apart". In every test some drones go west and some east. The berths were drawn from the test's seed (a partial shuffle of x 0..15) and written into the level file.
- **The geometry that keeps it fair (no head-on, no deadlock):** a fixed route, given in the starter as `next(x, y)`: down my column to my lane (row 1 if my berth is east of me, row 2 if west), along the lane to my berth's column, then down. Lanes are one-way, so no two drones meet head-on. Every cell has at most two ways in: from above, and, in rows 1 and 2, from the cell before it in the lane. With the lane first, each cell has one drone that may enter it on any tick, the lanes never wait for anyone above them, and every lane ends in drones dropping into their own berths, so nothing jams.
- **Solutions (measured):**
  - *Intended (the reference, no radio):* take `next(x, y)` if it is free, except that coming down into row 1 a drone waits while `taken(c.x - 1, 1)`, and coming down into row 2 while `taken(c.x + 1, 2)`. Goal at ticks 24, 22, 20, 20, 22, 23 (scores 251 tokens, 24 ticks, energy 94): less than half the curfew.
  - *Naive failure 1, the starter and decoy `crash-no-give-way` (lanes, no give-way):* crashes on every test at ticks 2-8. On Test 1, at tick 3, drones 2 and 5 both move into (4, 2): one flying west along row 2, one coming down into it.
  - *Naive failure 2, decoy `crash-give-way-looking-west`:* gives way at the merge but looks west in both lanes, as if both ran east. Row 2's traffic comes from the east, so it crashes on Tests 1, 3, 4 and 5 (Test 1: drones 0 and 6 in (3, 2) at tick 7). Giving way in row 1 only fails the same way; in row 2 only, it crashes in row 1. A hint-stage test checks the second nudge's warning.
  - *Naive failure 3 (the previous level's solution), decoys `crash-right-of-way` and `right-of-way-in-lanes`:* Right of way's reference walking to its own berth on row 1 crashes on every test (east- and westbound drones meet). The same "down goes first" rule on the lane route is safe but jams: a drone in row 1 waits for anyone above the next cell, including westbound drones only passing along row 2; time limit on five of six tests.
  - *Naive failure 4, priority by id instead of by lane:* `yield-to-lower-neighbour`, `yield-to-lower-neighbour-diagonal` and `yield-to-lower-within-two` (wait while a lower id is near the cell) are safe but lock up, also with no curfew: a lower id waits for a cell held by a higher id, which waits because the lower id is next to its cell.
  - *Naive failure 5:* turns by id. `turns-by-id` (`GAP = 30`) misses the curfew on every test; gaps 1-30 all fail (a content test); `crash-turns-short-gap` (`GAP = 6`) crashes. `crash-random-backoff` crashes too.
  - *The radio done wrong (kept from Dibs):* `crash-claim-and-go` (claims and moves on the same tick; the claim arrives a tick late) crashes; `everyone-yields` (claims with no tie-break) lands nobody.
  - *Accepted alternatives (a content test records them, "accepted alternatives"):* the old Dibs reference, a two-phase reservation on a shared clock (odd ticks claim `next(x, y)` and broadcast it, even ticks move unless a lower id claimed it): goal at ticks 46, 42, 38, 36, 40, 42, about twice as slow, since it pays two ticks a move. The cautious merge (wait while anyone is on either side of the cell below): 28, 22, 25, 25, 24, 23. Prediction from the plan (look up `plan()[n.id]`, run the neighbour's route and give way to a lower id that wants my cell): 25, 23, 21, 20, 22, 23, the ticks optimisation.
- **Starter (spoonfed):** the berth lookup (`const me = plan()[id()]`), the route helper `next(x, y)` with the lanes explained, `taken()`, and "move if free" with a TODO line before the move. A six-line header: what fails when you run it (in Test 1 a drone flying along row 2 and one coming down into it take the same cell), the approach (the lanes are one-way, so traffic already in a lane goes first; a drone coming down into a lane waits while a drone is on the cell before its own) and the TODO. The story stays in the Brief, the detail in the nudges. Nudges: the approach in words (how the starter fails, why the lane's traffic is predictable, give way); the two checks with their expressions, and the warning about looking the wrong way; the line itself. A content test pastes the last nudge over the TODO and passes.
- **Hints:** the berth (`plan()[id()]`, the mascot on the tile, someone else's berth doesn't count); the route (only down, east on row 1, west on row 2, no head-on, no need to change it); `neighbors()`; two ways into every cell, so a fixed priority is safe; why the lane and not the drone above (Right of way's rule jams here); the following rule.
- **Pier:** the goal is a picture, so `padFor` also draws a pier for a scattered start whose picture goal lies on one row: the whole row, less the berths, which are goal tiles with the drones' mascots (`showAnimals`).
- **Optimisation:** *Ticks:* prediction from the plan (about 2 ticks better). *Code size:* the reference is close to the short answer. *Energy:* the route is fixed, so energy only changes with a shorter route of your own.
- **Engine:** existing (per-test `plan` and `goal`, assigned picture cells, `planIndex`).
- **Difficulty 3.** Beginner 60 min, experienced 20 min.

---

### 1-9 Centre stage (built)

- **Update (2026-12-19): the nearer end's count, not packing.** The designer judged packing two numbers into one broadcast "too C-ish": an encoding chore, not swarm behaviour. Solving the level from the brief and starter alone, without hints, the designer found a better idea: a drone only needs its place counted from the *nearer* end. Both ends start counting on tick 1 and each count moves one drone per tick, so the count from the nearer end always reaches a drone first (in the middle of an odd line both arrive together, with the same number): take the first rank you hear from either side, plus one. One small number, no packing. The radio limit (1 key, 3 bytes) stays, because it is what makes "send only what matters" necessary. Packing still fits the radio and passes, as an accepted alternative (content test), so nobody "fixes" the level against it. What changed, all measured in the real engine:
  - *Lesson:* the count from the nearer end arrives first; send only what your neighbours need (your rank, once you know it).
  - *Brief:* story only. "One number. Not two" and the key/byte detail are gone (the technical line still states the limit); the radios "carry one small number per tick, a whole number up to 999, and reach two cells".
  - *Starter (header 5 lines):* one `rank`, counted from the left end only, with a TODO for the drone just to the right. It fails as the header says: the count runs on past the middle, so the line flies out as a ramp; with eight drones or more the 8th from the left gets rank 7 at tick 8 and its code fails ("index 7 is past the end of `PALETTE` (length 7)"), which ends the run (Tests 1, 3, 4, 5); Test 2's seven drones make a ramp and run out of time (4/7 pixels right).
  - *Nudges:* 1. the approach (one number, the rank from the nearer end; an end has nobody beside it on one side; take the first rank you hear from either side, plus one); 2. why the first to arrive is the nearer end's, keep it once you have it, and the radio as a reason to send only what matters (`null` is 4 bytes and refused); 3. nearly the code, pasted into the starter it solves the level (hint-stage test). No nudge or hint mentions packing (tested). The hints add that a count moves one drone per tick and that `null` is refused.
  - *Reference:* the designer's solution, tidied (`n.data.rank ?? null`, the drones just to the left and right, no broadcast until the rank is known, broadcast on the tick it is learnt). Ticks 18, 16, 20, 22 and 16 (scores 183 tokens, 22 ticks, 13 drones, 299 energy): at least 63% of the 60-tick limit to spare (the test asks 25%). A drone leaves as soon as it has its rank and the drone beside it on the inner side gets its rank a tick later, so neighbours stay within a cell front to back: always in range.
  - *Accepted alternatives (content tests):* the designer's code as first written, with the null fix (ticks 18, 16, 20, 22, 16); the old packed reference, `(l + 1) * 16 + (r + 1)` (19, 17, 22, 23, 18); `l` and `r` on alternate ticks (35 ticks); packed and hearing the drone two cells away (20 ticks).
  - *Decoys now:* `crash-two-keys` and `crash-pair-in-one-key` (both counts, as two keys or an array: refused, as before); `crash-broadcast-null` (new, the designer's own trap: saying the rank before it is known; "`rank` is null, 4 bytes as JSON", every test at tick 1); `left-count-only` (new: finds both ends but counts from the left only; crash at tick 8 in Tests 1, 3, 4, time limit in Tests 2 and 5); `wait-for-both-sides` (replaces `pack-only-when-both-known`, whose point was packing: waits for a rank from both sides to take the smaller, so the drones next to the ends wait on each other and only the two ends leave; time limit on every test); `any-left-neighbour` (rewritten for ranks: any drone on that side, so the one two cells away answers first; time limit on every test); `left-count-assumes-nine` and `crash-count-off-code` unchanged.
  - The rest of this section is the history up to 2026-12-19: the packing version as first built, then the sketch.
- **Status (2026-12-16): built** as `src/levels/act1/centre_stage.json`, the 9th Act 1 level in the final numbering (`order: 9`, shown as 1-9, after Dibs; it was 1-8 until the Dibs split), with starter, reference and six decoys. Still marked draft. Engine: per-test overrides (roadmap item 4) and the broadcast limits as comm options (`maxKeys: 1`, `maxValueBytes: 3`). What changed against the sketch below, all measured in the real engine:
  - *Tests:* five, as planned: 9, 7, 12, 13 and 8 drones, each contiguous on the pad, centred on x 7 to 7.5 (13 drones: x 1..13), ids shuffled. Each test carries its own `droneCount`, `spawn` and `goal`; the plan (a 7-colour palette: pine, spruce, meadow, scree, granite, the snow line, snow) is the same in all of them. Only the 12- and 13-drone mountains reach the snow, which the briefing turns into a joke ("Snow is extra: a small van gets a small mountain").
  - *Time limit:* 60 (the sketch gave none). The reference finishes at ticks 19, 17, 22, 23 and 18 (scores 228 tokens, 23 ticks, 13 drones, 179 energy), so at least 60% to spare. The other ways the last nudge names pass too: odd/even ticks for `l` and `r` at 35 ticks, and hearing the drone two cells away at 20.
  - *No latching needed:* the sketch says the values must be latched because a drone could lose sight of a neighbour that has flown ahead. Measured, it can't: drone *k* from the left learns `l` on tick *k* + 1 and `r` on tick *N* - *k*, so neighbours set off one tick apart and are never more than one cell apart front to back, always inside range 2. A version that recomputes the ends every tick passed every test, so the reference recomputes (no `first` flag) and no hint claims otherwise.
  - *Starter:* the left half only, with the approach in the comments (count off from both ends, then pack both into `(l + 1) * 16 + (r + 1)`, 0 for "not known yet"). It counts off from the left and then waits for an `r` that never comes: nothing moves, time limit on every test. Adding `r` under its own key, the obvious next step, ends the run with the new error naming the limit. Three nudges: the whole approach, the packing and unpacking code, nearly the code plus the two optimisations.
  - *Decoys:* `crash-two-keys` (naive failure 1: "too many broadcast keys this tick: this level's radios carry 1 key per tick, and `l` was already sent, so `r` can't go too", every test, ticks 4-7); `crash-pair-in-one-key` (`[l, r]`: "broadcast value too large: `lr` is [null,null], 11 bytes as JSON, but this level's radios carry at most 3 bytes per value: a whole number up to 999, or down to -99", every test at tick 1); `left-count-assumes-nine` (naive failure 2: passes Test 1 only, a lopsided mountain elsewhere); `any-left-neighbour` (any drone on that side, not the one beside it: at range 2 the drone two cells away answers first, wrong heights, time limit on every test); `pack-only-when-both-known` (no "not known yet" value, so nobody ever speaks: time limit on every test); `crash-count-off-code` (Count off's reference: this plan has no pixels, so `plan().length` is missing, every test at tick 1).
  - *Wording:* the mountain is a picture laid flat on the field, its peak pointing away from the pad; drones fly *forward* from the pad (never "climb" or "height", per the horizontal-plane rule), and the place from the nearer end sets the distance and the colour.
  - *UI:* the Brief's technical line reads "7 to 13 drones (it varies by test), comm range 2, radios carry 1 broadcast key per tick of at most 3 bytes each, time limit 60 ticks, ...". The live view's pad, ghost and Plan tab follow the shown test.
- **Client:** Summit Outfitters, outdoor clothing.
- **Briefing draft:** Summit's logo is a mountain, and they want it over the car park at their store opening: one peak, dead centre, lit from snow at the top to pine at the foot. Their budget covers "between seven and thirteen drones, depending on the van". It also covers radios that carry one small number per tick. One number. Not two.
- **Lesson (as sketched, superseded 2026-12-19):** a message budget. Each drone needs two facts (how far it is from the left end and from the right end) and may send one small number. Pack both into it, or send them on alternate ticks. **Now:** a drone needs only one fact, its place from the nearer end, and that count arrives first; send only what matters.
- **Newly introduced:** the second limit, **broadcast size** (one key per tick, value at most 3 bytes: an integer up to 999). Step 3 continues: the **number of drones** differs between tests, so the middle can't be hard-coded.

```
 9 . . . . . . . . . . . . . . . .
 8 . . . . . . . . . . . . . . . .
 7 . . . . . . . . . . . . . . . .
 6 . . . . . . . . . . . . . . . .
 5 . . . . . . . 5 . . . . . . . .
 4 . . . . . . 4 . 4 . . . . . . .
 3 . . . . . 3 . . . 3 . . . . . .
 2 . . . . 2 . . . . . 2 . . . . .
 1 . . . 1 . . . . . . . 1 . . . .
 0 . . . d d d d d d d d d . . . .
   0 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5      16 x 10; the 9-drone test. A digit is the drone's height,
                                        one more than its palette index min(place from left, place from right),
                                        places counting from 0
```

- **Drones:** 7 to 13, contiguous on the pad. **Plan:** `plan().palette[h]`, the colour for height *h* + 1; no pixels, no count. **Goal:** the mountain for that test's drone count, held 10 ticks (an even count gives a twin peak). **Tests:** five: 9, 7, 12, 13 and 8 drones, shuffled ids.
- **Limits:** comm range 2; broadcast 1 key, 3 bytes.
- **Solutions:**
  - *Intended (as sketched; since 2026-12-19 an accepted alternative, see the update above):* each drone learns `l` (its place from the left, counting from 0, as in 1-5) and `r` (the same from the right), broadcasts `(l + 1) * 16 + (r + 1)` with 0 for "not known yet", and once it has both flies forward `min(l, r) + 1` cells and shows `palette[min(l, r)]`. Each drone only ever moves forward in its own column, so there is nothing to collide with.
    ```js
    let first = true;
    let l = null; // my place from the left end, counting from 0
    let r = null; // and from the right end
    function step() {
      const { x, y } = pos();
      let seenL = false;
      let seenR = false;
      for (const n of neighbors()) {
        const v = n.data.v ?? 0; // (l + 1) * 16 + (r + 1); 0: not known yet
        if (n.dx === -1) { seenL = true; if (v >= 16 && l === null) l = Math.floor(v / 16); }
        if (n.dx === 1) { seenR = true; if (v % 16 > 0 && r === null) r = v % 16; }
      }
      if (first) { // ends are decided on the pad, once
        if (!seenL) l = 0;
        if (!seenR) r = 0;
        first = false;
      }
      broadcast("v", (l === null ? 0 : (l + 1) * 16) + (r === null ? 0 : r + 1));
      if (l !== null && r !== null) {
        const h = Math.min(l, r);
        const c = plan().palette[h];
        if (y <= h) move(0, 1); else light(c.r, c.g, c.b);
      }
    }
    ```
    The values must be latched (set only while still `null`): once neighbours climb they drift out of range, and a drone that re-derived "nobody on my left" in mid-air would decide it was the end of the line. A drone always hears a neighbour's value the tick after that neighbour learns it, before the neighbour can be more than one cell away.
  - *Naive failure 1:* `broadcast("l", l)` and `broadcast("r", r)`: the second key is refused ("too many broadcast keys this tick"), a runtime error with a clear message. Likewise `broadcast("v", [l, r])`: too many bytes.
  - *Naive failure 2:* count from the left only and assume the total. It passes the test whose count was assumed and builds a lopsided mountain in the others.
  - *Optimisation (ticks):* the facts have to cross the whole line, so ticks are about N plus the climb; using the drone two cells away halves the crossing. *Code size:* one helper used for both directions; or alternate `l` and `r` by tick parity instead of packing (fewer tokens, twice the ticks). A nice tension between two histograms. *Energy:* all moves are forced; light late.
- **Engine:** broadcast limits exist (`maxKeys`, `maxValueBytes`). **NEW: per-test overrides** of `droneCount` and `goal` (today a test can only replace `spawn` and `seed`).
- **Difficulty 4.** Beginner 90 min, experienced 25 min.

---

### 1-10 Wake-up call (built)

- **Client:** Tidewater Arts Festival.
- **Briefing (as built):** The Tidewater Arts Festival liked the beat, and they want us back for the last morning of the festival: a sunrise over the bay. Dawn on the horizon, the sun coming up, then full morning, each held for a beat before the next. As on every job now, the pad order changes between tests. / This time the drones spent the night in a damp van, and they don't all wake up together. Some boot at once, some take a while, and in one test a drone sits on the pad for 90 ticks before it boots. A drone that hasn't booted yet sits dark on the pad: its neighbours can see it, but it says nothing. Each drone's tick count starts when it boots, so counting ticks no longer keeps the swarm together. The festival's licence ends at tick 240.
- **Lesson:** agreement. Nobody moves on until *everyone* is ready, and since no drone can see everyone, "everyone is ready" has to be built from local facts and carried across the swarm. On the beat's clock is exactly the code that fails here.
- **Newly introduced:** **randomness step 4a** (boot times differ per drone and per test).

```
 9 . . . . . . . . . . . . . .       dawn: a horizon line on row 2 (shown);
 8 . . . . . . . . . . . . . .       sunrise: the middle six rise into an arc (rows 4-6);
 7 . . . . . . . . . . . . . .       morning: the sun higher (rows 6-8), the ends turn sky blue on row 3
 6 . . . . . . . . . . . . . .
 5 . . . . . . . . . . . . . .
 4 . . . . . . . . . . . . . .
 3 . . . . . . . . . . . . . .
 2 . . # # # # # # # # # # . .
 1 . . . . . . . . . . . . . .
 0 . . d d d d d d d d d d . .
   0 1 2 3 4 5 6 7 8 9 0 1 2 3      14 x 10; every frame has one slot per pad column
```

- **Drones:** 10. **Plan:** `plan().frames[k]`, the slots of frame *k* by pad column, and `plan().hold`. **Goal:** three keyframes in order, each held 10 ticks; each is a checkpoint; after the last the drones stay. **Tests:** five, all with shuffled pads: everyone boots together; boots ripple left to right three ticks apart (last at tick 28); random boots within 20 ticks; the left half 40 ticks late; one drone (pad column 8) 90 ticks late.
- **Why frame 1 is low:** a drone still asleep on the pad must be within radio range (3) of its neighbours' first-frame slots, or nobody would notice it. Row 2 keeps it two cells away.
- **Limits:** comm range 3; time limit 240.
- **Solutions (measured 2026-12-16):**
  - *Intended (the reference: On the beat's old streak solution, code unchanged):* each drone keeps a streak, the number of ticks it has been in place, capped at one more than the lowest streak any neighbour reports; a neighbour on an earlier frame or with no data (still booting) counts as zero, one on a later frame as done. A streak of *k* means everyone within *k* hops has been in place for a while. When the streak reaches hold + drone count + 2 (22), the drone advances. Goal at ticks 62, 89, 82, 102 and 152 in Tests 1 to 5: 37% to spare in the worst test.
  - *Naive failure 1 (decoy `clock-from-on-the-beat`):* On the beat's reference, 20 ticks per frame. Passes Test 1 (tick 53) and never completes the first frame in any other test: the early drones leave dawn before the late ones arrive.
  - *Naive failure 2 (decoy `timer-padded-for-late-boot`):* a timer long enough to cover the 90-tick boot (105 ticks per frame). It would work, but finishes at tick 313 in Test 5 (and 249 even in Test 2); within the licence it reaches 2 of 3 frames. Any pure timer needs roughly 2 x (90 + flight + hold) + 100, about 300, for Test 5.
  - *Naive failure 3 (decoy `advance-when-neighbours-ready`):* "move on once every neighbour I can see has been in place for the hold". Passes Test 1 (tick 40); in every staggered test the end far from a sleeping drone moves on without it and the first frame is never held.
  - *Optimisation (ticks):* the reference waits a conservative 22 after readiness. Tighter: carry an explicit "ready since tick..." wavefront and leave at the first provably safe tick, which needs a synchronised clock (take the maximum of your neighbours' clocks: clock sync as its own small discovery). *Code size:* the streak rule is compact (reference 296 tokens). *Energy:* stay dark while waiting as well as while travelling (the reference stays lit: 1430).
- **Starter:** the frame lookup and the fly-to-slot code, with TODOs for the protocol; comments state the goal (move on only when the whole swarm has held the frame) without the mechanism. The nudges lead to the streak: in words, then the broadcast and cap rules, then nearly the code.
- **The streak's blind spot (designer, 2026-12-21):** the streak only counts drones in radio range. A sleeper that no awake drone can hear is not a 0, it is simply absent, and the swarm moves on without it. This level stays fair because frame 1 is low (above); a frame high above the pad would break every streak solution. The answer is a roster: see the candidate "Roll call" after 2-6.
- **Engine:** staggered boot (built: `boot` per test, roadmap item 5). Sequence goals exist.
- **Difficulty 4.** Beginner 90 min, experienced 30 min.

---

### 1-11 The show must go on (built)

- **Status (2026-12-16): built** as `src/levels/act1/the_show_must_go_on.json`, the 11th Act 1 level in the final numbering (`order: 11`, shown as 1-11; 1-10 until the Dibs split), with starter, reference and four decoys. Still marked draft. The design below held up in the real engine; what was added or changed, all measured:
  - *Picture:* the arch as drawn, blue at the feet (5, 3) and (12, 3), sky blue at (6, 5) and (11, 5), gold at (7, 6) and (10, 6), white at the top. `plan().chain` is the three black bays (2..4, 0) and then the eight pixels, so slot *k* is above pad column *k* + 2. Field 16 x 10, comm range 3, hold 10, eleven drones on pad cells 2..12, ids shuffled differently in every test.
  - *Failures:* every test takes one drone 3 ticks after the first photograph and two 3 ticks after the second (`afterCheckpoint`, `delay: 3`; the delay must stay under the hold, or the next photograph would be taken before anything fails). Tests: 1 "the right end, then both ends" (battery failure; caught by a gust); 2 "the top of the arch" ((8, 7), then (9, 7) and (7, 6)); 3 "two neighbours at once" ((6, 5), then (10, 6) and (11, 5)); 4 "the same pixel twice" ((9, 7), then (9, 7) again, the replacement, and (5, 3)); 5 "anyone, then the leftmost pixel and a spare" (one random lit drone from the test seed, then (5, 3) and the spare in bay (4, 0)). Each failure has a cause in the story's words ("battery failure", "rotor fault", "caught by a gust", "spray in the electronics"), which the Drone tab shows ("battery failure at tick 20").
  - *Time limit:* 150 ("the photographers will wait..., but not past tick 150"). The plan gave none. Nothing slow but correct needs ruling out here, so the limit only bounds the run: the reference uses 42% of it at worst.
  - *Reference* (`solutions/the_show_must_go_on.js`, the sketch below with `n.data.slot ?? null`): photographs at ticks 17/40/63, 17/36/59, 17/34/60, 17/37/58 and 17/34/51; scores 241 tokens, 63 ticks, energy 493. Run over 600 more failure patterns in the real engine (random pads; random lit victims, or random ids including spares in their bays with delays of 1 to 8 ticks) it never failed, worst 73 ticks; a content test keeps 60 of them.
  - *Decoys:* `ignore-failures` (naive failure 1, and what the starter does as shipped: the first photograph at tick 17, then 7 of 8 pixels until the time limit, every test); `crash-fill-from-both-sides` (naive failure 2; it waits for take-off to settle first: the hole's two neighbours meet in it at tick 26 in Test 1, and in the other tests the second to arrive flies into the first, ticks 22-23); `crash-judge-by-position` (naive failure 3: at tick 8 drones fly into (5, 3) and (8, 7), whose owners arrived after the cells were judged empty, every test); `crash-listen-before-anyone-speaks` (new: the heartbeat with no grace period. On tick 1 nobody has been heard yet, so the whole line moves up at once: crash at tick 4, every test).
  - *Starter:* the slot lookup, the light-up and the fly-to-slot moves, with the heartbeat approach stated in comments and two TODOs (rule 9 overrides "helpers only" for this level). As shipped it is `ignore-failures`. Nudges: the approach in words; the broadcast, the `?? null` check and the warning about tick 1; nearly the code plus the energy optimisation. A content test pastes the last nudge's code over the TODOs and passes, and without `t > 2` it crashes.
  - *Not built:* the energy optimisation (a spare flying straight to the hole) was not tried.
- **Client:** Crown Regatta Committee.
- **Briefing (as built):** The Crown Regatta Committee wants an arch of light over the finish line, held for three press photographs: eight pixels, blue at the feet, gold on the shoulders, white at the top. The forecast is "lively". We are sending eleven drones for an eight-pixel arch, because our insurer has read the forecast too: three spares wait, dark, in the bays at the left end of the pad. As on every job now, the pad order changes between tests. / New on this job: some of them won't finish the show. Shortly after each photograph, something in the lights will stop working, one drone after the first photograph and two after the second. It will not tell you first. A drone that fails simply drops out: no wreck, no goodbye, no more radio. The photographers will wait while you close the gap, but not past tick 150.
- **Lesson:** absence is information. A drone that stops broadcasting is gone; its neighbour notices and the swarm closes the gap, with spares feeding in from the wings.
- **Newly introduced:** **randomness step 4b** and the limit **level-caused failures**. The run continues after these deaths (a death caused by the player's own code still ends it).

```
 9 . . . . . . . . . . . . . . . .
 8 . . . . . . . . . . . . . . . .
 7 . . . . . . . . # # . . . . . .
 6 . . . . . . . # . . # . . . . .
 5 . . . . . . # . . . . # . . . .
 4 . . . . . . . . . . . . . . . .
 3 . . . . . # . . . . . . # . . .
 2 . . . . . . . . . . . . . . . .
 1 . . . . . . . . . . . . . . . .
 0 . . s s s d d d d d d d d . . .
   0 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5      16 x 10; # = arch; d = pad cell under a pixel; s = spare bay
```

- **Drones:** 11 (8 performers, 3 spares). **Plan:** `plan().chain`: the three spare bays and then the eight pixels, left to right, with colours. **Goal:** a sequence of three keyframes ("First photograph", "Second", "Third"), each the full arch held 10 ticks, with every drone that is not in the arch dark. Three ticks after the first photograph one lit drone fails; three ticks after the second, two do. **Tests:** five failure patterns, shuffled pads: the right end; the middle; two neighbours at once; the same pixel twice (the replacement fails too); the leftmost pixel plus a spare in its bay.
- **Limits:** comm range 3; time limit 150 (as built).
- **Solutions:**
  - *Intended (close ranks along a chain):* every drone holds a slot in the chain and broadcasts its slot number as a heartbeat. If nobody in range is broadcasting the next slot, the next slot is free (its owner died or moved up), so take it. A hole travels left one drone at a time until a spare steps in from the bay.
    ```js
    let t = 0;
    let slot = null;
    function step() {
      t += 1;
      const { x, y } = pos();
      const chain = plan().chain;
      if (slot === null) slot = x - 2; // pad column 2 is chain slot 0
      let c = chain[slot];
      if (t > 2 && x === c.x && y === c.y && slot + 1 < chain.length) {
        const claimed = neighbors().some((n) => n.data.slot === slot + 1);
        if (!claimed) {
          slot += 1;
          c = chain[slot];
        }
      }
      broadcast("slot", slot);
      if (x === c.x && y === c.y) {
        light(c.r, c.g, c.b); // bays have a black colour
      } else {
        light(0, 0, 0); // own column first, then one step across
        if (x !== c.x && y !== c.y) move(0, c.y > y ? 1 : -1);
        else if (x !== c.x) move(c.x > x ? 1 : -1, 0);
        else move(0, c.y > y ? 1 : -1);
      }
    }
    ```
    Checked by simulation over 3,000 random failure patterns (including failed spares): always completes, no collisions, worst case 66 ticks. Consecutive chain cells are at most 3 apart, so the heartbeat of the next slot is always in range, including while its owner is in transit.
  - *Naive failure 1:* ignore failures. The arch has a hole, the second photograph never happens, and the run times out with the checkpoint display stuck at 1 of 3.
  - *Naive failure 2:* "if the pixel next to me is empty, move into it", from both sides. The two neighbours of a hole fly into it at once and crash. The chain's fixed direction is the fix.
  - *Naive failure 3:* judging by position instead of heartbeat ("is there a drone *in* the next cell?"). At take-off every pixel is empty because its owner is still climbing, so the spares set off after pixels that are already claimed and collide with their owners.
  - *Optimisation (energy):* closing ranks moves up to ten drones to fix one hole. Sending a spare straight to the hole moves one, but the spare is out of radio range of the hole, so the news has to be relayed and two spares must not both answer: 1-5's relay plus 1-8's dibs. Two very different solutions, one short and wasteful, one long and frugal. *Ticks:* recovery time is the whole score, since the failures are triggered by the photographs. *Code size:* the chain version is the short one.
- **Engine:** level-caused failures (built: roadmap item 6) and `neighbors()` listing only live drones (built: item 7). Sequence goals exist.
- **Difficulty 4.** Beginner 90 min, experienced 30 min.

---

### Encore split (2026-12-19)

The greedy check (open question 11) showed that Encore's picture didn't need its lesson: "head for the nearest pixel not seen filled, route round parked drones, give way to lower ids" passed every test four to eight times faster than the gossip reference, and reservations added nothing. The designer approved a split:

- **1-12 Musical chairs** is the old Encore's picture, heap and tests, unchanged, with greedy as the lesson and the reference. Its new skill is routing round parked drones. The old gossip reference still passes there, slowly (247 to 251 ticks, inside the unchanged limit of 400).
- **1-13 Encore** keeps the name, the client and the finale slot, and gets a goal that no local rule can meet: the clock's hand points at the number of drones that turned up. The count varies per test and the heap is wider than the radio, so the drones must agree on it by gossip.
- **Saved progress:** levels are keyed by id. Musical chairs takes the new id `musical-chairs`; the new Encore keeps `encore`. What a player saved under `encore` was written for the clock face, which is now Musical chairs, so a second one-time migration step (`encore-split-2026-12-19` in `migrateSavedLevels`, `src/levels/progress.ts`) moves the solved flag, best scores, code, breakpoints and revealed nudges from `encore` to `musical-chairs`, where that code still passes. Steps are recorded by name, so a browser that already ran the Dibs step doesn't run it again. The new Encore starts fresh.
- Act 1 is now thirteen levels. Nothing else moved.

---

### 1-12 Musical chairs (built)

- **Status (2026-12-19):** built as `src/levels/act1/musical_chairs.json` (`order: 12`), from the old Encore (built 2026-12-16 as 1-12 Encore): same picture, staging area, comm range, tests and time limit. Starter, reference and eight decoys. Still marked draft.
- **Reworked round `route()` (2026-12-21).** The designer gave up on it in a playtest: writing a breadth-first search from scratch was "a bit of a step up code-wise" from the levels before, and the starter was already long to read. Real drones plan their paths in the autopilot, so the engine got a path planner, `route(x, y, avoid)` (roadmap item 7b), and the player's job became deciding what to avoid. The starter got shorter (81 lines to 67; the reference 113 to 75), the search moved into the engine, and the same built-in is there for Act 2's aisles, pallets and shelves. What follows describes the level as reworked; the hand-written search is still accepted.
- **Client:** Lumen & Daughters.
- **Briefing (as built):** New Year's Eve, the whole town on the quay, and Lumen & Daughters want a clock face over the water at midnight. They have sent the picture. Only the picture: no pad order, no slots, no list of who goes where. / The crew, who started celebrating early, have left the twelve drones in a heap in the staging area (x = 2 to 13, y = 0 to 2), and it is a different heap in every test. The radios reach three cells, so no drone can see the whole heap. Twelve drones, twelve pixels, and any drone may take any pixel. When the music stops, everybody needs a chair.
- **Lesson:** first come, first served. Claim the nearest pixel you haven't seen filled; route round the filled ones; give way to lower ids. Nobody needs to know where everyone is.
- **Newly introduced:** `route(x, y, avoid)`, the autopilot's path planner, and deciding what it should avoid: the first level where flying straight at the goal is not enough. A parked drone is as good as a wall; a moving one will be gone in a tick (giving way handles it). The `plan()` knob reaches "only the picture", and step 3 randomness returns in two dimensions.

```
11 . . . . . . . . . . . . . . . .
10 . . . . . . . O O . . . . . . .
 9 . . . . . . O . . O . . . . . .
 8 . . . . . O . . . . O . . . . .
 7 . . . . . O . . . . O . . . . .
 6 . . . . . . O . . O . . . . . .
 5 . . . . . . . O O . . . . . . .
 4 . . . . . . . . . . . . . . . .
 3 . . . . . . . . . . . . . . . .
 2 . . d . d . . . d d . . . d . .
 1 . . . . . . . . d . . . . d . .
 0 . . d . . . . d d . . . d d . .
   0 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5      16 x 12; O = clock face; staging area is x 2..13, y 0..2
```

- **Drones:** 12. **Plan:** the twelve pixels with colours, in no useful order (the 12 o'clock pair red, the 3, 6 and 9 o'clock pairs gold, the four diagonals ice blue). **Goal:** the clock face, any drone any pixel, held 10 ticks. **Tests:** six stagings, all comm-connected at range 3 and inside x 2..13, y 0..2: 1 "a heap" (seed 1); 2 "a tight heap" (a 5 x 3 zone, x 6..10); 3 "a long thin line" (fixed); 4 "two clumps joined by one drone" (fixed); 5 "another heap" (seed 5); 6 "a low, wide heap" (rows 0 and 1, seed 6).
- **Limits:** comm range 3; time limit 400 (kept from Encore so that saved gossip code still passes).
- **Solutions:**
  - *Intended (the reference, `solutions/musical_chairs.js`, since 2026-12-21):* every drone picks, every tick, the nearest pixel it hasn't seen a parked drone on (keeping its own on a tie), and asks `route(p.x, p.y, PIXELS.filter((q, i) => filled[i]))` for the way there: the pixels it has seen filled are the cells to avoid (every parked drone it has seen is on one). It takes the first step that is safe: a cell that is empty and that no lower id that might move (one not parked) is next to, so two drones never pick the same cell; after three blocked ticks it steps aside at random, which breaks any standoff. Parked, it lights up and says `parked`. Goal at ticks 46, 56, 31, 35, 32 and 36 (the hand-written search: 51, 57, 43, 38, 45, 34); scores 598 tokens, 56 ticks, energy 645; all 66 heaps (the six tests and 60 extra seeds) pass, the slowest in 68 ticks; route() costs a drone at most a few hundred instructions a tick.
  - *Naive failure 1 (the starter, decoy `route-avoid-nothing`):* `route(p.x, p.y, [])`. route() knows the map, not the traffic, so it plans straight through parked drones, and a drone whose way they block waits behind them, stepping aside and back: Tests 2 and 5 time out with 10 of 12 pixels filled, and so do 38 of 60 extra heaps. Test 1 passes, slowly (67 ticks against 46), which is why the starter's header says "Run Test 2". The old starter's way, flying straight at the pixel (decoy `straight-at-the-pixel`), times out on 5 of 6 tests.
  - *Naive failure 2:* no give-way rule, only "the next cell is empty now". Two drones step into the same empty cell on tick 1 to 3 in 5 of 6 tests.
  - *Naive failures 3 and 4:* Head count's rank and Crossing paths' turns, as shipped for the old Encore: both crash in every test.
  - *The other ways:* the old Encore reference (gossip a roster, match front row first to the farthest pixel, fly in turn, 20 ticks apart) passes in 247 to 251 ticks. The reference until 2026-12-21, a hand-written breadth-first search from the pixel round the filled cells, passes in 51 to 57 ticks. Avoiding every neighbour (moving ones too) passes all six tests but deadlocks on 2 of 60 extra heaps; avoiding only the parked neighbours passes all 66. All four are content tests ("accepted alternatives"), not decoys.
  - *Optimisation (ticks):* relay which pixels you've seen filled (the last nudge says so), so nobody flies to a pixel taken long ago: 30 to 49 ticks in the greedy check. *Code size:* claiming and giving way are the bulk of it now.
- **Engine:** `route(x, y, avoid)` (roadmap item 7b).
- **Difficulty 3** (was 4 with the hand-written search). Beginner 45 min, experienced 15 min (estimates, to be checked in the next playtest).
- **Reworked (2026-12-21):**
  - *Starter (67 lines):* the reference with `[]` for the avoid list: claiming (1), `route()` (2) and giving way (3) are all there. Header, six lines: run Test 2 and two drones never get round the parked ones, because route() hasn't been told those cells are taken; the approach; the TODO (tell route() which cells to avoid). Trimmed: the map size constants (the edge check has 16 and 12), the doubled `parked` broadcast, the loop over the wanted steps (`find`).
  - *Nudges:* the approach in words (the starter does everything but tell route() what's taken; watch Test 2); the rule (a parked drone is as good as a wall; the filled pixels are the cells; leave moving drones out; a plan() entry is an {x, y}); the code (`PIXELS.filter((q, i) => filled[i])` in place of `[]`, which a content test pastes in and passes every test) plus the relay optimisation.
  - *Hints (API notes):* the plan, radio range 3, `n.data.parked ?? 0`, and route() (steps best first, round the cells in avoid; it knows the map, not the traffic). The CPU-budget hint went with the search.
  - *Decoys:* `route-avoid-nothing` (new: the starter as shipped, time limit on Tests 2 and 5) and the eight below, which fail as before.
  - *Saved code:* running a level saves its code, so a player who ran the old starter unchanged had it saved. `dropStaleStarters` (`src/levels/progress.ts`, run with the migrations on every start) drops saved code that is exactly an old starter (by length and hash; the 2026-12-19 starter, and the old Encore's two, which the Encore split moved here), with its breakpoints, so the level shows the new starter. Code with any change is kept as it is; the hand-written search still passes.
- **Built (2026-12-19):**
  - *Starter:* the reference with the search taken out: claiming (1) and giving way (3) are there; step 2 flies straight at the pixel, with a TODO. Its header says what fails when run (drones stuck behind parked ones), the approach and the TODO. Hints (API notes): the plan, radio range 3, `n.data.parked ?? 0`, and the CPU budget per tick (a search over the whole map every tick comes close: the first draft of the reference ran out and silently stood still). Nudges: the approach in words; the breadth-first search in words; nearly the code (a content test pastes it over the starter's two `wants.push` lines and it passes every test) plus the relay optimisation.
  - *Decoys:* `straight-at-the-pixel` (times out on 5 of 6 tests), `crash-no-give-way` (5 of 6, tick 1 to 3), and the old Encore's six, which still fail on the same tests: `crash-count-the-crowd` (every test, tick 2 or 3), `crash-everyone-at-once`, `crash-launch-in-id-order`, `crash-pixels-in-plan-order`, `crash-short-gossip`, `crash-take-turns-by-id`.
  - *History (as 1-12 Encore, 2026-12-16 to 2026-12-19):* the reference was the gossip in turns above, with Head count's rank in the starter. The greedy check of 2026-12-19 (open question 11) ran greedy variants with the real engine on the six tests and on 30 extra seeded heaps. Steering straight at the pixel timed out on 5 of 6 tests with or without reservations; with a breadth-first route round parked drones, first come, first served passed all 36 heaps (34 to 53 ticks on the tests), with reservations 35 of 36 (one deadlock), and relaying the filled pixels 30 to 49 ticks. The closed ring traps nobody: every ring pixel touches both the inside and the outside. A pocketed picture (three hand pixels inside the ring) beat nearest-first greedy (0 of 34) but not "farthest row first" greedy (32 of 34), and a per-drone fuel cap separated greedy from the match by only a few cells, so neither became the finale. That led to the split.

---

### 1-13 Encore (built, act finale)

- **Status (2026-12-19):** built as `src/levels/act1/encore.json` (`order: 13`), a new level under the old id. Red-teamed before it was built (below). Starter, reference, seven decoys, content tests. Still marked draft.
- **Client:** Lumen & Daughters.
- **Briefing (as built):** Midnight went off without a hitch: the clock face over the quay, the whole town counting down. Then the town wanted it again. Lumen & Daughters have one more idea for the encore: the clock's hand will point at the number of drones that turned up for it. / Nobody can tell you that number. Some drones went home with the crew, some have flat batteries, and the rest are parked in a heap in the staging area (x = 0 to 15, y = 0 to 2): between six and twelve of them, a different number in every test. The heap is wide and the radios reach two cells, so no drone can hear the whole swarm. Sort it out among yourselves, one last time.
- **Lesson:** agreement by shared knowledge. The answer depends on the whole swarm (how many there are), and no drone can see it. If every drone gossips what it knows until all of them hold the same roster, then all of them count the same number and, running the same code on the same list, compute the same assignment. No negotiation is needed.
- **Newly introduced:** a picture that depends on a fact about the whole swarm. Nothing new in the API; comm range 2; the drone count varies per test (as in 1-9), and the plan holds a picture for every count, so it gives nothing away.

```
12 . . . . . . . . T . . . . . . .      T = 12 o'clock mark (gold), or the tip when twelve turned up
11 . . . . . . . . . . . . . . . .
10 . . . . . . . . . . . . . . . .
 9 . . . . . . . . . . . . . . . .
 8 . . . . . . . . C . . . . . . .      C = centre (8, 8), gold
 7 . . . . . . . h . . . . . . . .      h = the hand for seven drones (ice blue), its tip on 7 o'clock (red)
 6 . . . . . . . h . . . . . . . .
 5 . . . . . . 7 . . . . . . . . .
 4 . . . . . . . . . . . . . . . .
 3 . . . . . . . . . . . . . . . .      row 3 is free for travelling
 2 . . . . . . . . . . . . . . . .
 1 . . . d . . . d . . . d . . . .
 0 . d . . . d . . . d . . . d . .      Test 1: seven drones in a long line, two cells apart
   0 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5      16 x 13; staging area x 0..15, y 0..2
```

- **The face:** the dial's hour marks sit on a ring of radius 4 round the centre (8, 8): 12 at (8, 12), 1 at (10, 11), 2 at (11, 10), 3 at (12, 8), and so on round (4, 8) at 9. The hand for *n* drones is the straight line (Bresenham) from the centre to hour *n*'s mark: four or five pixels, gold at the centre, ice blue along the shaft, red at the tip. The 12 o'clock mark is lit gold as well (with twelve drones the tip is on it), so the face reads as a clock. Five or six pixels; the other drones stay dark wherever they are.
- **Drones:** 6 to 12. **Plan:** `plan().faces[n]`, the face for *n* drones, for every *n* from 1 to 12 (`faces[0]` is empty), the same in every test. **Goal:** each test's own picture, `faces[count]`, held 10 ticks; any drone any pixel; every other drone dark. **Tests:** 1 "seven in a long line" (fixed, two cells apart, ids shuffled); 2 "a full house" (twelve, seed 2); 3 "nine in a heap" (seed 3); 4 "six, strung out" (fixed); 5 "two clumps joined by one drone" (eleven, fixed); 6 "ten in a low, wide heap" (rows 0 and 1, seed 6). Every count is different, every heap is connected at range 2, and in every test no drone hears the whole swarm.
- **Limits:** comm range 2 (the engine's minimum); broadcast defaults (a roster of twelve numbers and nulls is about 60 bytes); time limit 200.
- **Solutions:**
  - *Intended (the reference, `solutions/encore.js`):* the old Encore's three phases with a count in the middle. 1. Gossip a roster (`roster[i]` is drone *i*'s starting cell, `x + 16 * y`, or `null`) for twelve ticks: the heap is connected and has at most twelve drones, so nobody is more than eleven hops away. 2. The count is the number of known entries; sort the drones front row first, then by x, and `faces[count]` the same way, farthest first; the *k*-th drone takes the *k*-th pixel and the rest stay dark. 3. Fly in turn, 22 ticks apart (no flight is longer than 21 moves), forward to row 3, along it, forward into the pixel. Goal at ticks 116, 118, 141, 140, 124 and 126; scores 398 tokens, 141 ticks, energy 444. The limit (200) leaves 42% over the slowest test. On 40 extra random heaps (six to twelve drones, seeds 100 to 139) it passes all 40, the slowest in 146 ticks.
  - *Other ways to count (they pass; content tests):* flood the largest id for twelve ticks (ids run from 0, so the count is the largest id plus one); or stop the roster gossip at the first tick (from tick 2) that brings nothing new, which is exact, because in a connected swarm every tick brings news from one hop further out until there is none left (the last nudge says so).
  - *Naive failure 1 (the starter):* count the drones you can hear. Most drones count too few, and they take off at once.
  - *Naive failure 2:* gossip and match right, but everyone leaves at once: they collide in four of six tests (two happen to pass).
- **Red team (2026-12-19), before building:** every way found to meet the goal without counting the swarm, run with the real engine on the six tests (and on the 40 extra heaps):

  | Bypass | What it does | Tests passed | Extra heaps passed |
  |---|---|---|---|
  | `guess-twelve` | assumes everyone turned up; otherwise the reference | 1 of 6 (the full house) | 3 of 40 |
  | `greedy-for-twelve` | Musical chairs' answer on `faces[12]` | 1 of 6 | not run |
  | `chain-round-the-rim` | "walk to 12 o'clock and step clockwise until the next mark is empty": the drones fill the hour marks clockwise from 1 in a chain, and the last one lights the tip; never counts | 0 of 6 (the tip lands on the right hour, but the centre and shaft need the count, which nobody near them has) | not run |
  | `crash-count-the-crowd` | count = the drones I can hear, plus me | 0 of 6 | 0 of 40 |
  | `crash-max-id-in-sight` | count = the largest id I can see, plus one | 0 of 6 | 2 of 40 |
  | `crash-short-gossip` | the roster, but only 3 ticks of gossip | 0 of 6 | 1 of 40 |
  | `crash-max-id-stop-when-quiet` | floods the largest id, settles once it hasn't changed for two ticks | 1 of 6 | 17 of 40 |
  | rendezvous (not shipped) | everyone packs into the 5 x 5 box round a hub cell, the hub counts its neighbours and broadcasts the count, then greedy fill | 3 of 6 | 17 of 40 |

  The picture can't be inferred: the plan is the same in every test and holds every count's face. A prefix picture ("light hour marks 1 to *n*") was rejected before building because the chain fills it without ever knowing *n*. The hand doesn't have that weakness: only the tip can be found by the chain, and the rest of the hand is far from it.
  The rendezvous is not a local convention: it counts, by moving every drone into one radio's range (range 2 covers a 5 x 5 box, room for 24). My version's failures are its own gathering deadlocks, so a careful one would probably pass. It can't be closed without changing the engine (range 2 is the minimum) or the fiction (more than 24 drones), and it is much longer and harder than the gossip, so it is left open: a second, physical way to count. **Decided (2026-12-19): an accepted alternative.** The designer chose to leave it as is, like the radio reservation in 1-8 Merge.
- **Engine:** existing. Per-test pictures (`tests[i].goal`) and drone counts, as in 1-9; no new goal predicate.
- **Difficulty 5.** Beginner 2 to 3 hours, experienced 45 min.
- **Built (2026-12-19):**
  - *Starter:* the roster declared (own entry filled in), `flyTo(p)` for the row-3 route, and the three phases as TODOs, with "count the drones I can hear" and `turn = id()` in place of the match. Run, it crashes or points the hand at the wrong hour in every test. Header: what fails when run, the approach, the TODO.
  - *Nudges:* the whole approach in words; the gossip code; the count and match code; the launch timing and two optimisations (stop the gossip on the first quiet tick; launch as soon as the travel row is clear). A content test pastes the nudges' code over the starter's TODOs: gossip alone still fails, gossip plus match crashes in at least four tests (everyone leaves at once), and with the turns it passes.
  - *Decoys:* the seven shipped bypasses in the table above.
  - *Optimisation (ticks):* the reference spends 12 ticks gossiping and 22 per launch. Stopping the gossip when it goes quiet and launching as soon as the drone ahead is off the travel row are the obvious savings (not measured). *Energy:* only five or six drones need to fly; choosing the ones nearest their pixels saves more. *Code size:* the roster merge and the two sorts.

---

### Act 1: what was left out, and why

- **`sense()`** is not needed while the sky is empty and the field size is in the plan. It arrives with walls, in 2-1.
- **8-way moves** would change every ticks histogram in the act and add crossing rules on top of the lessons. They arrive with Act 3's quadcopters (see open question 4).
- **`swarm.join`/`leave`** would be natural sugar for "performer" and "spare" in 1-11, but that level already has its new idea. It was later cut from Act 2 as well (review, 2026-12-18): a role is a `let role` and a broadcast.
- **Clock sync** is not a level of its own; it is the optimisation path of 1-10.

---

## 3. Act 2: Warehouse (outline)

**Carried library (shelved 2026-12-18):** a lib tab that travels between levels was designed and shelved for Act 1; reconsider it here. See `docs/lib-design.md`. If program groups come back into Act 2 (open question 14), the two belong together.

**Act 2 review (2026-12-18):** an independent review of the Act 2 outline was accepted by the designer. Its key findings, and what was decided:

- *The quotas could be met without the lesson.* Several stations and parallel aisles let one robot, or a fixed split of the floor by id, reach most goals with hardly any traffic, and nothing measured it. Decided: every level ships the decoys `one-robot`, `zones-by-id` and the previous level's reference, and the quota is at least 1.5 times the best of them, measured. Maps have one station cell with one approach, and the orders cross every aisle.
- *Delivery was never defined.* Decided: orders are named; a shelf goes to the station and back to its home cell, so robots are laden both ways.
- *The gridlock report promised something the engine can't see.* A waiting robot simply doesn't call `move()`, so there is no "waiting for" to find a cycle in. And most jams are not polite: a robot that moves into a cell whose occupant stays is a `blocked` crash. Decided: a **stall report** ("no delivery for N ticks", highlighting the robots that haven't moved for N ticks) replaces the cycle report.
- *Runs were too long to debug.* With 800- and 1,200-tick runs on a 24 x 16 floor, the bug shows at tick 500. Decided: about 400 ticks at most per level, with floors, fleets and batteries small enough that each level's failure shows by about tick 100.
- *Three levels didn't hold.* 2-2 never needed the under rule: every ordered shelf faced an aisle, so the aisles worked both ways. 2-1's text (four robots, two-cell aisles) disagreed with its map (three robots, three-cell aisles). The Board had a "taxi rank" bypass: park every robot by the station, which heard the orders, and no board is needed. All three are rebuilt below.
- *Shelves needed a model.* Decided: three layers (fixtures, objects, robots), one new collision rule, and a move transaction that asserts its invariants (roadmap item 10). The under rule stays (open question 8: yes), and 2-2 and 2-8 are built so it is needed.
- *Cuts.* Bucket brigade and the `swarm` API: a role is a `let role` plus a broadcast, so the API teaches nothing. Two uniforms: the radio outruns a belt that moves one cell per tick, and one script with `if (sorter)` does everything two scripts do; it is out of the level list until open question 14 is settled. The CPU budget as a cliff in the finale: kept as a scored metric instead. The gridlock cycle report: replaced by the stall report.
- *Additions.* Three new levels: Standing order (the loop and the throughput goal, with no traffic), Orderly queue (a bottleneck station) and Back of the cupboard (digging a shelf out, the one puzzle only the under rule creates). Low battery gains a test where every robot starts with the same charge.

**Chassis:** wheeled lifters on the same grid, 4-way. The client for the act is Brickyard Fulfilment, whose briefings are written by an operations manager with a dashboard. Four rules make the act:

1. **Under and around.** An unladen robot may drive *under* a resting shelf. A laden robot that moves into a cell holding a resting shelf crashes, as if into a wall (`obstacle`). So the way in and the way out are often different routes. Everything else is Act 1's collision rules unchanged (`src/engine/resolve.ts`): edge, obstacle, contest, swap, and `blocked` when the target's occupant stays put; following into a cell vacated in the same tick is allowed, and so are rotations of three or more. A carried shelf travels with its robot and never collides on its own, so a laden robot may follow another laden robot into the cell it is leaving: a column of robots can back out of the stacks together (2-8).
2. **Delivery.** Every order names a shelf. It is done when that shelf has stood on the station for the order's pick time (one tick unless a level says otherwise) and has then been dropped back in its home cell. Robots are laden both ways. 2-2's briefing says this in plain words.
3. **Wrecks stay (from 2-7).** A robot that runs flat, or breaks down, stays in its cell as a wreck: an obstacle to every robot, visible to `sense()`, absent from `neighbors()`. A wreck under a shelf, or one that was carrying a shelf, pins it: that shelf can't be lifted again.
4. **The job never ends.** Goals are "K orders by tick T", and the new histogram is throughput (orders per 100 ticks). Most jams are crashes: a robot that drives into a queue whose head has stopped is a `blocked` crash, and the hints expect that. A careful swarm that waits instead can stop without crashing, and the **stall report** catches it: "no delivery for N ticks" ends the run and highlights the robots that haven't moved for N ticks. It doesn't try to say who waits for whom; the engine can't see intent.

**Quotas and decoys.** Every level with a quota ships at least three decoys as well as its own naive failures: `one-robot` (the reference, with only one robot working), `zones-by-id` (a fixed split of the floor and stations by id, each robot keeping to its zone, with the previous level's movement code) and the previous level's reference. The quota is set at 1.5 times the best of them or more, measured in the engine, never guessed. Maps have one station cell with one approach, and every test has orders in every aisle, so no split of the floor avoids sharing. Where a standard decoy is the level's own shape (one robot per aisle in 2-1, one per lane in 2-3), the level says so and says what stands in for it. **Every throughput number below is an estimate, to be measured.**

**Run length.** About 400 ticks at most per level. Floors, fleets and batteries are sized so that each level's typical failure shows by about tick 100, where the debugger reaches it quickly.

Legend: `#` wall, `S` shelf, `P` packing station, `C` charger, `D` order desk, `r` robot, `x` pallet. Stations, chargers and the desk are fixtures: they never move. Other marks are explained under each map.

Summary:

| # | Title | Lesson in one line | Diff. |
|---|---|---|---|
| 2-1 | Night shift | `sense()`: the floor isn't in the plan, so look before you move. | 2 |
| 2-2 | Pick and place | `lift()` and `drop()`: empty, cut under the stacks; laden, use the aisles. | 2 |
| 2-3 | Standing order | The job never ends: a loop of states, and a rate as the goal. | 2 |
| 2-4 | Rush hour | One-way aisles beat negotiation. | 3 |
| 2-5 | Orderly queue | Wait for a busy station without stopping everyone behind you. | 3 |
| 2-6 | The board | Orders arrive far away; exactly one robot, a near one, must take each. | 4 |
| 2-7 | Low battery | Charge before you must, not all at once, and count the way home. | 4 |
| 2-8 | Back of the cupboard | Dig a buried shelf out, and put the cupboard back. | 4 |
| 2-9 | Peak season | Everything at once, while robots break down. | 5 |

### 2-1 Night shift (built 2026-12-19)
- **As built:** `src/levels/act2/night_shift.json`, the map below, four robots (ids 0-3 left to right, fixed at the dock), `plan()[id()]` is the robot's bay (`planIndex: "id"`), and the goal is a picture of the four bays, each assigned to its robot (so the bays show the robots' animals), held 3 ticks, time limit 60. API: Act 1's full list plus `sense` (`light()` stays: a status lamp). Comm range 3, sensor range 2. Five tests, each with its own pallets (Test 1 is the map below; then "by the dock", "under the bays", "two in a lane", "a clear aisle"); a content test checks the plan's rule (rows 2-5, in the aisles, at least two rows apart within an aisle) and that every layout differs. **Measured:** the reference (forward while the cell ahead is clear, else into the other lane; on the bay's row, turn in) passes every test by tick 9-10 (arrival by tick 7, then the 3-tick hold), so the time limit leaves over 80% to spare; scores 144 tokens, 10 ticks, 4 robots, 30 energy. The starter (forward, then turn into the bay) crashes into a pallet on every test, by tick 2 (Tests 1, 3) or tick 1 (Tests 2, 4, 5); the crash toast says "hit a pallet". Decoys: `crash-straight-ahead` (the same, every test by tick 2), `crash-test-1-route` (Test 1's routes by hand: passes Test 1 at tick 9, crashes by tick 2 on the others), `crash-look-with-neighbors` (looks ahead with `neighbors()`, the aha: it never sees a pallet; crashes like straight-ahead). The ticks and energy histograms are nearly flat by construction (every robot needs five rows and one or two lane changes); code size is the race, as in 1-1. Act 2 appears in the picker as "Act 2 · Warehouse" (with Act 1's theme until Act 2 has its own).
- **Lesson:** `sense()`: the floor is not in the plan. Look at what is physically next to you before you move. The aha is that `neighbors()` never showed walls.
- **New:** `sense()` (walls, pallets, fixtures and the map edge within sensor range 2); the ground chassis. Randomness step 3: the pallets stand in different places in each test.
- **Goal:** four robots each drive from the dock to the charging bay at the far end of their own aisle. The bays are only parking here; the battery arrives in 2-7.
- **Core puzzle:** each aisle is two cells wide, with pallets left in it. Driving straight ahead hits one. The robot looks ahead with `sense()` and sidesteps into the other lane of its aisle. Pallets in one aisle stand at least two rows apart, so there is always a way round (two pallets in neighbouring rows, one in each lane, would close the aisle). Robots never share an aisle, so the only new thing is sensing: a breather after Encore. Pallets are this level's only obstacle; wrecks wait for 2-7.
- **Starter and hints:** the starter drives forward; the first hint states the approach (before each move, look at the cell ahead; if a pallet is there, step into the other lane).
```
   0 1 2 3 4 5 6 7 8 9 0 1 2
 7 # # # # # # # # # # # # #
 6 # C . # . C # C . # . C #      C = charging bay, one per aisle
 5 # . x # . . # . . # x . #
 4 # . . # x . # . x # . . #
 3 # x . # . . # . . # . x #
 2 # . . # . x # x . # . . #
 1 # r . # r . # . r # . r #      the dock: one robot at the foot of each aisle
 0 # # # # # # # # # # # # #
```
- **Plan:** the four bays. Nothing about pallets.
- **Decoys:** `crash-straight-ahead` (every test, by tick 4); `crash-test-1-route` (test 1's detours written out: passes test 1, crashes in the others). The goal has no quota, so the standard three don't apply: `one-robot` leaves three bays empty, and `zones-by-id` is the level's own shape.
- **Run:** about 10 ticks for the reference; time limit 60.
- **Sandbox follow-up:** when `sense()` ships, switch the Walls sandbox scene (`scripts/walls.js`) from reading the walls out of `plan()` to finding the gap by sensing. It reads the map today only because Act 1 has no sensing. (Decided 2026-12-16.) **Done (2026-12-19):** `plan()` now holds only the field's size; each group heads for the middle of the field, and a drone that runs into a wall follows it (towards the row it is heading for, turning back at the field's edge) until `sense()` shows the wall has ended. Over 100 seeds the two groups become one comm-connected cluster by tick 38 (median) and 102 (worst), against 38 and 100 when the walls came from the plan; no crashes. `test/levels/walls-script.test.ts` still checks 40 seeds (set `WALLS_SEEDS=100` for more); the demo's Walls scene runs it unchanged.
- **Features:** NEW ground chassis, `sense()`, pallets.

### 2-2 Pick and place
- **Lesson:** `lift()` and `drop()`, and the under rule: empty, you drive straight under the stacks; laden, you need the aisles.
- **New:** `lift()`, `drop()`, `carrying()`, shelves, the station. One fixed test (randomness step 1: a new verb gets a calm level). The briefing defines delivery in plain words: "bring it to packing, then put it back where it lives".
- **Goal:** four named orders, A to D, each brought to the station and dropped back in its home cell.
- **Core puzzle:** every order is in the back row. Each robot starts parked under the front shelf of its own column, and its order is at the back of that column. The natural way in is straight forward under the stack, which is allowed because the robot is empty. The same way out, laden, crashes into the first shelf it backs into. The way out is forward into the far aisle and round the side, by column 6 to the station, and home the same way. The player writes two route rules and switches between them on `carrying()`. The station has one approach, so the robots take turns at it; 1-2's turns by id are enough here.
```
   0 1 2 3 4 5 6 7
 7 # # # # # # # #
 6 # . . . . . . #      the far aisle
 5 # . A B C D . #      the back row: the four ordered shelves
 4 # . S S S S . #
 3 # . S S S S . #
 2 # . R R R R . #      R = a robot parked under a shelf, one per column
 1 # . . . . . . #      the front aisle
 0 # # # # # # P #      P = packing station, entered from (6, 1) only
```
- **Plan:** `plan().orders[id()]`: the robot's own order, the shelf's name and home cell.
- **Decoys:** `crash-straight-back` (in under the stack, out the way it came: all four crash by tick 5); `turns-by-id` (1-2's answer as written: in turn, by the shortest route; it crashes the same way). Two things pass, and both are accepted in a calm level: `turns-by-id` with the right two routes, which is the intended way to share the station (sharing is the subject of 2-3 to 2-5); and `one-robot`, one robot doing all four orders. There is no quota yet; the ticks histogram is where they lose.
- **Optimisation (ticks):** overlap the jobs. Column 6 then carries robots both ways, so overlapping needs a loop: out by the far aisle and column 6, home by the front aisle and column 1. A preview of Rush hour.
- **Run:** about 120 ticks in turns (estimate); time limit 300.
- **Features:** NEW object layer, shelves and carrying, stations, named orders.
- **As built (2026-12-19):** `src/levels/act2/pick_and_place.json`, the map above (8 x 8), sixteen shelves named by row (back row A B C D, then E-H, J-M, N P R S at the front), the station at (6, 0), four drones fixed under N, P, R, S (ids 0-3 left to right), comm range 3, time limit 300, goal `orders` (A to D) held 1 tick. `plan()` is `{station, orders: [{shelf, home}]}`, row `id()` being the drone's own order. API: 2-1's list plus `lift`, `drop`, `carrying`. **Deviation: four tests, not one.** The task asked for varied orders, so the shelves and the map stay fixed and only who fetches which order changes: Test 1 "the floor plan" (drone i fetches the order at the back of its own column), Test 2 "crossed" (D C B A), Test 3 "shuffled", Test 4 "shuffled again". A drone whose order is in another column drives under the stack sideways, which the under rule allows; code that hard-codes "my column" fails Tests 2-4. The pick time is 1 (one tick end on the station is enough). **Measured:** the reference (turns by id, 30 ticks apart; empty: forward under the stack to the row in front of the order, sideways, in, `lift()`; carrying: forward into the far aisle, right to column 6, back down to the station; picked: forward up column 6, left along the far aisle, back into the home cell, `drop()`) passes every test at ticks 111, 120, 117 and 114; scores 270 tokens, 120 ticks, 4 drones, 96 energy. The starter (header 5 lines; TODOs for the turns, the laden route and the way home) lifts and backs out the way it came: in Test 1 all four drones back their shelves into the shelves behind them at tick 5 ("drove the shelf it carries into a resting shelf"); in Tests 2-4 the unladen drones meet under the stack at tick 3. Decoys: `crash-straight-back` (the starter: tick 5 in Test 1, tick 3 elsewhere), `crash-turns-by-id` (1-2's answer with the shortest route both ways: drone 0 backs into a shelf at ticks 5, 8, 7, 6), `crash-no-turns` (the right routes, all at once: they meet at the station's door, tick 13 in Test 1, tick 3 elsewhere), `crash-drop-at-station` ("bring it to packing" read as "leave it there": the `drop()` error at tick 16, every test), `never-home` (each shelf to the station and back up to the far aisle, then it stops: Test 1 times out with "orders 0/4 done (A, B, C, D are picked but not back home)", Tests 2-4 crash at ticks 37, 38 and 68 when a drone waiting with its shelf blocks the next). `one-robot` passes, as the plan accepts, so it is no decoy file. Each drone's work is a fixed number of cells, so the ticks histogram is the race: overlapping the jobs is the optimisation.

### 2-3 Standing order
- **Lesson:** the job never ends. `step()` becomes a loop of states (fetch, lift, deliver, wait for the pick, take it home, drop, next order), and the goal is a rate.
- **New:** the throughput goal and histogram; the stall report ("no delivery for 40 ticks"). Randomness step 2: ids are shuffled, so a robot finds its lane by where it stands (1-3's lesson).
- **Goal:** 24 orders by tick 240 with three robots (estimates: the reference about 36, `one-robot` about 12).
- **Core puzzle:** each lane has its own robot and its own standing order, a list of that lane's shelves to bring over and over. The lanes don't touch, so there is no traffic. The only shared cells are the station and its mouth, the one cell in front of it, which has three doors. A robot goes in only when the mouth and the station are empty and no lower id is waiting at another door: a give-way rule on visible positions, 1-8 Merge's old skill (the three doors are within range 2 of each other). The new part is the state machine. The first attempt usually forgets to take the shelf home, or takes it home and stops; the stall report then names the robot that is standing still.
```
   0 1 2 3 4 5 6 7 8 9 0 1 2
 7 # # # # # # # # # # # # #
 6 # S S S S # P # S S S S #      P = packing station, entered from the mouth (6, 5) only
 5 # r . . . . . . . . . r #      the doors to the mouth: (5, 5), (7, 5) and (6, 4)
 4 # S S S S # . # S S S S #
 3 # # # # # S . S # # # # #
 2 # # # # # S . S # # # # #
 1 # # # # # S r S # # # # #      three lanes: left, right, and the middle column
 0 # # # # # # # # # # # # #
```
- **Plan:** `plan().lanes`: for each lane, keyed by its door, the list of shelves to repeat.
- **Decoys:** `one-robot`; `pick-and-place` (2-2's reference: each robot does one order and parks, so the stall report fires at about tick 70; its first appearance); `zones-by-id`, which here is the lane chosen by id instead of by position (the lanes are the zones, so this is what stands in for the standard decoy): with shuffled ids, robots cross the mouth into other lanes and crash by about tick 10 in every test whose shuffle moves a robot; `crash-no-give-way` (right lanes, no turns at the mouth: two robots meet in it by about tick 30).
- **Run:** stall after 40 ticks without a delivery; time limit 240.
- **Features:** NEW throughput metric and histogram, stall report.

### 2-4 Rush hour
- **Lesson:** rules of the road. In a one-cell aisle, two robots facing each other can't pass, and neither can know the other will back up. Make every aisle one-way and the problem disappears: a convention beats a negotiation.
- **New:** nothing in the API; only traffic. The orders are one shared stream spread over every aisle, and the mix differs between tests (even, left-heavy, one busy aisle). Randomness step 2.
- **Goal:** 30 orders by tick 300 with six robots (estimates).
- **Core puzzle:** the natural code (shortest path, and 1-8 Merge's give-way on the next cell, judged from where the neighbours are) mostly crashes: two robots step into the same free cell (`contest`), or one moves into a cell whose occupant had to stop (`blocked`). The careful version, which waits whenever the next cell is taken, locks solid instead: two robots nose to nose in an aisle, and the stall report fires at about tick 60. The fix is a loop: the front aisle runs left, the far aisle right, and the aisles alternate forward and back (1, 5 and 9 forward; 3, 7 and 11 back). Where an aisle or the station joins a corridor, the corridor has right of way: a robot about to join waits if a corridor robot is next to the cell it wants. That rival is at Manhattan distance 2, inside range 2, so the rule is local. The station sits on the front aisle; turn in only if it is empty, otherwise go round again (waiting for it is 2-5's subject). The histogram fight is then about how many robots the loop can carry.
- **Hints expect crashes:** the first hint explains `contest` and `blocked` from the crash report, not deadlock; the stall report gets the second.
```
   0 1 2 3 4 5 6 7 8 9 0 1 2
 6 # # # # # # # # # # # # #
 5 # . . . . . . . . . . . #      the far aisle
 4 # . S . S . S . S . S . #
 3 # . S . S . S . S . S . #
 2 # r S r S r S r S r S r #      six one-cell aisles, a robot parked in each
 1 # . . . . . . . . . . . #      the front aisle
 0 # # # # # # P # # # # # #      P = packing station, entered from (6, 1) only
```
- **Plan:** `plan().orders`: the stream, with each shelf's name and home cell. The starter gives order *k* to robot *k* mod 6.
- **Decoys:** `one-robot` (about 12 orders by tick 300, estimate); `zones-by-id` (the shelf columns split by id, each robot taking the orders in its own columns, with 2-3's movement: crashes on the front aisle, and starves on the busy-aisle test); `standing-order` (2-3's reference: there are no lanes here, so it crashes by about tick 20); `crash-shortest-path`; `stall-polite` (the careful version above).
- **Run:** stall after 40 ticks; time limit 300.
- **Features:** none new (items 10 to 12).

### 2-5 Orderly queue
- **Lesson:** a bottleneck. The station is slower than the fleet, so robots must wait for it, and a robot waiting in the corridor stops everyone behind it. Queue in the holding lane, in order, and keep the loop moving.
- **New:** pick times: each order says how long the picker needs the shelf on the station (1 to 6 ticks), so a turn at the station no longer has a fixed length. A holding lane beside the station's mouth. Randomness step 2.
- **Goal:** 30 orders by tick 300 with eight robots (estimates: kept busy, the station manages about 13 orders per 100 ticks; the quota needs about 80% of that).
- **Core puzzle:** 2-4's answer ("busy? go round again") loses here: a lap takes about 30 ticks, so the station stands idle while robots circle. Waiting on the front aisle in front of the mouth blocks the loop, and the robot leaving the station can't get out: a crash, or a stall by about tick 60. The intended rules: join the holding lane at its tail, only if the tail cell is free (otherwise do one more lap); creep left whenever the robot in front moves (following into a vacated cell is allowed); the head enters the mouth only when the mouth and the station are both empty; leaving, merge into the front aisle with the corridor's right of way.
```
   0 1 2 3 4 5 6 7 8 9 0 1 2
 7 # # # # # # # # # # # # #
 6 # . . r r r r r r r r . #      the far aisle; eight robots start here
 5 # . S . S . S . S . S . #
 4 # . S . S . S . S . S . #
 3 # . S . S . S . S . S . #
 2 # . . . . . . . . . . . #      the front aisle (runs left)
 1 # # # # m q q q q q # # #      m = the mouth; q = holding lane, joined at its right-hand end
 0 # # # # P # # # # # # # #      P = packing station, entered from the mouth (4, 1) only
```
- **Plan:** `plan().orders`, with pick times.
- **Decoys:** `one-robot`; `zones-by-id` (shelf columns split by id, with 2-4's movement); `rush-hour` (2-4's reference: about 18 orders by tick 300, estimate); `stall-wait-at-the-mouth` (queues on the front aisle).
- **Run:** stall after 40 ticks; time limit 300.
- **Features:** pick times on orders (part of item 11).

### 2-6 The board
- **Lesson:** task allocation, and claiming ("dibs"). Orders arrive over time at a desk far from the station. Each must be taken by exactly one robot, preferably one near its shelf, before its deadline. The claiming lesson moved here from Act 1 on 2026-12-19 (1-8 became Merge; see "Dibs split", update of 2026-12-19): here, unlike on 1-8's pier, who should take an order can't be read from anyone's position.
- **Story:** tonight the dispatch system is down. The order desk can only print tickets: it announces each order to robots within range 2 and nothing more, so nobody hands the orders out. That is why the robots have to share them out among themselves.
- **New:** **order deadlines**; **fixtures that transmit** (the desk announces each order to robots within range 2); a shared memory for the swarm, **the gossip board** (decided 2026-12-19, open question 13). Randomness step 4a: when orders arrive, and in what bursts, differs between tests.
- **Goal:** 40 of the 60 orders picked within 40 ticks of being announced (and then put back), by tick 300, with eight robots (estimates).
- **Core puzzle:** the taxi rank (park by the desk, take the next order, come back for another) is the obvious answer, and the level is built against it. The desk is 19 cells from the station, so every order costs the trip back to the desk as well as the job; the orders arrive faster than a rank can serve them (estimates: about 24 orders per 100 ticks, against about 18 for a rank and about 27 for robots that stay out on the floor), and they come in bursts, so the rank is empty when a burst lands and those orders miss their deadlines. The robots have to stay out on the floor, so the news has to travel to them: by radio relay (1-5's lesson), which is faster than driving. The hard part is claiming: two robots that both hear an order must not both fetch it, and the nearer one should.
  - *The gossip board:* `board.put(k, v)` and `board.get(k)`. Every tick each robot's board is merged with the boards of its neighbours in comm range, so an entry travels one hop per tick; the newest version of a key wins, ties go to the lowest id; the board has a size limit, and the inspector shows it. The desk's orders land on the boards of the robots near it and spread from there; a robot claims an order by putting its id (and its distance) under the order's key. Because the spread is one hop per tick, two robots far apart can claim the same order before either sees the other's claim: those conflicts are the lesson. A rule such as "the nearer claim keeps it (lowest id on a tie); the other re-reads the board and turns back" resolves them, and the cost of a late turn-back is energy, not a double delivery. It is 1-13 Encore's hand-written gossip, handed over as an API, and it comes back in 2-7, 2-9 and Act 3.
  - *Floor marks (rejected 2026-12-19):* `mark(n)` on the robot's own cell, read through `sense()`. Claims would be exact, but a claim only exists once a robot has driven to the shelf, so it can't stop two robots setting off for the same order.
```
   0 1 2 3 4 5 6 7 8 9 0 1 2 3 4
 8 # # # # # # # # # # # # # # #
 7 # D . . . . . . . . . . . . #      D = order desk: announces each order to robots within range 2
 6 # . S . S . S . S . S . S . #
 5 # . S . S . S . S . S . S . #
 4 # r r r r r r r r . . . . . #      the middle aisle; eight robots start here
 3 # . S . S . S . S . S . S . #
 2 # . S . S . S . S . S . S . #
 1 # . . . . . . . . . . . . . #
 0 # # # # # # # # # # # # # P #      P = packing station, entered from (13, 1) only
```
- **Caution (2026-12-19):** the claim is only forced if the fleet is spread wider than comm range, so that two robots that both hear an order can't see each other. Otherwise "the nearest visible robot takes it, lowest id on ties" is a positional rule like 1-8 Merge's and needs no claim. Build the tests so the robots that hear an order (relayed) are often out of each other's sight, and ship the decoy `nearest-visible-takes-it`, which must fetch at least one order twice.
- **Plan:** nothing about orders; they arrive by radio from the desk.
- **Decoys:** `nearest-visible-takes-it` (each robot that hears an order fetches it if no robot it can see is nearer, lowest id on ties: two robots out of each other's sight both go, so it must double-fetch); `taxi-rank` (the quota is at least 1.5 times its on-time count); `one-robot`; `zones-by-id` (each robot takes the relayed orders whose shelves are in its zone: far zones miss deadlines in the bursty tests); `orderly-queue` (2-5's reference: reads orders from `plan()`, finds none and parks, so the stall report fires at tick 60); `crash-everyone-goes` (every robot that hears an order fetches it: two meet under one shelf).
- **Run:** stall after 60 ticks; time limit 300.
- **Features:** NEW transmitting fixture (the desk), order streams with deadlines, the gossip board (roadmap item 14).

### Candidate: The dispatcher (after 2-6, or Act 3)
- **Status:** an idea, not in the level list. Depends on program groups (open question 14).
- **Lesson:** a central plan plus local give-way beats either alone.
- **Core puzzle:** the player writes two programs: one for a dispatcher (it sees every order and hears every robot, but cannot move) and one for the robots (local radio, as usual). The obvious design micromanages: the dispatcher routes every robot step by step and hits its limit, either a few messages per tick or being heard only near relays. The fix is to let the dispatcher plan (who takes which order, roughly when) and leave the traffic to the robots' own give-way rules (1-8 Merge, 2-4 Rush hour).
- **UI:** two editor tabs, Drones and Dispatcher, reusing the tab bar from the shelved `docs/lib-design.md`; API gating per tab (the dispatcher has no `move()`, the robots no order list); one extra VM with its own instruction budget; the dispatcher drawn as a fixture, with its messages drawn as lines to the robots it addresses; an inspector entry for it; Results showing whether the plan or the traffic wasted the time (robots idle waiting for an order against robots waiting in traffic).

### Candidate: Roll call (after 2-6; story and act open)
- **Status:** an idea from the designer's Wake-up call solution (2026-12-21), not in the level list. Needs the gossip board (2-6). The light-show premise fits Act 1's client better than Act 2's warehouse, so the story is open (a warehouse version: everything must happen at one tick after a power cut, with robots rebooting at different times).
- **Lesson:** agreement on a roster, not on what you can hear. Wake-up call's streak only notices sleepers in radio range; here a late booter sits out of everyone's range, so the streak moves on without it (decoy: Wake-up call's reference). You can only notice a missing drone if you know it should be there.
- **Core puzzle:** each drone writes its own row on the board, `{frame, since}` (`since`: the tick it settled), and knows the drone count (from `plan()`). A missing row is a drone that isn't ready, however far away it is. No announcer is needed: once the table is full, every drone computes the same start tick, `latest since + max(hold, drone count - 1)` (the hold is covered, and on the board news reaches everyone within drone count - 1 hops), waits for it, and all move together. Same facts, same code, same answer: Encore's idea on the board.
- **Clocks:** "tick T" only means one moment if the clocks agree, and late booters start counting from zero. In this level the player keeps the clock: a drone that boots takes the highest clock it hears (clock sync, a small real lesson). **`now()`**, a shared clock (real show drones take it from GPS), arrives as a convenience in the levels after this one (designer, 2026-12-21: one level maintaining your own clock, then `now()` from then on).

### 2-7 Low battery
- **Lesson:** a resource with a cliff. Go and charge before you must, don't all go at once, and count the way home.
- **New:** the limit **battery**: `battery()`, chargers, a cost per move (more when laden), per lift and per drop, and a small drain every tick even standing still. (Decided: yes, idle drain; otherwise a robot stuck in a queue never runs down and parking is free.) **Wrecks** arrive here. Randomness step 3: the starting charge differs per robot and per test, and one test starts every robot with the same charge.
- **Goal:** 30 orders by tick 400 with eight robots and two chargers (estimates). A full battery lasts about 80 ticks of work, so every robot charges at least three times.
- **Core puzzle:** "charge below 20%" sends the robots to the chargers as a herd: the queue blocks the front aisle and the last robots in it run flat there. In the test where everyone starts equal it happens to all eight at once, at about tick 60. The fixes are a threshold that counts the distance to the chargers (a robot in the right-hand aisles needs more in hand than one next to them), staggering (by id, or by what the charger queue looks like: 2-5's holding lane again) and topping up when a charger is free. One wreck in the wrong aisle turns the rest of the run into Rush hour on a broken map: `sense()` shows it, and the loop has to route round it.
- **The first wreck:** proposed: the run goes on. The first wreck raises a toast and a timeline notch ("robot 4 ran flat at (7, 3), tick 86"), so the debugger can jump straight to it, and the Results count wrecks. Ending the run would make a wreck just another crash; going on is what makes it the lesson. The quota is set so that a wreck in an aisle usually costs it.
- **Numbers (estimates):** capacity 100; a move costs 1 (2 laden), a lift or a drop 2, standing still 0.1 per tick; a charger adds 5 per tick.
- **The board again (2026-12-19):** charger claims. A robot heading to charge puts a claim on a charger's key; the others see it within a few hops and pick the other charger or wait their turn, which is the stagger the herd lacks.
```
   0 1 2 3 4 5 6 7 8 9 0 1 2
 6 # # # # # # # # # # # # #
 5 # r r r r r r r r . . . #      the far aisle; eight robots start here
 4 # . S . S . S . S . S . #
 3 # . S . S . S . S . S . #
 2 # . S . S . S . S . S . #
 1 # . . . . . . . . . . . #      the front aisle
 0 # C C # # # # # # # # P #      C = charger, P = packing station; each entered from the cell in front of it
```
- **Plan:** `plan().orders` (from the stream, as in 2-4) and the charger cells.
- **Decoys:** `one-robot`; `zones-by-id`; `the-board` (2-6's reference, reading its orders from the plan: no battery code, so the fleet runs flat between ticks 60 and 100); `herd-at-20` (threshold 20, no stagger: wrecks in the queue in every test, worst when everyone starts equal).
- **Run:** stall after 60 ticks; time limit 400.
- **Features:** NEW battery model, chargers, wrecks, the wreck toast.

### 2-8 Back of the cupboard
- **Lesson:** digging out. In dense storage there are no aisles: a robot can drive under to any shelf, but laden it can only leave into a cell with no resting shelf. To get a shelf out of the back, the ones in front have to come out first, and everything has to go back.
- **New:** dense storage. Nothing in the API. Randomness step 2, and the orders differ between tests.
- **Goal:** eight orders, all in the back two rows, by tick 300, with every shelf in its home cell at the end (estimates).
- **Core puzzle:** one robot can dig alone: carry the front shelf out, drop it in the aisle, go back under for the next, and afterwards put them all back in reverse order. It is slow. The aha is the train: robots under every shelf of a column lift on the same tick and back out together, each following into the cell the one in front has just left (allowed: that cell's shelf is moving with its robot, not resting). The train snakes along the aisle, its last car (the order) leaves for the station, comes back and rejoins, and the train backs in along the same path, which puts every shelf back in its own cell. Shallow orders need short trains; the aisle has room for only a few.
```
   0 1 2 3 4 5 6 7 8 9
 7 # # # # # # # # # #
 6 # S S S S S S S S #      dense storage: four deep, no aisles
 5 # S S S S S S S S #
 4 # S S S S S S S S #
 3 # S S S S S S S S #
 2 # . . . . . . . . #      the only aisle
 1 # r r r r r r . . #      six robots
 0 # # # # # # # # P #      P = packing station, entered from (8, 1) only
```
- **Plan:** the orders (shelf names and home cells); every shelf's home is the cell it starts in.
- **Decoys:** `one-robot` (about 4 orders by tick 300, estimate); `zones-by-id` (each robot digs its own columns alone, sharing the aisle); `low-battery` (2-7's reference: it drives out laden the way it came in and crashes by about tick 10); `wrong-cells` (backs the train in front car first, so shelves end in the wrong cells: fails the goal at the end).
- **Run:** time limit 300.
- **Features:** none new. The train is the content test that proves item 10's rule: a laden robot may follow a laden robot.

### 2-9 Peak season (act finale)
- **Lesson:** nothing new. Like Encore, it is an exam: the loop, the holding lane, the desk and its claims, the battery and a small cupboard, on one floor, while robots break down.
- **New:** randomness step 4b: robots break down at seeded times and leave wrecks (1-11's failures, now with wrecks). **CPU becomes a scored metric** (instructions per robot per tick, averaged over the run) with its own histogram, not a limit: today's default stays the only cap.
- **Goal:** 40 orders by tick 400 with ten robots, and three breakdowns in each test (estimates).
- **Core puzzle:** a wreck changes the map mid-run. A breadth-first search round it every tick works, now that CPU is a score rather than a cliff, and scores badly on the CPU histogram. The elegant answer is a flow field kept on the board: robots post "distance to the station" for the junctions they pass, everyone else steps downhill, and the field heals round a wreck because nobody refreshes the entries through it (it has to fit the board's size limit, so junctions, not every cell; to be checked when the level is built). It is 1-11's lesson returning as infrastructure.
- **The board's lesson here (2026-12-19):** stale entries. A robot that breaks down leaves its claims and its posts on everyone's board, and nothing removes them. Entries need a timestamp, and claims a heartbeat (re-put every few ticks), so that a claim nobody has refreshed is treated as abandoned and its order taken over.
```
   0 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5 6
 9 # # # # # # # # # # # # # # # # #
 8 # D . . . . . . . . . . . . . . #      the far aisle; D = order desk
 7 # . S S S S . S . S . S . S . . #
 6 # . S S S S . S . S . S . S . . #      left: a small cupboard; right: shelf columns and aisles
 5 # . S S S S . S . S . S . S . . #
 4 # . . . . . . S . S . S . S . . #
 3 # . r r r r r r r r r r . . . . #      ten robots
 2 # . . . . . . . . . . . . . . . #      the front aisle
 1 # C C # # # # # m q q q q # . . #      C = chargers; m = the mouth; q = holding lane
 0 # # # # # # # # P # # # # # # # #      P = packing station, entered from the mouth (8, 1) only
```
- **Decoys:** `one-robot`; `zones-by-id`; `back-of-the-cupboard` (2-8's reference); `ignore-breakdowns` (the reference without wreck handling: it drives into the first wreck on its route, by about tick 100).
- **Run:** stall after 60 ticks; time limit 400.
- **Features:** scheduled breakdowns with wrecks (items 6 and 8), the CPU metric (item 19).

### Act 2: what was cut, and why

- **Bucket brigade and the `swarm` API** (cut 2026-12-18). A role is a `let role` and a broadcast; an API for it teaches nothing the player can't write in two lines.
- **Two uniforms** (out of the level list, 2026-12-18). Sorters by a belt were to need a message from the lifters because they can't see far enough up the belt. But the radio outruns a belt that moves one cell per tick, so the message arrives in time without any design, and one script with `if (sorter)` does everything two scripts do: program groups taught nothing. Open question 14 has the two ways forward.
- **The CPU budget as a cliff** (2026-12-18). A robot that stands still because it thought too long is a puzzling failure with no story; CPU is a scored metric in 2-9 instead.
- **The gridlock cycle report** (2026-12-18). Replaced by the stall report: the engine can't see what a waiting robot is waiting for.

---

## 4. Act 3: Capture the flag (outline)

**Chassis:** quadcopters again, now with 8-way moves and a facing. The client is no longer named; the briefings get shorter.

### 4.1 How vision and stealth work on the grid

- **Facing.** Every robot faces one of 8 directions: the direction of its last move, or whatever it set with `face(dx, dy)`.
- **Cone.** A robot sees a 90-degree wedge ahead of it, out to vision range V (Chebyshev). Facing east, that is every cell with `dx > 0` and `|dy| <= dx`; facing north-east, every cell with `dx >= 0` and `dy >= 0`. It also perceives all 8 adjacent cells whatever its facing (rotor noise).
- **Line of sight.** A cell is visible if the straight grid line to it (Bresenham, always traced from the lower-left endpoint so it is symmetric) crosses no wall. Walls are full cells. Everything is integer and deterministic.
- **How visible a target is.** Three tiers, which give the old API new meaning:
  - LED lit: seen from range 8.
  - LED dark: seen from range 4.
  - LED dark, not moving, in a *shadow* cell (marked on the map): seen only from an adjacent cell.
- **`sense()`** returns what is in the cone: `{kind = "robot", team, dx, dy, facing, lit}`, walls, shadows, flags.
- **Being caught.** A guard that has an intruder in its cone and within one cell can `tag()` it. A tagged drone drops out (a level-caused death: the run continues). Early levels have a simpler rule: seen at all means the alarm goes and the run fails.
- **The debug view** draws every cone, the enemy's and the player's, and marks the tick and the guard that first saw each drone. Being spotted is this act's crash report.

### 4.2 How the enemy works

- The enemy is a **program group like any other**, running JavaScript written by us against the same API, under the same limits (comm range, latency, CPU), in the same deterministic tick. Enemy robots run after the player's in id order; since moves resolve simultaneously, that gives no advantage.
- Guards are small state machines: **patrol** (waypoints from their own `plan()`), **investigate** (go to the last cell where something was seen or heard), **chase** (step towards a visible intruder and tag it), **return**. They report sightings to each other over their own radio, at their own comm range, so a guard out of range of its friends is a guard nobody will come to help.
- **The enemy's code is never shown** (decided 2026-12-19, open question 9). A Brief may describe what the guards do in words ("a guard goes to look at the brightest thing it can see"); the rest the player learns by watching runs, rewinding and experimenting. The puzzles are still about exploiting a deterministic program (its blind arc, its timer, its tie-break), found by observation rather than read. This is the skill 1-7 and 1-8 planted, now by watching: where a robot is and what it just did say where it goes next.
- **The board in Act 3:** the player's drones share guard sightings on their gossip board (Act 2's API). From 3-3, where radio is overheard, the enemy can read that board too.
- Tests vary the enemy's starting phase, waypoints and, in the finale, its whole script.
- Collisions between teams follow the normal rules but are charged to the mover: a player drone that flies into a guard has crashed (a bug, run over); a guard never moves into a player drone, it tags instead.

Legend: `#` wall, `:` shadow, `G` guard (with an arrow for its facing), `F` their flag, `H` home, `d` drone, `L` listening post.

### 3-1 Lights out
- **Lesson:** being seen. Guards here are fixed cameras that turn a quarter each 6 ticks. Cross the yard when they look away, and turn your lights off.
- **New:** 8-way moves; facing; cones; `sense()` reporting robots. Alarm on sight. Randomness: the cameras' starting phase differs per test, so timing can't be memorised; it has to be read from `sense()`.
- **Goal:** all four drones in the far zone, unseen.
- **Core puzzle:** the Act 1 habit of lighting up on arrival doubles the range at which you are seen. Each drone waits in shadow, watches the camera's facing and counts.
```
# # # # # # # # # # # # # #
# d . : . . . . . : . . H #
# d . : . G> . . . : . . H #
# d . : . . . # . : . . H #
# d . : . . . # G^ : . . H #
# # # # # # # # # # # # # #
```
- **Features:** NEW 8-way moves, facing and `face()`, vision cones and line of sight, shadow cells, alarm lose condition.

### 3-2 The decoy (was "Captured firmware")
- **Lesson:** read their behaviour. The guards patrol, and the Brief says, in words, what they do: a guard goes to investigate the brightest thing it can see. Their code stays hidden (open question 9); watching a run shows the rest.
- **New:** the enemy program group (its source hidden); `tag()`; flags (picked up by flying onto them, carried, dropped on death).
- **Goal:** bring their flag home. Losing drones is allowed; losing the flag carrier is survivable only if someone else picks it up.
- **Core puzzle:** a decoy. One drone lights up at the far side of the yard; the Brief says, and a first run shows, that every guard within radio range of the first sighting will come. The rest go dark through the gap. The histograms then ask how few drones the trick needs and how little the decoy has to burn.
```
# # # # # # # # # # # # # # #
# H . . # . . . . . # . . . #
# H d . . . G> . . . . . F . #
# H d . # . . . . . # . G< . #
# H d . # : : . . : # . . . #
# # # # # # # # # # # # # # #
```
- **Features:** NEW enemy program group (no source viewer), `tag()`, flags and carrying.

### 3-3 Radio silence
- **Lesson:** talking has a cost. Listening posts fix the position of any drone that broadcasts within their range and send the guards there. Coordinate without the radio: by timing, by position, or by blinking an LED where only your own side has line of sight.
- **New:** the limit **overheard radio** (a `broadcast` inside a post's range is a sighting). The gossip board is radio too: a board merge inside a post's range is overheard, and the enemy can read your board. Light as a signal: `sense()` reports `lit` and colour for friendly robots too.
- **Goal:** three drones must be on three pressure plates on the same tick to open the vault, then carry the flag out.
- **Core puzzle:** the plates are out of sight of each other and inside listening range, so the obvious "ready?" broadcast brings every guard. A fourth drone hovers where all three can see it and blinks the countdown.
```
# # # # # # # # # # # # # # #
# . . p . # L . . # . p . . #      p = pressure plate
# . . . . . . . . . . . . . #
# H . . . # . F . # . . . . #
# . . . . . . . . . . . . . #
# . . p . # . . L # . . . . #
# # # # # # # # # # # # # # #
```
- **Features:** NEW listening posts, optical signalling in `sense()`, simultaneous-plate goal.

### 3-4 Home guard
- **Lesson:** defence. Now the player writes the guards. Coverage, overlapping cones, and who leaves their post when a raider is seen.
- **New:** **`player_placed` spawns** (the player positions six sentries inside marked zones before the run; the placement is part of the solution and is scored by the Drones histogram: fewer sentries is better). The player's robots now use cones and `tag()` themselves.
- **Goal:** keep the flag for 300 ticks against scripted raiders. Tests are different raider scripts: a rush, a decoy and sneak (3-2's own trick), a pincer.
- **Core puzzle:** sentries that all chase the first raider they see lose to the decoy the player invented two levels ago. The fix is a rule for who responds (the nearest, by 2-6's claim) and who holds.
```
# # # # # # # # # # # # # # #
# . . . . . # . . . . . . . #
# . z z . . . . . # . . . . #      z = placement zones
# . z F z . # . . # . . . ← #      raiders enter from the east
# . z z . . . . . . . . . . #
# . . . . . # . . . . . . . #
# # # # # # # # # # # # # # #
```
- **Features:** NEW player placement (engine, UI, scoring), raider scripts, hold-the-flag goal.

### 3-5 Jammed
- **Lesson:** an unreliable channel. Across a jammed sector, messages take three ticks and one in three never arrives. A scout's sighting is old by the time it lands, and may not land at all.
- **New:** the limits **latency** (more than one tick) and **packet loss** (seeded). `plan()` is empty: the map is unknown and has to be scouted.
- **Goal:** a carrier crosses a long map with patrols; scouts ahead relay what they see along a chain.
- **Core puzzle:** code that trusts every message walks the carrier into a guard that was reported somewhere else three ticks ago, or waits forever for a lost "clear". The player adds a tick stamp to sightings, repeats them, and treats silence as "unknown", not as "clear".
```
(30 x 10 corridor map: home at the west end, flag at the east end, three patrol loops between,
 scouts strung out in a relay chain at comm range)
```
- **Features:** NEW `comm.latency > 1`, `comm.loss`, fog of unknown map in the UI.

### 3-6 Capture the flag (finale)
- **Lesson:** everything at once, against an opponent that is also trying to win. Split the swarm between attack and defence and keep both working when drones are lost.
- **New:** a symmetric match; the limit **memory** (a small cap, so a drone can't simply record the whole map and every sighting); two program groups for the player (attack and defence) if they want them.
- **Goal:** bring their flag home before they bring yours home. Tests are enemy strategies: rush, turtle, split, and a mirror of a reference solution.
- **Core puzzle:** no single trick. The 3-2 decoy, the 3-4 claim rule and the 3-5 distrust of old news all have to live in one swarm. The histograms now include matches won by margin.
```
# # # # # # # # # # # # # # # # # # # # #
# H . . # . . : . . # . . : . . # . . E #
# F d . . . . : . # . # . : . . . . g F #      a mirrored map; E = enemy home, g = enemy
# H . . # . . : . . # . . : . . # . . E #
# # # # # # # # # # # # # # # # # # # # #
```
- **Features:** symmetric match rules, win and lose by flag, memory cap as a level setting (the VM has it), match-result scoring.
- **After launch:** asynchronous matches between players' solutions, each one a replay. Out of scope for this plan.

---

## 5. Engine feature roadmap

Every NEW feature the plan needs, in the order the levels need it. Size: S is a day or two, M is about a week, L is several weeks. Levels 1-1, 1-3, 1-4, 1-5, 1-7, 1-8 and 1-13 need nothing new, so seven of the thirteen Act 1 levels could be built on the engine as it stood (1-12 needed nothing either until its rework of 2026-12-21 gave it `route()`, item 7b). (1-13's count-dependent picture is a per-test `goal` with a shared `plan`, as in 1-9: no new goal predicate.)

### For Act 1

| # | Feature | First needed | Spec | Size |
|---|---|---|---|---|
| 1 | ~~Decoy solutions in content tests~~ **Done (2026-12-15)** | all | Decoys live at `src/levels/decoys/<levelId>/<name>.js` (first line `// decoy: <reason>`); `test/levels/decoys.test.ts` asserts the reference passes every test and each decoy fails at least one, and a `crash-` decoy ends the run (collision, error or memory) on at least one. Every level needs a decoy. Test-only; nothing is bundled. | S |
| 2 | ~~Errors end the run~~ **Done (2026-12-15)** | 1-4 | A runtime error or memory death ends the run as a crash (reason `error` or `memory`) with the crash toast naming the drone and line; `onError` defaults to `"end"`. Level-caused deaths have a hook (`DeathCause`), not built. The decoys in 1-4 and 1-9 rely on it. | S |
| 3 | ~~Assigned picture cells~~ **Done (2026-12-15)** | 1-2 | Optional `drone: id` on a picture cell; the cell counts only when that drone fills it. Each drone id has a fixed toy animal, shown on the drone and on its assigned tile (the ghost); goal progress says "(6, 6) wants the duck (drone 0)". | S |
| 4 | ~~Per-test overrides~~ **Done (2026-12-16)** | 1-9 | A test may replace `droneCount`, `goal` and `plan` as well as `spawn`, `seed` and `boot` (`applyTestCase` in `src/engine/testcase.ts`). The level file validator normalises each test's own config and places its spawn, naming the test in any error; a test with its own drone count needs its own spawn (and boot list). The live view's pad and Plan tab follow the shown test; the Drones score is the largest test's count; the Brief says "7 to 13 drones (it varies by test)". The broadcast limits were already level options (`comm.maxKeys`, `comm.maxValueBytes`, defaults 16 and 256); a level that sets its own shows them in the Brief's technical line, and the refusal names the limit. | S |
| 5 | ~~Staggered boot~~ **Done (2026-12-16)** | 1-10 | `boot: [tick per drone]` in the level config, replaced per test like `spawn` (by id; with a fixed spawn, entry *i* is the drone on `spawn.cells[i]`). Before its boot tick a drone runs no code (neither its top level nor `step()`), sends nothing, stays dark, occupies its cell, and is listed in `neighbors()` with empty `data` (no `booting` flag: "radio on, brain off" is just silence). Its top-level code runs at its boot tick, just before its first `step()`, and is debuggable there like the setup phase (a pause with `booting: true`); an error in it ends the run like any runtime error. The inspector shows "booting" and the boot tick; both renderers draw it powered down. | S-M |
| 6 | ~~Level-caused failures~~ **Done (2026-12-16)** | 1-11 | `failures` in the level config, replaced per test like `boot`. Each failure happens at a `tick`, or `delay` ticks after checkpoint `afterCheckpoint`, and takes drones by id (`drones`), whoever is in some `cells` then, or `randomLit` live lit drones drawn from the test seed (and the failure's index, so reruns and rewinds draw the same); an optional `cause` is the story's word for it. It happens at the start of its tick, before any drone runs, through `World.kill(..., "level")`: the drone vanishes (no wreck, no cell, no radio, out of `neighbors()`), the run continues, and nothing reaches the crash report. Kept apart from booting. Snapshots carry `lost` per drone and the `failures` so far; the Drone tab says "LOST: battery failure at tick 20 ... (not your code)"; the timeline gets a notch per failure and the status bar a "3 lost" pill; Results and verify reasons count the lost drones; the 2D view fades the drone out with a small spark, the 3D view shrinks it with a ring of sparks (700 ms, only when seen happening, not after a rewind). Validation names the field. Tests: `test/integration/failures.test.ts`. | M |
| 7 | ~~`neighbors()` lists only live robots~~ **Done (2026-12-16)** | 1-11 | Fried, memory-dead and lost drones are not listed (and say nothing). Booting drones are still listed, with empty `data`. Goal predicates already ignored dead drones. | S |
| 7a | ~~Per-level API gating~~ **Done (2026-12-18)** | all | `api` in the level config: the game built-ins the level's robots have (`src/engine/api.ts` `GAME_API`), validated with field-named errors; omitted means all of them (the sandbox). Naming a missing one anywhere, `typeof` included, is a load error in the level's words: "`random()` isn't available yet: it arrives in 1-7 Right of way" for the Act 1 arrivals (`API_ARRIVES`), else "`lift()` isn't available here: these drones don't have it"; the name stays reserved. The editor's completion and hover and the Brief's reference hide what the level lacks. Every Act 1 level lists its API as in section 1.4; `test/levels/api.test.ts` checks that each level's reference, starter and decoys load with it and that the lists match the plan. Act 2 adds `sense` (done: it arrives in 2-1 Night shift, and `test/levels/api.test.ts` now checks every campaign level, Act 2 included) and `lift`, `drop`, `carrying` (done: they arrive in 2-2 Pick and place), then the rest, to `GAME_API` and lists them per level. A browser global's hint names only the level's built-ins ("`fetch` is not available: drones have no network: use `neighbors()`" before 1-5; just "drones have no network" before 1-4). | S |
| 7b | ~~`route(x, y, avoid)`, the autopilot's path planner~~ **Done (2026-12-21)** | 1-12 | **As built** (`src/engine/route.ts`, `World.route`, the builtin in `src/jsvm/builtins.ts`): a breadth-first search on the grid from (x, y) outwards, 4-way unit moves, that stops when it reaches the drone's cell. Returns a fresh array of fresh `[dx, dy]` steps, every first step on a shortest way, best first: nearest the target as the crow flies, then right, left, forward, back (so the step that closes the bigger gap comes first). `[]` when the drone is already there or there is no way. It goes round the map's walls (the floor plan the autopilot is given) and the cells in `avoid`; pallets and shelves are things placed on the floor, so the robot has to sense them and list them (decided 2026-12-21, so that 2-1 Night shift still needs `sense()` and the under rule stays the player's); other robots only if listed (the planner knows the map, not the traffic). `avoid` is optional, a list of `{x, y}` (a `plan()` entry or `pos()` will do) or `[x, y]`; off-map cells are ignored; the target and the drone's own cell are never avoided; a target that is a wall or pallet (or a resting shelf, laden) has no way. Errors in the game's words: a non-number or fractional target, an off-map target ("(16, 3) is off the map, which is 16 x 12"), an avoid that isn't a list, and a bad entry, with a pointer for the commonest slip ("avoid[0] has dx and dy but no x and y: avoid takes map cells, not offsets. For a neighbour n, use {x: me.x + n.dx, y: me.y + n.dy}"). A read: it works in top-level code and in a paused eval, and doesn't set the tick's move. Cost: 1, plus 1 per cell in `avoid`, plus 1 per cell the search explores (at most the map's size; a dozen drones routing every tick on 1-12's map use a few hundred instructions each). Gated: it arrives in "1-12 Musical chairs"; 1-13 and Act 2 list it; the sandbox has it. The Brief's reference, the editor's completion and hover (a step is an array of numbers) and `docs/jsvm.md` know it. Tests: `test/integration/route.test.ts`. Reused in Act 2: aisles, pallets, shelves. | S |

### For Act 2

| # | Feature | First needed | Spec | Size |
|---|---|---|---|---|
| 8 | Ground chassis (**done 2026-12-19**) and wrecks | 2-1 (chassis), 2-7 (wrecks) | **Chassis done (2026-12-19):** `chassis: "air" \| "ground"` in the level config (default `"air"`, validated by name); snapshots carry `chassis: "ground"`. A ground robot follows the same rules as a quadcopter; it is drawn as a wheeled lifter (2D: four dark wheels peeking out at the sides of the body; 3D: a squat body, 0.62 of a drone's height, on four wheels, no rotors, no hover). Its LED stays (a status lamp): `light()` is still in 2-1's API. The Brief's technical line says "4 robots". **Wrecks: not built.** The hook: a ground level that schedules `failures` is refused ("ground robots leave wrecks when they fail, and wrecks aren't built yet"), so no ground robot can vanish like a quadcopter by mistake; `World.kill` is where a wreck would be left, and `sense()` has the place for a `"wreck"` kind. The rest of the original spec is still to do: A chassis field per level. A ground robot that dies (an empty battery, or a breakdown through item 6) stays as a wreck: an obstacle cell for every robot, reported by `sense()`, absent from `neighbors()`. A wreck under a shelf, or one that was carrying a shelf, pins it: the shelf can't be lifted again. The first wreck of a run raises a toast and a timeline notch, and the run goes on; the Results count wrecks. | M |
| 9 | ~~`sense()`~~ **Done (2026-12-19), with pallets** | 2-1 | **As built:** `sense()` returns a fresh array of frozen `{kind, dx, dy}` entries, one for each cell within `sensorRange` (level setting, Chebyshev, integer >= 2, default 2) of the robot, its own cell included, that holds something: `"wall"` (the fixture layer: `obstacles` and `walls`), `"pallet"` (the object layer: `pallets`, an obstacle to every robot, replaced per test like `spawn`) or `"edge"` (one entry per cell beyond the map, so code that asks "is (dx, dy) blocked?" treats the edge like a wall). Free cells and robots aren't listed (`neighbors()` sees robots). Sorted by `dy`, then `dx` (row by row from (-r, -r)). A read: it works in top-level code. Cost: 1 instruction plus 1 per entry; the array is the robot's own (charged to memory, may be sorted or pushed to), the entries are shared frozen script objects (a write is the read-only error, which now names `sense()`). Gated: `GAME_API` has `sense`, arriving in "2-1 Night shift"; no Act 1 level lists it, so naming it there is "`sense()` isn't available yet: it arrives in 2-1 Night shift"; the sandbox has it. Driving into a pallet is an `obstacle` crash with `hit: "pallet"`, and the crash toast and verify reason say "hit a pallet". Snapshots carry `pallets` (flattened, apart from the walls' `obstacles`) and `sensorRange` (when the robots have `sense()`). Editor: completion and hover know a sense() entry's `kind`, `dx`, `dy`; the Brief's reference has a `sense()` entry. **Avoidability check:** `sensorRange` >= 2, and a level whose `api` lacks `sense` may not have pallets ("these robots have no sense(), so they can't see the pallets"). `"shelf"` (resting shelves, with `name`) and `"station"`, and `neighbors()` entries' `carrying`, arrived with items 10 and 11 (2026-12-19). Not built yet (they need their layers first): `charger`, `desk`, `wreck`. The spec as planned: Returns `{kind, dx, dy}` for everything within sensor range (at least 2, Chebyshev), the robot's own cell included: `wall`, `edge`, `pallet`, `station`, `charger`, `desk`, `wreck`, and `shelf` (resting shelves only, with their `name`). A robot under a resting shelf sees it at `dx = 0, dy = 0`; it may lift it. A carried shelf is never reported, the robot's own included: it is on a robot, not on the floor, and robots are seen through `neighbors()`, whose entries gain `carrying` (true or false). A robot's own load is `carrying()` (item 10). (Floor marks were the other candidate for open question 13 and are rejected: The board uses the gossip board.) Level validation checks sensor range against the avoidability rule. | M |
| 10 | ~~Object layer, shelves, `lift()`, `drop()`~~ **Done (2026-12-19)** | 2-2 | **As built:** `shelves: [{name, x, y}]` in the level config (names 1-16 characters, unique; one per cell; not on a wall, pallet or station; replaced per test like `pallets`). The engine (`src/engine/world.ts`) keeps each shelf's cell, home cell and `carriedBy`, and a floor index of resting shelves. The resolver gets `laden` and `shelfAt`: a laden drone moving into a resting shelf's cell is an `obstacle` crash with `hit: "shelf"` ("drone 0 drove the shelf it carries into a resting shelf at (3, 4)"); following a laden drone is allowed. The move transaction is as specified: `checkShelves` before the moves, carried shelves follow their carriers, then lifts and drops (each asserting again), then `checkShelves` after; a broken invariant throws `EngineInvariantError` ("internal engine error (a bug in the game, not in your code): ..."), which the worker reports as an error and pauses on, and which fails any content test. `test/integration/shelves.test.ts` breaks the engine's state on purpose and checks each assertion fires. `lift()`/`drop()` are actions (top-level code can't call them), noted like a move (the inspector's "move overridden" says `lift()`); the player errors are thrown at the call ("drop(): this is the packing station at (6, 0), and a shelf can't be left on it. Take shelf A back to its home cell (2, 5)"). A drone that dies carrying puts its shelf down where it stands. `carrying()` is a read. `sense()` reports resting shelves (`kind: "shelf"`, with `name`) and stations; a carried shelf never. `neighbors()` entries gain `carrying` in levels whose drones have `carrying()`. Snapshots carry `shelves` (cell, home, `carriedBy`) and each drone's `carrying`; the state hash and checkpoints cover them. 2D: a resting shelf is a rack with cross boards, drawn under the drones (with its legs and name over them); a carried one is a smaller, brighter box on the drone with a shadow; a shelf away from home leaves a dashed outline with its name. 3D: a rack (four legs, a tray and two crates), raised and brighter when carried. The Brief's reference, the editor's completion and hover know `lift`, `drop`, `carrying`, a shelf entry's `name` and a neighbour's `carrying`; they arrive in "2-2 Pick and place". The spec as planned: **Three layers:** fixtures (walls, stations, chargers, the desk; never move), objects (shelves and pallets; Act 3's flags later) and robots. Every shelf is an object with a cell and `carriedBy` (a robot or none), carried shelves included. Pallets never move, so they join the walls in the resolver's obstacle grid. **Collisions** are decided by the robot resolver (`resolve.ts`) plus one new rule: a laden robot whose target cell holds a resting shelf crashes (`obstacle`); unladen robots ignore resting shelves. There is no separate pass for shelves: a carried shelf is always on its carrier's cell, so it could only repeat a robot crash. **Move transaction:** before resolving, assert that every carried shelf is on its carrier's from-cell and that its carrier is alive and carrying it; after resolving, put each carried shelf on its carrier's final cell (a crashed or stationary carrier leaves it where it is); then apply `lift()` and `drop()`. Each is the robot's action for the tick, like `move()` (the last call in a tick wins), so that robot did not move: `lift()` asserts a resting shelf is in the robot's cell and sets `carriedBy`; `drop()` asserts the robot carries a shelf and clears it. A broken assertion is an internal engine error, reported loudly (an engine-error toast, a failed content test), never a player crash. **Player errors** are checked when the call is made and end the run like any runtime error (the strict option, matching the VM): `lift()` with no resting shelf in the cell, or while already carrying; `drop()` while carrying nothing, or on a station or charger. `drop()` is otherwise legal wherever the robot stands; a resting shelf can never be there, because a laden robot can't enter its cell. `carrying()` returns the carried shelf's name or `null`. | M |
| 11 | Stations and order goals (**named orders done 2026-12-19**; throughput not built) | 2-2 (named orders), 2-3 (throughput) | **As built:** `stations: [{x, y}]` (fixtures: in bounds, not a wall or pallet, no duplicates; a drone may drive onto one; drawn as a glowing tile with a tray in 2D and a tile in 3D) and `orders: [{shelf, pick?}]` (the shelf must exist, each shelf once, `pick` an integer >= 1, default 1, and a level with orders needs a station). An order's progress counts the tick ends its shelf stands on a station; once that reaches `pick` the order is picked, and it is done when it is then resting in its home cell; done orders stay done. The goal predicate `{type: "orders"}` is met when every order is done. Snapshots and the goal state carry `orders: [{shelf, picked, done, doneTick?}]`; the goal line, Results and verify reasons say "orders 2/4 done (C is picked but not back home)". Not built: repeat orders, "K orders by tick T", the throughput metric and its histogram (2-3). The spec as planned: Station fixtures with one approach. An order names a shelf; it is done when the shelf has stood on the station for the order's pick time (1 tick by default, set per order from 2-5) and has then been dropped in its home cell. Goals "these orders" and "K orders by tick T"; the throughput metric (orders per 100 ticks) and its histogram. | M |
| 12 | Stall report | 2-3 | A lose condition "no delivery for N ticks" (N per level, 40 or 60). The report highlights the robots that haven't moved for N ticks and says how long each has stood. It doesn't look for a cycle: a waiting robot simply doesn't call `move()`, so there is no "waiting for" to find. Replaces the gridlock cycle report (cut 2026-12-18). | S |
| 13 | Transmitting fixtures and order streams | 2-6 | A fixture (the desk) appears in `neighbors()` with `kind = "desk"` and `data` set by a per-test script of timed orders, each with a deadline. | M |
| 14 | The gossip board | 2-6 | Decided (open question 13, 2026-12-19). `board.put(k, v)` and `board.get(k)`: a per-robot key-value store with version stamps, merged with the boards of neighbours in comm range each tick (one hop per tick; the newest version of a key wins, ties by lowest id), counted against a size limit, with an inspector view of a robot's board. Used again in 2-7 (charger claims), 2-9 (stale entries: timestamps and heartbeats) and Act 3 (shared sightings; readable by the enemy where radio is overheard). Floor marks (`mark(n)` read through `sense()`) were the alternative and are rejected. | M |
| 15 | ~~`swarm` API~~ **Cut (2026-12-18)** | | A role is a `let role` and a broadcast. Bucket brigade went with it. | |
| 16 | Battery | 2-7 | A charge per robot; costs per move (more when laden), per lift and drop, and a small drain every tick standing still; charger fixtures; a robot at zero becomes a wreck (item 8). `battery()` in the API list. | M |
| 17 | Program groups | 3-2 (or an Act 2 level: open question 14) | Several scripts per level, each bound to a group of robots; editor tabs; code size summed across scripts; progress storage per script. Out of Act 2's level list since Two uniforms was cut. The largest single item before Act 3. | L |
| 18 | ~~Conveyors and chutes~~ **Cut (2026-12-18)** | | Only Two uniforms needed them; they return only if open question 14 brings it back in a form that uses them. | |
| 19 | CPU as a scored metric | 2-9 | Instructions per robot per tick, averaged over the run, as a score with a histogram. Not a level limit: the "think slower" cliff (the VM's yield mode as a puzzle) is cut from Act 2. | S |

### For Act 3

| # | Feature | First needed | Spec | Size |
|---|---|---|---|---|
| 20 | 8-way moves | 3-1 | Diagonal moves; two diagonals crossing in the middle of a 2 x 2 block is a crash; cutting a wall corner is a crash. The engine rejects `"8way"` today. | M |
| 21 | Facing, cones, line of sight | 3-1 | As specified in 4.1. Includes shadow cells, the three visibility tiers, robots in `sense()`, and the cone overlay. | L |
| 22 | Enemy program group | 3-2 | Level-supplied JS for a second team; teams in `neighbors()` and `sense()`; `tag()`. The source is never shown to the player (open question 9): the Brief describes the guards' behaviour in words. Builds on 17. | M |
| 23 | Flags | 3-2 | Pick up by entering the cell, carried, dropped where the carrier dies, scored on reaching home. | S |
| 24 | Listening posts and light signals | 3-3 | A broadcast inside a post's range creates a sighting for the enemy team. `sense()` reports friendly LEDs. | S |
| 25 | Player placement | 3-4 | `player_placed` spawn mode: zones, a placement step in the UI before the run, placements stored with the solution, robots used as a score. | M |
| 26 | Latency and packet loss | 3-5 | `comm.latency` of any positive integer (a message queue per robot); `comm.loss` as a seeded probability per message. | S-M |
| 27 | Symmetric match | 3-6 | Win and lose by flag, results across enemy scripts, a match histogram. | M |
| 28 | Altitude layers (optional) | after 3-6 | A few z layers: high is visible to everyone and clears walls; low uses cover. Only if Act 3 play tests ask for it. | L |

**What to build first:** items 1 to 3 (decoy tests, errors end the run, assigned picture cells) are all small and unlock seven of ten Act 1 levels, including the fix for 1-2. They are done. Then 4 and 5 for 1-9 and 1-10, then 6 and 7 for 1-11. The whole of Act 1 costs roughly one M and five S. The first large item is `sense()` with the ground chassis, at the start of Act 2.

---

## 6. Open questions for the designer

Each had a suggested default; the plan above assumed the defaults until each was decided. **All fourteen are now decided** (the last of them on 2026-12-19).

**Designer review (2026-12-15):** the level progression is accepted. Question 4 is decided: 8-way moves arrive in Act 3 (3-1). Question 1 is decided: **fixed pixels** (binding assignment). The designer's framing: each drone carries something distinct, such as a toy animal harnessed on top or its own fixed colour, so it is visibly obvious which drone belongs on which pixel, and the rule reads as part of the fiction rather than an arbitrary constraint. Decided detail: `plan()` stays keyed by drone id (id to position); the goal enforces that mapping; animals are purely cosmetic, a fixed animal per id shown on the drone and on its target tile. A plan keyed by animal (identity separate from id, e.g. drones swapping toys) is kept as a possible later level idea. The rest are still open and get re-explained more simply.

**Designer review (2026-12-19):** every remaining question is decided, below. Three change the plan: the enemy's source is never shown (9), so Act 3 describes guard behaviour in words; The board gets a gossip board, not floor marks (13); and Encore's claim that greedy fails was tested and is false (11).

1. **How should 1-2 force "take turns"?** Binding assignment (each drone has its own pixel, shown by the toy animal it carries; a small goal feature) or an archway that every drone must queue through (no engine work, different picture). *Default: binding assignment.* The existing level, plan and reference survive unchanged, and "this file is final" is a good joke to keep. **Decided (2026-12-19): settled by the build.** 1-2 forces turns with each drone's own mascot pixel (`planIndex: "id"`: plan row *i* is drone *i*'s, and the goal enforces it).
2. **Is a time limit an acceptable way to force a lesson?** 1-7 and 1-8 (curfew) and 1-10 (licence) rule out the slow-but-safe solution only through `maxTicks`. That is honest in the fiction, but it means a number in a JSON file carries the lesson, and it has to be tuned against real solutions. The alternative for 1-10 is an external cue that only some drones can hear (a transmitting fixture, roadmap item 13, pulled forward), which forces relaying with no time limit but changes the lesson from "agree" to "pass it on". *Default: time limits, tuned so the reference finishes with at least 25% to spare.* **Decided (2026-12-19): settled.** Time limits, with the reference finishing at least 25% under the limit; content tests check that margin where the limit carries the lesson (1-7, 1-10).
3. **What is a booting drone to its neighbours?** Listed in `neighbors()` with empty data (proposed: simple, and the current 1-10 reference passes as it stands), or absent until it boots (purer, but then "everyone" can only be known by counting against the plan, which makes 1-10 noticeably harder). *Default: listed, with `booting = true`.* **Decided (2026-12-19): listed, with no `booting` flag.** A booting drone is in `neighbors()` with empty `data`, so players read `n.data.f ?? null` and treat `null` as "not up yet", as built. The designer would accept a status or `isAlive` field later but doesn't feel strongly about it.
4. **When do 8-way moves arrive?** In Act 1 they would redraw every ticks histogram and add crossing rules to levels that are about something else. *Default: Act 3, level 3-1, where diagonals matter because vision is Chebyshev.* The warehouse stays 4-way, which suits wheeled robots in aisles. **Decided (2026-12-15): Act 3** (see the review above).
5. **Should the Drones histogram mean anything in Act 1?** Today it is the level's fixed count, so it is one bar in every level. Option: count only drones that ever moved or lit, and let a level supply more drones than pixels (as 1-11 does). It then becomes meaningful in 1-11 (how few spares did you need?) and wherever placement exists. *Default: leave it fixed in Act 1, hide the histogram on levels where it can't vary, and make it real in Act 2 (fleet size as a choice) and 3-4 (placed sentries).* **Decided (2026-12-19): the default.** The Drones score is hidden wherever it can't vary, which today is every level: Results and the level list show it only for a level whose file sets `scoreDrones: true` (it is still computed and stored). It becomes real only when a level makes fleet size a choice (Act 2) or placement (3-4), and that level opts in.
6. **Is twelve the right length for Act 1?** If it must be shorter, 1-3 can merge into 1-4 (lose the breather) and 1-9 can move to Act 2 as a warehouse radio limit. *Default: keep them all;* 1-3 is what lets a beginner recover from 1-2. **Decided (2026-12-19): twelve levels,** as built (Right of way and Merge are separate levels, 1-7 and 1-8). **Then thirteen (2026-12-19):** the Encore split (question 11) added 1-12 Musical chairs before the finale, now 1-13 Encore.
7. **Where does `swarm.join` first appear?** It would fit 1-11 (performers and spares) as optional sugar. *Default: 2-5, where roles are the lesson.* **Decided (Act 2 review, 2026-12-18): nowhere.** The `swarm` API and its level are cut: a role is a `let role` and a broadcast.
8. **May unladen robots drive under shelves?** It is what makes 2-2 a puzzle, and it is how real lifter robots work, but it is a second passability rule to explain and draw. *Default: yes.* **Decided (Act 2 review, 2026-12-18): yes.** 2-2 is rebuilt so the rule is needed (the way in is under the stack, the same way out is a crash), and 2-8 is built on it. The shelf model is roadmap item 10.
9. **Is the enemy's source visible?** Visible turns Act 3 into "exploit this program", which suits the audience. Hidden turns it into experiment and inference, which is slower and vaguer. *Default: visible from 3-2; 3-1's cameras are simple enough not to need it.* **Decided (2026-12-19): hidden.** The enemy's source is never shown, and there is no open-source enemy anywhere. A Brief may describe what the guards do in words ("a guard goes to look at the brightest thing it can see"); the player learns the rest by watching. Act 3 (section 4) and roadmap item 22 are written to match: no source tab, no "captured firmware".
10. **Who pays for a collision between teams?** *Default: the mover.* A player drone flying into a guard is a crash and ends the run; guards never fly into intruders, they tag. This keeps "collisions are bugs" true in Act 3. **Decided (2026-12-19): the mover pays.** The designer's first instinct was "both crash"; that is kept as a deliberate later mechanic: a level where using your drone as a weapon (a mutual crash with a guard) is the intended trick.
11. **Should 1-12's hint promise that the greedy approach fails?** The gossip solution is certain to work; whether "nearest free pixel plus reservations" reliably fails on the clock-face picture was argued, not tested. *Default: build the level, run the greedy decoy, and adjust the picture (a closed ring is the point) until it fails on at least two tests.* **Tested (2026-12-19): greedy works, so the hint must not promise it fails.** Greedy variants were run with the real engine on all six tests and on 30 extra seeded heaps. "Nearest free pixel" with a breadth-first route round parked drones and a safe give-way rule (enter a cell only if it is empty and no lower id that might move is next to it) passes all six tests with or without reservations (without them, all 36 heaps; with them, one extra heap deadlocks), in 30 to 74 ticks against the reference's 247 to 252; only the variants that steer straight at the pixel (no route round a parked drone) deadlock and time out. The closed ring traps nobody: every ring pixel touches both the inside and the outside, so a drone that ends up inside always has a pixel to fill. A split (a "first come, first served" level, then an Encore that greedy can't pass) was proposed to the designer. Its findings: time can't be the lever (greedy is the fast answer); a pocketed picture (hands inside the ring) defeats nearest-first greedy but not "farthest row first" greedy (32 of 34 runs pass), so it isn't robust; a per-drone fuel cap separates them only by a few cells (greedy's busiest drone flies 17 to 43 cells, the reference's 10 to 16, the optimal match's 9 to 11); the robust lever is a goal whose assignment depends on the whole heap (for example, hours in the drones' left-to-right order in a heap wider than radio range), which no local rule can compute. **Outcome (2026-12-19): split.** The designer approved it: the old Encore became 1-12 Musical chairs, where greedy is the lesson and the reference; the finale, 1-13 Encore, points the clock's hand at how many drones turned up, a count that no drone can see. Red-teamed before building: every bypass found that doesn't count the swarm fails at least five of six tests; see "Encore split" and 1-13 Encore in section 2.
12. **How much starter code in the late Act 1 levels?** 1-10 to 1-12 (1-13 since the Encore split) are hard for a beginner even with helpers. *Default: starters contain movement helpers and the data lookups, never the protocol; hints unlock one at a time after failed submits.* **Decided (2026-12-19): settled by the build.** Starters have the helpers, with the protocol as a TODO; the nudges are revealed one at a time by the Brief's "Still stuck?" button, not by failed submits. The button stays.
13. **How does the swarm share what it knows in The board (2-6)?** (a) **Floor marks:** `mark(n)` writes a small number on the cell a robot stands on, and `sense()` reads marks within range 2. Claims are physical and exact (one robot per cell, so two writes never meet), and 2-9's flow field is naturally marks on the floor. Marks only spread as fast as robots drive, so the news of an order still travels by radio relay (1-5's skill); the marks hold the claims. (b) **A gossip board:** `board.put/get`, merged with neighbours each tick. Claims spread at radio speed and duplicates are resolved by a stand-down rule; but it is 1-13 Encore's hand-written gossip handed over as an API, which takes away what the player has just built. *Default: floor marks (the designer's lean).* Either way the level is built against the taxi rank: the desk far from the station, deadlines, eight robots. **Decided (2026-12-19): the engine provides a gossip board.** `board.put(k, v)` and `board.get(k)`; each robot's board is merged with its neighbours' in comm range every tick (so news moves one hop per tick), the newest version of a key wins, ties go to the lowest id; a size limit; and an inspector view. It has a real-world basis: Buzz's "virtual stigmergy" (a swarm-robotics language's shared table) and gossip or mesh state sharing in multi-robot systems. It is earned: 1-12 Encore makes the player write gossip by hand, and Act 2 hands it over as an API. It is not a one-off (the designer's test): 2-6 The board (orders and claims; the conflicts that one-hop-per-tick spread causes are the lesson), 2-7 Low battery (charger claims), 2-9 Peak season (stale entries left by broken-down robots: timestamps and heartbeats) and Act 3 (shared guard sightings; 3-3's "radio is overheard" means the enemy can read your board). Floor marks are rejected: a claim only exists once a robot has driven there, so they can't stop two robots setting off for the same order.
14. **Two programs in Act 2, or not until Act 3?** Two uniforms is out of the level list. Its premise failed twice: the sorters were to need a message from the lifters because they can't see far enough up the belt, but the radio outruns a belt that moves one cell per tick, so the message arrives in time without any design; and one script with `if (sorter)` does everything two scripts do, so program groups taught nothing. (a) **Bring it back** with sorter firmware that is given, read-only and documented with its protocol, and have the player write only the lifters. The contract becomes real (the other side can't be changed to suit you). (It was also to rehearse reading Act 3's enemy code; with question 9 decided, that code is hidden.) (b) **Move program groups to Act 3,** where the enemy is one anyway (roadmap items 17 and 22). *Default: (a), the designer's slight lean;* it would need its own place in the level list and its fixtures back (item 18). (c) **The dispatcher** (candidate after 2-6, or in Act 3): one program for a dispatcher that sees every order but can't move, one for the robots. There, two programs teach something one script can't, because the dispatcher's limits (few messages per tick, or heard only near relays) are what force a central plan plus local give-way. **Decided (2026-12-19): the designer doesn't mind either way.** Program groups come into Act 2 only if a level needs them naturally (the dispatcher is the likeliest); otherwise they arrive in Act 3, where the enemy is one anyway.
