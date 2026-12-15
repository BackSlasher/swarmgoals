// The player's code and breakpoints, per level id ("sandbox" for the M1 demos
// without one). Keys: "swarmgoals:code:<levelId>", "swarmgoals:breakpoints:<levelId>".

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

  loadBreakpoints(levelId: string): number[] {
    const v = this.store.get(CodeStore.key("breakpoints", levelId));
    return Array.isArray(v) ? v.filter((n): n is number => Number.isInteger(n) && n > 0) : [];
  }

  saveBreakpoints(levelId: string, lines: number[]): void {
    this.store.set(CodeStore.key("breakpoints", levelId), lines);
  }
}
