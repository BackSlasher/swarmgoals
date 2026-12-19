# SwarmGoals

A drone programming game. You write one JavaScript program; every drone in the swarm runs it. Drones see only their neighbours, talk over a short-range radio, and have to cooperate to draw pictures, run a warehouse, and (eventually) capture a flag.

Play it: https://backslasher.github.io/swarmgoals/

## Status

| Act | Theme | State |
|---|---|---|
| 1 | Light shows | 13 levels built and playable (content still marked draft) |
| 2 | Warehouse | 2 of 9 levels built (2-1 Night shift, 2-2 Pick and place); the rest are designed, not built |
| 3 | Capture the flag | Outline only, nothing built |

**Spoiler warning:** the design docs describe every level's intended solution.

## Where the plans live

- [`docs/levels-plan.md`](docs/levels-plan.md) is the main plan:
  - §2 Act 1, §3 Act 2, §4 Act 3: every level's lesson, map, tests and decoys (built levels are marked "built" or "done");
  - §5 the engine feature roadmap: each feature with its state (struck through or marked **Done** when built);
  - §6 open design questions and their decisions.
- [`docs/design.md`](docs/design.md): the overall design and the drone API.
- [`docs/jsvm.md`](docs/jsvm.md): the JavaScript-subset VM the drones run on.
- [`docs/lib-design.md`](docs/lib-design.md): a shelved idea (a code library that travels between levels).

## Running it

```sh
npm install
npm run dev        # local dev server
npm test           # unit, level and integration tests (vitest)
npm run build      # typecheck and production build
npm run smoke      # browser tests (Playwright, runs in podman)
```
