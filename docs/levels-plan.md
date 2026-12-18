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
| 1. Light shows | Quadcopters, `light()` | The swarm toolkit: shared clocks, position over identity, `neighbors()`, `broadcast()`, relaying, reservations, agreement, surviving losses | Tutorial that turns into real puzzles. Every solved level is a small show. |
| 2. Warehouse | Wheeled lifters, `lift()`/`drop()`, `sense()` | Systems that run forever: traffic rules, task allocation, deadlock, resources (battery, CPU), two programs that cooperate | Throughput optimisation; the Incredible Machine side of the game. |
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
5 |                                                             #
4 |                                           #     #     #     #
3 |                         #           #     #     #     #     #
2 |       #           #     #     #     #     #     #     #     #
1 | #     #     #     #     #     #     #     #     #     #     #
   1-1   1-2   1-3   1-4   1-5   1-6   1-7   1-8   1-9   1-10  1-11
```

- 1-1 to 1-3 are solvable by a beginner who knows `if` and a variable. Starter code runs and nearly works.
- 1-4 to 1-7 need a loop over `neighbors()` and one piece of state. Starter code contains the loop skeleton.
- 1-8 to 1-11 are real puzzles. Starter code gives helpers only.

Act 2 starts back at difficulty 2 (new chassis, old skills) and ends at 5. Act 3 starts at 3.

### 1.4 When each API feature and limit arrives

| Level | New API | New limit | Randomness step | `plan()` holds |
|---|---|---|---|---|
| 1-1 First light | `id pos move light plan` | (none) | 1: one fixed test | Full assignment: `plan()[id()]` |
| 1-2 Crossing paths | a tick counter of your own | collisions matter | 1 | Full assignment, and it is binding |
| 1-3 Out of the van | (none) | | **2: shuffled ids** | Pixels in pad order |
| 1-4 Head count | `neighbors()` | | 2, plus pad gaps per test | Pixels, left to right |
| 1-5 Count off | `broadcast()` | **comm range** (2) | 2 | Pixels, left to right |
| 1-6 On the beat | (none; a tick counter as a clock) | | 2 | Frames, by pad column |
| 1-7 Dibs | `random()` available | time limit as a constraint | **3: random positions in a zone** | Field size only |
| 1-8 Centre stage | (none) | **broadcast size** (1 key, 3 bytes) | 3: drone count varies | A palette only |
| 1-9 Wake-up call | (none) | time limit 240 | **4a: boot times** | Frames, by pad column |
| 1-10 The show must go on | (none) | **level-caused failures** | **4b: failures** | Pixels and spare bays |
| 1-11 Encore | (none) | all of the above, default sizes | 3 | **The picture only** |
| 2-1 | `sense()` | sensor range | 3 | Nothing about obstacles |
| 2-2 | `lift() drop()` | | 1 | Job list |
| 2-3 | | throughput goal | 2 | Stations |
| 2-4 | `stigmergy` | | 4a: order arrival | Nothing; orders arrive by radio |
| 2-5 | `swarm.join/leave` | | 4a | |
| 2-6 | `battery()` | **battery** | 3 | |
| 2-7 | **program groups** | | 4a | |
| 2-8 | | **CPU budget** | 4b: breakdowns | |
| 3-1 | 8-way `move`, `face()` | being seen | 4a: guard phase | Map |
| 3-2 | enemy source tab | | 4a | Map |
| 3-3 | | **radio is overheard** | 4a | |
| 3-4 | `tag()`, `player_placed` | | 4: raider scripts | |
| 3-5 | | **latency and packet loss** | 4 | Nothing |
| 3-6 | | **memory** (small cap) | 4: enemy strategies | Nothing |

The "New API" column is enforced: each level's `config.api` lists the game built-ins its robots have (roadmap item 7a), so 1-1 to 1-3 have `id pos move stop light status log plan`, `neighbors` joins at 1-4, `broadcast` at 1-5 and `random` at 1-7. (`stop`, `status` and `log` are there from 1-1: `stop` goes with `move`, and the other two are debugging aids.) Naming one a level lacks doesn't load: "`random()` isn't available yet: it arrives in 1-7 Dibs".

The `plan()` column is the difficulty knob from the brief: full assignment, then ordered slots, then partial data, then only the picture, then nothing.

CPU and memory stay at today's generous defaults (50,000 instructions per tick, 512 KB) for all of Act 1. They are not puzzles until 2-8 and 3-6.

### 1.5 How the randomness steps are spread

- **Step 1 (one fixed test): 1-1, 1-2, 2-2.** New verbs are learned without tests getting in the way.
- **Step 2 (shuffled ids): 1-3, 1-4, 1-5.** Announced in 1-3's briefing ("the crew loads the pad however the drones come out of the van"). 1-4 extends it within the same idea: which pad cells are used also changes, still as explicit cell lists.
- **Step 3 (random positions in zones): 1-7, 1-8, 1-11.** Announced in 1-7 ("the wind decides where they are"). 1-8 varies how many drones there are.
- **Step 4 (timing and failures): 1-9 (boot times), 1-10 (failures).** Split in two so each gets its own level. Announced as "they don't all wake up together" and "some of them won't finish the show".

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
| 1-7 | Dibs | Say where you are going before you go; the lowest id wins. | 3 | 60 min | 20 min |
| 1-8 | Centre stage | One small number per message: pack it, or take turns on the wire. | 4 | 90 min | 25 min |
| 1-9 | Wake-up call | Nobody moves on until everyone is ready, and "everyone" needs a protocol. | 4 | 90 min | 30 min |
| 1-10 | The show must go on | Notice who has gone quiet, and close the gap. | 4 | 90 min | 30 min |
| 1-11 | Encore | Gossip until everyone knows the same facts; then everyone computes the same plan. | 5 | 2-3 h | 45 min |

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

- **Status (2026-12-16):** built and kept as an easy frames level right after Count off (`on_the_beat.json`). Every drone starts on the same tick, and a frame only has to be held for *at least* 10 ticks, so a padded shared clock is the intended solution: the starter declares `let t = 0;` and says what it is for, the first nudge states the clock approach, the last gives nearly the code and names the optimisation (give each frame its real flight time plus the hold instead of 20 ticks). The goal text says the finale just stays. The reference is the clock (53 ticks). The synchronisation lesson moved to 1-8 Wake-up call, which reuses its frame format and its old streak reference.

---

### 1-7 Dibs (built)

- **Status (2026-12-16): built** as `src/levels/act1/dibs.json` at order 7 (it plays seventh, after On the beat), with starter, reference and seven decoys. Still marked draft. What changed against the sketch below, all measured in the real engine:
  - *Tests:* six named scatters from `random_in_zone` (x 0..7, y 2..8, `connected`, comm range 3), one seed each: 4 "scattered", 174 "two stacks", 111 "a tall stack", 12 "against the west wall", 332 "two towers", 296 "down the middle". Every one has a column with two or more drones (with eight drones in eight columns nearly every scatter does).
  - *Reference:* the sketch as written, except that a landed drone says nothing, so a neighbour's claim is read as `n.data.want ?? null` (the strict missing-value rule; the sketch's `n.data.want` is an error). Goal at ticks 28, 36, 42, 38, 36, 38 (curfew 60, so at least 30% to spare). Over seeds 1-400 it never crashed; worst 42 ticks.
  - *Naive failure 1* (the starter: down if free, else east along row 1, no claims) crashes on Tests 1, 3, 4 and 6, at ticks 4-7 (27% of seeds 1-400). Claiming and moving on the same tick (`crash-claim-and-go`) fails identically: the claim arrives a tick late.
  - *Naive failure 2* (turns by id, as in 1-2) is the one the sketch got wrong. `GAP = 16` is safe and lands everyone at ticks 119-131 (scores 2x the curfew), but turns don't need 16 ticks: on most scatters `GAP = 5` or `6` lands everyone safely in 47-58 ticks, under the curfew. So the tests are picked so that every gap fails: gaps 1-3 crash on Test 1 or 3, gaps 4-8 crash on Test 2 ("two stacks": two drones whose turns overlap meet on row 1), gaps 2-7 also crash on Test 5, and from 7 up the curfew is missed. A content test runs gaps 1-16; the decoys are `turns-by-id` (`GAP = 16`, time limit) and `crash-turns-short-gap` (`GAP = 6`, crashes on Tests 2 and 5 and passes the other four at ticks 56-58).
  - *More decoys:* everyone backs off on a shared claim with no tie-break (`everyone-yields`, nobody lands: time limit on four tests); random back-off (`crash-random-backoff`, a coin toss each tick: crashes on Tests 1, 3 and 6, since two drones can both win the toss; about 9% of seeds); straight down with no sidestep (stuck on row 1). `random()` appears only as an API note: "Two drones can toss the same coin."
  - *Pier:* the goal is `inZone` on row 0, which the field didn't draw. The 3D view now draws a one-row `inZone` goal as the pad (`padFor` in `src/ui/scene3d/timeline.ts`) when the drones start scattered; the 2D view still draws no pads at all, for any level.
  - *Not built:* the predicting optimisation was not tried in the engine.
- **Client:** Office of the Harbour Master.
- **Briefing draft:** There is no show tonight. There was one this afternoon, then there was wind, and now eight of our drones are hovering over the west end of the harbour, wherever the gust left them. The Harbour Master wants them on the pier by curfew, lights off. From this job on, starting positions are not ours to choose: each test scatters the drones differently. Land them. Two drones on one cell of pier will be billed as one drone.
- **Lesson:** reserve before you move. Announce the cell you want; if a neighbour with a lower id wants it too, wait. This is the symmetry-breaking level the design document asks for.
- **Newly introduced:** **randomness step 3** (random positions inside a zone, always comm-connected); the time limit as a real constraint. `random()` is mentioned in the API notes because some players will try random back-off.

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

- **Drones:** 8. **Plan:** `{width: 16, height: 10}` only. **Goal:** every drone on row 0 (`inZone`), held 5 ticks, within **60 ticks** (the curfew). **Tests:** six scatters, chosen so that at least four contain a column with two or more drones and at least four crash the decoy below.
- **Limits:** comm range 3.
- **The geometry that keeps it fair:** a drone flies back along its column. If its pier cell is taken it sidesteps east along row 1 until it finds a free one. The scatter zone is the west half and the pier is sixteen cells for eight drones, so going east always works, nobody ever needs to go west, and no two drones ever meet head-on. Without that, the level would be about deadlock, which is Act 2's subject.
- **Solutions:**
  - *Intended (two-phase reservation on a shared clock):*
    ```js
    let t = 0;
    let want = null;
    function step() {
      t += 1;
      const { x, y } = pos();
      if (y === 0) return; // landed
      const nb = neighbors();
      const taken = (cx, cy) => nb.some((n) => x + n.dx === cx && y + n.dy === cy);
      if (t % 2 === 1) { // odd tick: say it
        want = null;
        if (!taken(x, y - 1)) want = {x: x, y: y - 1};
        else if (y === 1 && !taken(x + 1, y)) want = {x: x + 1, y: y};
        broadcast("want", want);
      } else if (want !== null) { // even tick: do it, unless outranked
        for (const n of nb) {
          const w = n.data.want;
          if (w && w.x === want.x && w.y === want.y && n.id < id()) return;
        }
        move(want.x - x, want.y - y);
      }
    }
    ```
    Checked by simulation on 2,000 random scatters: no collisions, worst case 42 ticks.
  - *Naive failure 1:* "move down if the cell is free, else sidestep" with no reservation. A drone coming down a column and a drone sidestepping along row 1 both see the same empty cell and both take it. In simulation this crashed on about a quarter of scatters, so the tests must be picked from that quarter.
  - *Naive failure 2:* take turns by id, as in 1-2. It is perfectly safe and needs up to 16 ticks per drone, about 128 in all. It misses the curfew. This is the level's second point: turns don't scale, talking does.
  - *Optimisation (ticks):* drop the radio. Every drone runs the same rule on inputs I can also see, so I can work out whether my neighbour will want my cell this tick and yield only if it will and its id is lower. That moves every tick instead of every other, roughly halving the time, and it is the first appearance of an idea that matters all the way to Act 3: *you can predict a robot that runs your own code.* *Code size:* the two-phase version is the short one and the predicting version is longer, so code size and ticks pull in different directions. *Energy:* identical moves either way; nothing needs to be lit.
- **Engine:** existing (`random_in_zone` with `connected`, per-test seeds, `inZone`).
- **Difficulty 3.** Beginner 60 min, experienced 20 min.

---

### 1-8 Centre stage (built)

- **Status (2026-12-16): built** as `src/levels/act1/centre_stage.json`, the 8th Act 1 level in the final numbering (`order: 8`, shown as 1-8, after Dibs), with starter, reference and six decoys. Still marked draft. Engine: per-test overrides (roadmap item 4) and the broadcast limits as comm options (`maxKeys: 1`, `maxValueBytes: 3`). What changed against the sketch below, all measured in the real engine:
  - *Tests:* five, as planned: 9, 7, 12, 13 and 8 drones, each contiguous on the pad, centred on x 7 to 7.5 (13 drones: x 1..13), ids shuffled. Each test carries its own `droneCount`, `spawn` and `goal`; the plan (a 7-colour palette: pine, spruce, meadow, scree, granite, the snow line, snow) is the same in all of them. Only the 12- and 13-drone mountains reach the snow, which the briefing turns into a joke ("Snow is extra: a small van gets a small mountain").
  - *Time limit:* 60 (the sketch gave none). The reference finishes at ticks 19, 17, 22, 23 and 18 (scores 228 tokens, 23 ticks, 13 drones, 179 energy), so at least 60% to spare. The other ways the last nudge names pass too: odd/even ticks for `l` and `r` at 35 ticks, and hearing the drone two cells away at 20.
  - *No latching needed:* the sketch says the values must be latched because a drone could lose sight of a neighbour that has flown ahead. Measured, it can't: drone *k* from the left learns `l` on tick *k* + 1 and `r` on tick *N* - *k*, so neighbours set off one tick apart and are never more than one cell apart front to back, always inside range 2. A version that recomputes the ends every tick passed every test, so the reference recomputes (no `first` flag) and no hint claims otherwise.
  - *Starter:* the left half only, with the approach in the comments (count off from both ends, then pack both into `(l + 1) * 16 + (r + 1)`, 0 for "not known yet"). It counts off from the left and then waits for an `r` that never comes: nothing moves, time limit on every test. Adding `r` under its own key, the obvious next step, ends the run with the new error naming the limit. Three nudges: the whole approach, the packing and unpacking code, nearly the code plus the two optimisations.
  - *Decoys:* `crash-two-keys` (naive failure 1: "too many broadcast keys this tick: this level's radios carry 1 key per tick, and `l` was already sent, so `r` can't go too", every test, ticks 4-7); `crash-pair-in-one-key` (`[l, r]`: "broadcast value too large: `lr` is [null,null], 11 bytes as JSON, but this level's radios carry at most 3 bytes per value: a whole number up to 999, or down to -99", every test at tick 1); `left-count-assumes-nine` (naive failure 2: passes Test 1 only, a lopsided mountain elsewhere); `any-left-neighbour` (any drone on that side, not the one beside it: at range 2 the drone two cells away answers first, wrong heights, time limit on every test); `pack-only-when-both-known` (no "not known yet" value, so nobody ever speaks: time limit on every test); `crash-count-off-code` (Count off's reference: this plan has no pixels, so `plan().length` is missing, every test at tick 1).
  - *Wording:* the mountain is a picture laid flat on the field, its peak pointing away from the pad; drones fly *forward* from the pad (never "climb" or "height", per the horizontal-plane rule), and the place from the nearer end sets the distance and the colour.
  - *UI:* the Brief's technical line reads "7 to 13 drones (it varies by test), comm range 2, radios carry 1 broadcast key per tick of at most 3 bytes each, time limit 60 ticks, ...". The live view's pad, ghost and Plan tab follow the shown test.
- **Client:** Summit Outfitters, outdoor clothing.
- **Briefing draft:** Summit's logo is a mountain, and they want it over the car park at their store opening: one peak, dead centre, lit from snow at the top to pine at the foot. Their budget covers "between seven and thirteen drones, depending on the van". It also covers radios that carry one small number per tick. One number. Not two.
- **Lesson:** a message budget. Each drone needs two facts (how far it is from the left end and from the right end) and may send one small number. Pack both into it, or send them on alternate ticks.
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
  - *Intended:* each drone learns `l` (its place from the left, counting from 0, as in 1-5) and `r` (the same from the right), broadcasts `(l + 1) * 16 + (r + 1)` with 0 for "not known yet", and once it has both flies forward `min(l, r) + 1` cells and shows `palette[min(l, r)]`. Each drone only ever moves forward in its own column, so there is nothing to collide with.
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

### 1-9 Wake-up call (built)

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
- **Engine:** staggered boot (built: `boot` per test, roadmap item 5). Sequence goals exist.
- **Difficulty 4.** Beginner 90 min, experienced 30 min.

---

### 1-10 The show must go on (built)

- **Status (2026-12-16): built** as `src/levels/act1/the_show_must_go_on.json`, the 10th Act 1 level in the final numbering (`order: 10`, shown as 1-10), with starter, reference and four decoys. Still marked draft. The design below held up in the real engine; what was added or changed, all measured:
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
  - *Optimisation (energy):* closing ranks moves up to ten drones to fix one hole. Sending a spare straight to the hole moves one, but the spare is out of radio range of the hole, so the news has to be relayed and two spares must not both answer: 1-5's relay plus 1-7's dibs. Two very different solutions, one short and wasteful, one long and frugal. *Ticks:* recovery time is the whole score, since the failures are triggered by the photographs. *Code size:* the chain version is the short one.
- **Engine:** level-caused failures (built: roadmap item 6) and `neighbors()` listing only live drones (built: item 7). Sequence goals exist.
- **Difficulty 4.** Beginner 90 min, experienced 30 min.

---

### 1-11 Encore (built, act finale)

- **Status (2026-12-16):** built as `src/levels/act1/encore.json`, the 11th and last Act 1 level in the final numbering (`order: 11`, shown as 1-11). Picture, staging area, comm range and the intended solution are as below. The tests, measured numbers and decoys are under "Built" at the end of this section. Still marked draft.
- **Client:** Lumen & Daughters.
- **Briefing draft:** New Year's Eve, the whole town on the quay, and Lumen & Daughters want a clock face over the water at midnight. They have sent the picture. Only the picture. No pad order, no slots, no list of who goes where; and the crew, who have started celebrating early, have left the drones in a heap in the staging area. Twelve drones, twelve pixels. Sort it out among yourselves.
- **Lesson:** agreement by shared knowledge. If every drone gossips what it knows until all of them hold the same list of who is where, then all of them, running the same code on the same list, compute the same assignment. No negotiation is needed.
- **Newly introduced:** nothing new in the API or limits. The `plan()` knob reaches "only the picture", and step 3 randomness returns in two dimensions. This is the exam for the act.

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
   0 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5      16 x 12; O = clock face; staging area is x 2..13, y 0..2;
                                        rows 3 and 4 are free for travelling
```

- **Drones:** 12. **Plan:** the twelve pixels with colours, in no useful order. **Goal:** the clock face, any drone any pixel, held 10 ticks. **Tests:** six random stagings (always comm-connected), including a tight heap, a long thin line and two clumps joined by one drone.
- **Limits:** comm range 3; broadcast defaults (a 12-entry roster of small numbers is about 40 bytes); time limit 400.
- **Solutions:**
  - *Intended:*
    1. **Gossip (ticks 1 to 13).** Each drone broadcasts a roster: for every id it has heard of, that drone's starting cell packed as `x + 16 * y`. It merges in every neighbour's roster each tick. The swarm is connected and has at most 12 members, so after 12 ticks every roster is complete and identical. The drones know there are 12 of them because the picture has 12 pixels.
    2. **Compute.** Sort the roster by starting row, front row first, then by x: that is the launch order. Sort the pixels farthest first, then by x. The *k*-th drone takes the *k*-th pixel. Every drone runs this on the same data and gets the same answer.
    3. **Fly, in turn.** The *k*-th drone, counting from 0, leaves at tick `13 + k * GAP`: forward to travel row 3, along it to the pixel's column, forward into the pixel.
    This is safe by construction: front-row drones leave first, so the column above a waiting drone is already clear; far pixels fill first, so the column below a pixel is clear when its drone arrives; and with a `GAP` of about 20, one drone is in the air at a time. Around 250 ticks.
  - *Naive failure 1:* 1-4's rank ("count the drones to my left"). At range 3 in a heap, different drones see different crowds, two of them compute the same rank and they meet at the same pixel.
  - *Naive failure 2:* "fly to the nearest empty pixel" with 1-7's reservation. It is collision-free but two drones can end up waiting for each other around a filled pixel, or one arrives at a ring that has closed around its target. The picture finishes with one hole and one drone circling. (This one should be confirmed in the real engine before it is promised in a hint.)
  - *Optimisation (ticks):* the reference is deliberately slow, and the ticks histogram is the heart of this level. Launch each staging row as a wave; within a wave, match drones to pixels in left-to-right order so slides on the travel row never cross; use row 3 eastbound and row 4 westbound; shrink the gossip phase to the swarm's actual diameter by flooding a hop count. An expert solution might get under 60 ticks (a guess). *Energy:* choose the assignment that minimises total distance, which every drone can compute once the roster is shared. *Code size:* the fight is over the two sorts and the roster merge.
- **Engine:** existing.
- **Difficulty 5.** Beginner 2 to 3 hours, experienced 45 min.
- **Built (2026-12-16):**
  - *Colours:* the 12 o'clock pair is red, the 3, 6 and 9 o'clock pairs gold, the four diagonals ice blue. `plan()` lists the twelve pixels shuffled (sorted neither by x nor by y).
  - *Tests:* six stagings, all comm-connected at range 3 and inside x 2..13, y 0..2: 1 "a heap" (`random_in_zone` over the whole staging area, `connected`, seed 1); 2 "a tight heap" (a 5 x 3 zone, x 6..10); 3 "a long thin line" (fixed: one drone per column, stepping up a row every four columns, ids shuffled); 4 "two clumps joined by one drone" (fixed: six drones at x 2..4, five at x 10..13, and one at (7, 1), the only link); 5 "another heap" (whole area, seed 5); 6 "a low, wide heap" (rows 0 and 1 only, seed 6). The widest of them is 4 hops across, so the reference's 12 ticks of gossip is generous: that slack is part of the ticks histogram.
  - *Starter:* Head count's rank (count the drones on my left) in place of the match, with the three phases as comments and TODOs, the roster array already declared (own entry filled in) and a `flyTo(p)` helper for the row-3 route. It crashes on tick 2 or 3 in every test. Four nudges: the whole approach in words, then the gossip code, the match code, and the launch timing.
  - *Reference* (`solutions/encore.js`, as in "Intended" with `GAP = 20`): goal at ticks 247, 249, 250, 251, 251 and 250; scores 367 tokens, 251 ticks, energy 1,548. The longest flight is 16 moves.
  - *Time limit:* 400, as planned. Every decoy crashes long before it, so the limit only stops very slow turn-taking: with 12 ticks of gossip, a gap of up to 33 ticks still passes (measured: 394 ticks at worst), and 34 misses it. The tightest safe gap, 17, finishes in 218.
  - *Decoys* (all crash): `crash-count-the-crowd` (naive failure 1; every test, tick 2 or 3); `crash-everyone-at-once` (right roster and match, no turns: they meet on the travel row at tick 14 or 15); `crash-launch-in-id-order` (turns by id, not front row first: flies into a drone still waiting in front of it; tests 1, 2, 4 and 6, while 3 and 5 happen to pass); `crash-pixels-in-plan-order` (the near pixel of a column fills first and blocks the far one: every test, around tick 100); `crash-take-turns-by-id` (Crossing paths' answer, `plan()[id()]` at `id() * GAP`: every test); `crash-short-gossip` (three ticks of gossip, matching the drones it has heard of: every test but the tight heap, whose diameter is 2).
  - *Not built:* naive failure 2 (nearest empty pixel with 1-7's reservation) was not implemented or confirmed in the engine, so no hint promises it.

---

### Act 1: what was left out, and why

- **`sense()`** is not needed while the sky is empty and the field size is in the plan. It arrives with walls, in 2-1.
- **8-way moves** would change every ticks histogram in the act and add crossing rules on top of the lessons. They arrive with Act 3's quadcopters (see open question 4).
- **`swarm.join`/`leave`** would be natural sugar for "performer" and "spare" in 1-10, but that level already has its new idea. It arrives in 2-5.
- **Clock sync** is not a level of its own; it is the optimisation path of 1-9.

---

## 3. Act 2: Warehouse (outline)

**Carried library (shelved 2026-12-18):** a lib tab that travels between levels was designed and shelved for Act 1; reconsider it here, with program groups. See `docs/lib-design.md`.

**Chassis:** wheeled lifters on the same grid, 4-way. Three rules make the act:

1. **Under and around.** An unladen robot may drive *under* a shelf. A robot carrying a shelf may not enter a cell that holds another shelf. So the way in and the way out are different routes.
2. **Wrecks stay.** A robot that dies from a level cause (empty battery, breakdown) stays in its cell as an obstacle, visible to `sense()` and not to `neighbors()`.
3. **The job never ends.** Goals are "deliver K within T ticks", and the new histogram is throughput (deliveries per 100 ticks). A gridlocked warehouse doesn't crash; it just stops, which is a new and very recognisable way to fail.

The client for the act is Brickyard Fulfilment, whose briefings are written by an operations manager with a dashboard.

Legend: `#` wall, `S` shelf, `P` packing station, `C` charger, `r` robot, `=` conveyor, `x` pallet or wreck.

### 2-1 Night shift
- **Lesson:** `sense()`: the floor is not in the plan. Look at what is physically next to you before you move.
- **New:** `sense()` (walls, shelves, pallets, map edge within sensor range 2); the ground chassis. Randomness step 3: pallets are left in different places in each test.
- **Goal:** four robots drive from the dock to their charging bays, each along its own aisle.
- **Core puzzle:** each aisle is two cells wide with pallets left in it. The robot has to go around what it finds. Robots never share an aisle, so the only new thing is sensing. The aha is that `neighbors()` never showed walls.
- **Sandbox follow-up:** when `sense()` ships, switch the Walls sandbox scene (`scripts/walls.js`) from reading the walls out of `plan()` to finding the gap by sensing. It reads the map today only because Act 1 has no sensing. (Decided 2026-12-16.)
```
# # # # # # # # # # # # #
# C . . # C . . # C . . #
# . x . # . . . # . . x #
# . . . # . x . # . . . #
# . . x # . . . # x . . #
# r . . # r . . # r . . #
# # # # # # # # # # # # #
```
- **Features:** NEW ground chassis, `sense()`, wrecks.

### 2-2 Pick and place
- **Lesson:** `lift()` and `drop()`, and the under/around rule: empty, you cut straight through the stacks; loaded, you need the aisles.
- **New:** `lift`, `drop`, shelves, stations. One fixed test (a new verb gets a calm level).
- **Goal:** bring four named shelves to the packing station and put each one back where it came from.
- **Core puzzle:** the plan lists shelf-to-robot jobs. The short way in goes under the stack; the same way out is a crash into the neighbouring shelf. The player writes two route rules and switches on "am I carrying?".
```
# # # # # # # # # # # #
# . . . . . . . . . . #
# . S S . S S . S S . #
# . S S . S S . S S . #
# . . . . . . . . . . #
# r r r r . . . . P P #
# # # # # # # # # # # #
```
- **Features:** NEW shelves and carrying, delivery goals.

### 2-3 Rush hour
- **Lesson:** rules of the road. In a one-cell aisle two robots facing each other can't pass, and neither can know the other will back up. Make every aisle one-way and the problem disappears: a convention beats a negotiation.
- **New:** the throughput goal and histogram; gridlock as a failure ("no delivery for 60 ticks" ends the run with a gridlock report that highlights the cycle of robots waiting on each other).
- **Goal:** 20 deliveries in 400 ticks with six robots.
- **Core puzzle:** the natural code (shortest path to the shelf, 1-7's reservation at each step) is perfectly safe and locks solid within 50 ticks. The fix is a loop: odd aisles northbound, even aisles southbound, clockwise round the outside. The histogram fight is then about how many robots the loop can carry.
```
# # # # # # # # # # # # #
# . . . . . . . . . . . #
# . S . S . S . S . S . #
# . S . S . S . S . S . #
# . S . S . S . S . S . #
# . . . . . . . . . . . #
# r r r r r r . . P P P #
# # # # # # # # # # # # #
```
- **Features:** NEW throughput goal and metric, gridlock detection and report.

### 2-4 The board
- **Lesson:** task allocation with `stigmergy`. Orders arrive over time; every order must be fetched exactly once. The shared board is only eventually consistent, so two robots *will* claim the same order, and the code has to notice and let one stand down.
- **New:** `stigmergy.put/get`; **fixtures that transmit** (the station announces orders to robots in range). Randomness step 4a: order timing and order mix differ between tests.
- **Goal:** fulfil 16 orders; a shelf delivered twice counts as a wasted trip, not a delivery.
- **Core puzzle:** only robots near the station hear an order. They write it on the board; the board spreads hop by hop; a robot in the far stacks claims it with its id; two far-apart robots claim at once and each sees its own claim first. The rule "lowest id keeps it, the other re-reads the board" resolves it. The energy histogram punishes every duplicated trip.
```
# # # # # # # # # # # # # #
# . . . . . . . . . . . . #
# . S S S . S S S . S S . #
# . S S S . S S S . S S . #
# . . . . . . . . . . . . #
# . S S S . S S S . S S . #
# . . . r . . r . . r . P #      P announces: "order 7: shelf (6, 3)"
# # # # # # # # # # # # # #
```
- **Features:** NEW `stigmergy`, transmitting fixtures, order stream in tests.

### 2-5 Bucket brigade
- **Lesson:** roles inside one program with `swarm.join`/`leave`. A long warehouse works best when some robots shuttle along the highway and others work the stacks, handing shelves over at transfer cells. Who does which must adapt as the orders shift.
- **New:** `swarm.join/leave/in_group`, with group membership visible in `neighbors()`.
- **Goal:** 24 deliveries in 500 ticks; the tests differ in where demand sits (near stacks, far stacks, or moving from one to the other halfway through).
- **Core puzzle:** everyone-does-everything jams the highway. A fixed split by id works for one test and starves in the next. The aha is a local rule for changing role: "if I've waited at the transfer cell too long and I can see three other runners, become a picker."
```
# # # # # # # # # # # # # # # # # #
# S S . S S . S S . S S . S S . . #
# S S . S S . S S . S S . S S . . #
# . . t . . t . . t . . t . . . . #      t = transfer cell
# . . . . . . . . . . . . . . . P #      the highway
# r r r r r r r r . . . . . . . P #
# # # # # # # # # # # # # # # # # #
```
- **Features:** NEW `swarm` API.

### 2-6 Low battery
- **Lesson:** a resource with a cliff. A robot that runs flat becomes a wreck in an aisle for the rest of the run. Go and charge before you must, and don't all go at once.
- **New:** the limit **battery** (`battery()`, a cost per move and per lift, chargers). Randomness step 3: starting charge differs per robot and per test.
- **Goal:** 30 deliveries in 800 ticks, long enough that every robot must charge at least twice.
- **Core puzzle:** two chargers, eight robots. "Charge below 20%" sends the whole fleet to the chargers together; the queue blocks the main aisle and the last robots in it die there. The fixes are staggered thresholds (by id, or by what the charger's queue looks like) and working out the distance home. One wreck in the wrong aisle turns the rest of the run into 2-3 again.
```
# # # # # # # # # # # # #
# C . . . . . . . . . . #
# C . S S . S S . S S . #
# . . S S . S S . S S . #
# . . . . . . . . . . . #
# r r r r r r r r . . P #
# # # # # # # # # # # # #
```
- **Features:** NEW battery model, chargers, death by empty battery.

### 2-7 Two uniforms
- **Lesson:** program groups. Two different scripts, written by the player, that have to agree on a protocol: a contract between programs instead of a rule shared by clones.
- **New:** **program groups** (two editor tabs, each assigned to a group of robots before the run); conveyors and chutes as fixtures.
- **Goal:** lifters bring shelves to an induction point; totes ride a conveyor; three small sorter robots standing by the belt push each tote into the chute for its colour. 30 correctly sorted totes.
- **Core puzzle:** a sorter can't see what is coming far enough ahead to react (sensor range 2, belt speed one cell per tick). The lifter that loaded the tote knows its colour. The player designs the message: what the lifters say, when, and how it gets down the belt to the right sorter in time. The first attempt usually sorts the previous tote's colour.
```
# # # # # # # # # # # # # # #
# S S . S S . . . . . . . . #
# S S . S S . . 1 . 2 . 3 . #      1 2 3 = chutes
# . . . . . . . s . s . s . #      s = sorter robots (second program)
# r r r . . I = = = = = = = #      I = induction; = belt, moving right
# # # # # # # # # # # # # # #
```
- **Features:** NEW program groups (engine and editor), conveyors, chutes, tote colours.

### 2-8 Peak season (act finale)
- **Lesson:** thinking has a price. On a large floor with random breakdowns, a robot that plans a full route every tick runs out of CPU and falls behind. Cheap local rules win, or planning shared across the swarm.
- **New:** the limit **CPU budget** as a puzzle (a small per-tick budget in "think slower" mode: an over-budget `step()` carries on next tick and the robot stands still meanwhile). Randomness step 4b: robots break down at seeded times and leave wrecks.
- **Goal:** 60 deliveries in 1,200 ticks with twelve robots on a 24 x 16 floor.
- **Core puzzle:** a breadth-first search per tick is the obvious way round a wreck, and it costs four ticks of thought per move. The intended idea is a flow field: robots that are already at the station flood "distance to station" outward through `stigmergy`, and everyone else just steps downhill. A wreck is a robot that stopped relaying; the field heals around it. It is 1-10's lesson returning as infrastructure.
```
(24 x 16: the 2-5 layout doubled, two stations, two chargers, wrecks appearing over time)
```
- **Features:** per-level CPU budget in yield mode (the VM supports it; it needs a level setting and UI), scheduled breakdowns (reuses 1-10's failures, plus wrecks).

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
- **The player can read the enemy's code** from 3-2 onwards, in a read-only "captured firmware" tab. The puzzles are about exploiting a known, deterministic program: its blind arc, its timer, its tie-break. This is the same skill 1-7 planted ("you can predict a robot that runs code you can read").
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

### 3-2 Captured firmware
- **Lesson:** read their code. The guards patrol, and their script is in the next tab. It goes to investigate the brightest thing it can see.
- **New:** the enemy program group with visible source; `tag()`; flags (picked up by flying onto them, carried, dropped on death).
- **Goal:** bring their flag home. Losing drones is allowed; losing the flag carrier is survivable only if someone else picks it up.
- **Core puzzle:** a decoy. One drone lights up at the far side of the yard; the firmware says every guard within radio range of the first sighting will come. The rest go dark through the gap. The histograms then ask how few drones the trick needs and how little the decoy has to burn.
```
# # # # # # # # # # # # # # #
# H . . # . . . . . # . . . #
# H d . . . G> . . . . . F . #
# H d . # . . . . . # . G< . #
# H d . # : : . . : # . . . #
# # # # # # # # # # # # # # #
```
- **Features:** NEW enemy program group, source viewer, `tag()`, flags and carrying.

### 3-3 Radio silence
- **Lesson:** talking has a cost. Listening posts fix the position of any drone that broadcasts within their range and send the guards there. Coordinate without the radio: by timing, by position, or by blinking an LED where only your own side has line of sight.
- **New:** the limit **overheard radio** (a `broadcast` inside a post's range is a sighting). Light as a signal: `sense()` reports `lit` and colour for friendly robots too.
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
- **Core puzzle:** sentries that all chase the first raider they see lose to the decoy the player invented two levels ago. The fix is a rule for who responds (the nearest, by a 1-7 style claim) and who holds.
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

Every NEW feature the plan needs, in the order the levels need it. Size: S is a day or two, M is about a week, L is several weeks. Levels 1-1, 1-3, 1-4, 1-5, 1-7 and 1-11 need nothing new, so six of the ten Act 1 levels can be built today.

### For Act 1

| # | Feature | First needed | Spec | Size |
|---|---|---|---|---|
| 1 | ~~Decoy solutions in content tests~~ **Done (2026-12-15)** | all | Decoys live at `src/levels/decoys/<levelId>/<name>.js` (first line `// decoy: <reason>`); `test/levels/decoys.test.ts` asserts the reference passes every test and each decoy fails at least one, and a `crash-` decoy ends the run (collision, error or memory) on at least one. Every level needs a decoy. Test-only; nothing is bundled. | S |
| 2 | ~~Errors end the run~~ **Done (2026-12-15)** | 1-4 | A runtime error or memory death ends the run as a crash (reason `error` or `memory`) with the crash toast naming the drone and line; `onError` defaults to `"end"`. Level-caused deaths have a hook (`DeathCause`), not built. The decoys in 1-4 and 1-8 rely on it. | S |
| 3 | ~~Assigned picture cells~~ **Done (2026-12-15)** | 1-2 | Optional `drone: id` on a picture cell; the cell counts only when that drone fills it. Each drone id has a fixed toy animal, shown on the drone and on its assigned tile (the ghost); goal progress says "(6, 6) wants the duck (drone 0)". | S |
| 4 | ~~Per-test overrides~~ **Done (2026-12-16)** | 1-8 | A test may replace `droneCount`, `goal` and `plan` as well as `spawn`, `seed` and `boot` (`applyTestCase` in `src/engine/testcase.ts`). The level file validator normalises each test's own config and places its spawn, naming the test in any error; a test with its own drone count needs its own spawn (and boot list). The live view's pad and Plan tab follow the shown test; the Drones score is the largest test's count; the Brief says "7 to 13 drones (it varies by test)". The broadcast limits were already level options (`comm.maxKeys`, `comm.maxValueBytes`, defaults 16 and 256); a level that sets its own shows them in the Brief's technical line, and the refusal names the limit. | S |
| 5 | ~~Staggered boot~~ **Done (2026-12-16)** | 1-9 | `boot: [tick per drone]` in the level config, replaced per test like `spawn` (by id; with a fixed spawn, entry *i* is the drone on `spawn.cells[i]`). Before its boot tick a drone runs no code (neither its top level nor `step()`), sends nothing, stays dark, occupies its cell, and is listed in `neighbors()` with empty `data` (no `booting` flag: "radio on, brain off" is just silence). Its top-level code runs at its boot tick, just before its first `step()`, and is debuggable there like the setup phase (a pause with `booting: true`); an error in it ends the run like any runtime error. The inspector shows "booting" and the boot tick; both renderers draw it powered down. | S-M |
| 6 | ~~Level-caused failures~~ **Done (2026-12-16)** | 1-10 | `failures` in the level config, replaced per test like `boot`. Each failure happens at a `tick`, or `delay` ticks after checkpoint `afterCheckpoint`, and takes drones by id (`drones`), whoever is in some `cells` then, or `randomLit` live lit drones drawn from the test seed (and the failure's index, so reruns and rewinds draw the same); an optional `cause` is the story's word for it. It happens at the start of its tick, before any drone runs, through `World.kill(..., "level")`: the drone vanishes (no wreck, no cell, no radio, out of `neighbors()`), the run continues, and nothing reaches the crash report. Kept apart from booting. Snapshots carry `lost` per drone and the `failures` so far; the Drone tab says "LOST: battery failure at tick 20 ... (not your code)"; the timeline gets a notch per failure and the status bar a "3 lost" pill; Results and verify reasons count the lost drones; the 2D view fades the drone out with a small spark, the 3D view shrinks it with a ring of sparks (700 ms, only when seen happening, not after a rewind). Validation names the field. Tests: `test/integration/failures.test.ts`. | M |
| 7 | ~~`neighbors()` lists only live robots~~ **Done (2026-12-16)** | 1-10 | Fried, memory-dead and lost drones are not listed (and say nothing). Booting drones are still listed, with empty `data`. Goal predicates already ignored dead drones. | S |
| 7a | ~~Per-level API gating~~ **Done (2026-12-18)** | all | `api` in the level config: the game built-ins the level's robots have (`src/engine/api.ts` `GAME_API`), validated with field-named errors; omitted means all of them (the sandbox). Naming a missing one anywhere, `typeof` included, is a load error in the level's words: "`random()` isn't available yet: it arrives in 1-7 Dibs" for the Act 1 arrivals (`API_ARRIVES`), else "`lift()` isn't available here: these drones don't have it"; the name stays reserved. The editor's completion and hover and the Brief's reference hide what the level lacks. Every Act 1 level lists its API as in section 1.4; `test/levels/api.test.ts` checks that each level's reference, starter and decoys load with it and that the lists match the plan. Act 2 adds `sense`, `lift`, `drop` and the rest to `GAME_API` and lists them per level. | S |

### For Act 2

| # | Feature | First needed | Spec | Size |
|---|---|---|---|---|
| 8 | Ground chassis and wrecks | 2-1 | A chassis field per level. Ground robots that die from a level cause stay as obstacle cells. | M |
| 9 | `sense()` | 2-1 | Returns `{kind, dx, dy}` for walls, shelves, wrecks, fixtures and the map edge within sensor range (at least 2, Chebyshev). Level validation checks sensor range against the avoidability rule. | M |
| 10 | Shelves, `lift()`, `drop()` | 2-2 | Shelves are movable objects, one per cell. Unladen robots pass under; a laden robot entering a shelf cell crashes. `lift()` under a shelf attaches it; `drop()` sets it down. | M |
| 11 | Stations and delivery goals | 2-2 | Station fixtures; a `deliver` predicate (named shelves, or a count); the throughput metric and histogram. | M |
| 12 | Gridlock detection | 2-3 | A lose condition "no delivery for N ticks", with a report that finds and highlights the cycle of robots waiting on each other. | S-M |
| 13 | Transmitting fixtures and order streams | 2-4 | A fixture appears in `neighbors()` with `kind = "station"` and `data` set by a per-test script of timed messages. | M |
| 14 | `stigmergy` | 2-4 | Per-robot key-value store with version stamps, merged with neighbours each tick (highest version wins, ties by id). Counted against a size limit. | M |
| 15 | `swarm` API | 2-5 | `join`, `leave`, `in_group`; a robot's groups appear in its `neighbors()` entry. | S |
| 16 | Battery | 2-6 | A charge per robot, costs per move, lift and tick, charger fixtures, death at zero (a level cause, leaves a wreck). `battery()` exists in the API list. | M |
| 17 | Program groups | 2-7 | Several scripts per level, each bound to a group of robots; editor tabs; code size summed across scripts; progress storage per script. The largest single item before Act 3. | L |
| 18 | Conveyors and chutes | 2-7 | Belt cells move the object on them one cell per tick, after robot moves resolve. Chutes consume objects and count them by colour. | M |
| 19 | CPU budget as a level limit | 2-8 | The yield mode exists in the VM. Needs: a per-level setting, a visible "thinking" state in the view, and the budget shown in the inspector. | S |

### For Act 3

| # | Feature | First needed | Spec | Size |
|---|---|---|---|---|
| 20 | 8-way moves | 3-1 | Diagonal moves; two diagonals crossing in the middle of a 2 x 2 block is a crash; cutting a wall corner is a crash. The engine rejects `"8way"` today. | M |
| 21 | Facing, cones, line of sight | 3-1 | As specified in 4.1. Includes shadow cells, the three visibility tiers, robots in `sense()`, and the cone overlay. | L |
| 22 | Enemy program group | 3-2 | Level-supplied JS for a second team; teams in `neighbors()` and `sense()`; `tag()`; a read-only source tab. Builds on 17. | M |
| 23 | Flags | 3-2 | Pick up by entering the cell, carried, dropped where the carrier dies, scored on reaching home. | S |
| 24 | Listening posts and light signals | 3-3 | A broadcast inside a post's range creates a sighting for the enemy team. `sense()` reports friendly LEDs. | S |
| 25 | Player placement | 3-4 | `player_placed` spawn mode: zones, a placement step in the UI before the run, placements stored with the solution, robots used as a score. | M |
| 26 | Latency and packet loss | 3-5 | `comm.latency` of any positive integer (a message queue per robot); `comm.loss` as a seeded probability per message. | S-M |
| 27 | Symmetric match | 3-6 | Win and lose by flag, results across enemy scripts, a match histogram. | M |
| 28 | Altitude layers (optional) | after 3-6 | A few z layers: high is visible to everyone and clears walls; low uses cover. Only if Act 3 play tests ask for it. | L |

**What to build first:** items 1 to 3 (decoy tests, errors end the run, assigned picture cells) are all small and unlock seven of ten Act 1 levels, including the fix for 1-2. They are done. Then 4 and 5 for 1-8 and 1-9, then 6 and 7 for 1-10. The whole of Act 1 costs roughly one M and five S. The first large item is `sense()` with the ground chassis, at the start of Act 2.

---

## 6. Open questions for the designer

Each has a suggested default; the plan above assumes the defaults.

**Designer review (2026-12-15):** the level progression is accepted. Question 4 is decided: 8-way moves arrive in Act 3 (3-1). Question 1 is decided: **fixed pixels** (binding assignment). The designer's framing: each drone carries something distinct, such as a toy animal harnessed on top or its own fixed colour, so it is visibly obvious which drone belongs on which pixel, and the rule reads as part of the fiction rather than an arbitrary constraint. Decided detail: `plan()` stays keyed by drone id (id to position); the goal enforces that mapping; animals are purely cosmetic, a fixed animal per id shown on the drone and on its target tile. A plan keyed by animal (identity separate from id, e.g. drones swapping toys) is kept as a possible later level idea. The rest are still open and get re-explained more simply.

1. **How should 1-2 force "take turns"?** Binding assignment (lanterns; a small goal feature) or an archway that every drone must queue through (no engine work, different picture). *Default: lanterns.* The existing level, plan and reference survive unchanged, and "this file is final" is a good joke to keep.
2. **Is a time limit an acceptable way to force a lesson?** 1-7 (curfew) and 1-9 (licence) rule out the slow-but-safe solution only through `maxTicks`. That is honest in the fiction, but it means a number in a JSON file carries the lesson, and it has to be tuned against real solutions. The alternative for 1-9 is an external cue that only some drones can hear (a transmitting fixture, roadmap item 13, pulled forward), which forces relaying with no time limit but changes the lesson from "agree" to "pass it on". *Default: time limits, tuned so the reference finishes with at least 25% to spare.*
3. **What is a booting drone to its neighbours?** Listed in `neighbors()` with empty data (proposed: simple, and the current 1-9 reference passes as it stands), or absent until it boots (purer, but then "everyone" can only be known by counting against the plan, which makes 1-9 noticeably harder). *Default: listed, with `booting = true`.*
4. **When do 8-way moves arrive?** In Act 1 they would redraw every ticks histogram and add crossing rules to levels that are about something else. *Default: Act 3, level 3-1, where diagonals matter because vision is Chebyshev.* The warehouse stays 4-way, which suits wheeled robots in aisles.
5. **Should the Drones histogram mean anything in Act 1?** Today it is the level's fixed count, so it is one bar in every level. Option: count only drones that ever moved or lit, and let a level supply more drones than pixels (as 1-10 does). It then becomes meaningful in 1-10 (how few spares did you need?) and wherever placement exists. *Default: leave it fixed in Act 1, hide the histogram on levels where it can't vary, and make it real in Act 2 (fleet size as a choice) and 3-4 (placed sentries).*
6. **Is ten the right length for Act 1?** If it must be shorter, 1-3 can merge into 1-4 (lose the breather) and 1-8 can move to Act 2 as a warehouse radio limit. *Default: keep ten;* 1-3 is what lets a beginner recover from 1-2.
7. **Where does `swarm.join` first appear?** It would fit 1-10 (performers and spares) as optional sugar. *Default: 2-5, where roles are the lesson.*
8. **May unladen robots drive under shelves?** It is what makes 2-2 a puzzle, and it is how real lifter robots work, but it is a second passability rule to explain and draw. *Default: yes.*
9. **Is the enemy's source visible?** Visible turns Act 3 into "exploit this program", which suits the audience. Hidden turns it into experiment and inference, which is slower and vaguer. *Default: visible from 3-2; 3-1's cameras are simple enough not to need it.*
10. **Who pays for a collision between teams?** *Default: the mover.* A player drone flying into a guard is a crash and ends the run; guards never fly into intruders, they tag. This keeps "collisions are bugs" true in Act 3.
11. **Should 1-11's hint promise that the greedy approach fails?** The gossip solution is certain to work; whether "nearest free pixel plus reservations" reliably fails on the clock-face picture was argued, not tested. *Default: build the level, run the greedy decoy, and adjust the picture (a closed ring is the point) until it fails on at least two tests.*
12. **How much starter code in the late Act 1 levels?** 1-9 to 1-11 are hard for a beginner even with helpers. *Default: starters contain movement helpers and the data lookups, never the protocol; hints unlock one at a time after failed submits.*
