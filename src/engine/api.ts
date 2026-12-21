// Per-level API gating: which game built-ins a level's robots have
// (LevelConfig.api). Language built-ins (Math, Object, Array, Number, String,
// JSON, parseInt, parseFloat, same, assert) are never gated. A script that names a game
// built-in its level lacks doesn't load: the compiler (src/jsvm/compile.ts)
// rejects it with apiMissingMessage(). The editor's completion, hover and the
// Brief's reference hide what the level lacks.

/** Every game built-in, in the order the reference lists them. Must match the
 *  host natives of src/jsvm/builtins.ts (a test checks). */
export const GAME_API = ["id", "pos", "move", "stop", "neighbors", "sense", "route", "lift", "drop", "carrying", "broadcast", "light", "status", "log", "plan", "random"] as const;

export type GameApi = (typeof GAME_API)[number];

const GAME_API_SET: ReadonlySet<string> = new Set(GAME_API);

export function isGameApi(name: string): name is GameApi {
  return GAME_API_SET.has(name);
}

/** The built-ins that arrive after 1-1, with the level that introduces each
 *  (docs/levels-plan.md section 1.4). Once introduced an API stays: later levels
 *  that lack it would need their own reason, and get the generic one. */
export const API_ARRIVES: Readonly<Partial<Record<GameApi, string>>> = {
  neighbors: "1-4 Head count",
  broadcast: "1-5 Count off",
  random: "1-7 Right of way",
  route: "1-12 Musical chairs",
  sense: "2-1 Night shift",
  lift: "2-2 Pick and place",
  drop: "2-2 Pick and place",
  carrying: "2-2 Pick and place",
};

/** Why `name` (a game built-in) isn't there, in the game's words: "it arrives in 1-7 Right of way". */
export function apiMissingReason(name: string): string {
  const at = API_ARRIVES[name as GameApi];
  return at ? `it arrives in ${at}` : "these drones don't have it";
}

/** The load error for naming a game built-in the level lacks. */
export function apiMissingMessage(name: string): string {
  const at = API_ARRIVES[name as GameApi];
  return at ? `\`${name}()\` isn't available yet: it arrives in ${at}` : `\`${name}()\` isn't available here: these drones don't have it`;
}

/** Validate LevelConfig.api; returns an error message naming the field, or null. */
export function apiConfigError(api: unknown): string | null {
  if (!Array.isArray(api)) return `api must be an array of built-in names, such as ["id", "pos", "move"]`;
  const seen = new Set<string>();
  for (const [i, n] of api.entries()) {
    if (typeof n !== "string" || !isGameApi(n)) return `api[${i}]: ${JSON.stringify(n)} is not a game built-in (one of ${GAME_API.join(", ")})`;
    if (seen.has(n)) return `api[${i}]: "${n}" is listed twice`;
    seen.add(n);
  }
  return null;
}
