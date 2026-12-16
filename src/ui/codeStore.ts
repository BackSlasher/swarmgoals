// The player's code and breakpoints, per level id ("sandbox" for the M1 demos
// without one). Keys: "swarmgoals:code:<levelId>", "swarmgoals:breakpoints:<levelId>".

import { type Breakpoint, normalizeBreakpoints } from "../engine/breakpoints";
import { appStore, type JsonStore } from "../storage";

export const SANDBOX_LEVEL_ID = "sandbox";

export class CodeStore {
  constructor(private readonly store: JsonStore = appStore()) {}

  private static key(kind: "code" | "breakpoints", levelId: string): string {
    return `swarmgoals:${kind}:${levelId || SANDBOX_LEVEL_ID}`;
  }

  loadCode(levelId: string): string | null {
    const v = this.store.get(CodeStore.key("code", levelId));
    return typeof v === "string" ? v : null;
  }

  saveCode(levelId: string, code: string): void {
    this.store.set(CodeStore.key("code", levelId), code);
  }

  clearCode(levelId: string): void {
    this.store.remove(CodeStore.key("code", levelId));
  }

  /** Saved breakpoints: line numbers (all drones; the only form older saves have) and
   *  `{ line, drone }` for a breakpoint limited to one drone. */
  loadBreakpoints(levelId: string): Breakpoint[] {
    return normalizeBreakpoints(this.store.get(CodeStore.key("breakpoints", levelId)));
  }

  saveBreakpoints(levelId: string, bps: readonly Breakpoint[]): void {
    this.store.set(CodeStore.key("breakpoints", levelId), [...bps]);
  }
}
