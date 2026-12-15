// Per-level code (and breakpoints) saved in localStorage.
// Keys: "swarmgoals:code:<levelId>" and "swarmgoals:breakpoints:<levelId>".
// Levels without an id use "sandbox".

export const SANDBOX_LEVEL_ID = "sandbox";

const codeKey = (levelId: string) => `swarmgoals:code:${levelId || SANDBOX_LEVEL_ID}`;
const bpKey = (levelId: string) => `swarmgoals:breakpoints:${levelId || SANDBOX_LEVEL_ID}`;

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null; // e.g. disabled by privacy settings
  }
}

export function loadCode(levelId: string): string | null {
  return storage()?.getItem(codeKey(levelId)) ?? null;
}

export function saveCode(levelId: string, code: string): void {
  try {
    storage()?.setItem(codeKey(levelId), code);
  } catch {
    // quota exceeded: keep working without persistence
  }
}

export function clearCode(levelId: string): void {
  storage()?.removeItem(codeKey(levelId));
}

export function loadBreakpoints(levelId: string): number[] {
  try {
    const v = JSON.parse(storage()?.getItem(bpKey(levelId)) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((n): n is number => Number.isInteger(n) && n > 0) : [];
  } catch {
    return [];
  }
}

export function saveBreakpoints(levelId: string, lines: number[]): void {
  try {
    storage()?.setItem(bpKey(levelId), JSON.stringify(lines));
  } catch {
    // ignore
  }
}
