// The player's own sandboxes. With no map editor yet, a user sandbox is a
// named copy of a premade world plus code. `baseWorld` is a premade id today;
// a map editor can later widen it to a full world config (bump the key then).
// Persisted through the JsonStore interface (src/storage.ts).

import { appStore, type JsonStore } from "../storage";

export const SANDBOXES_KEY = "swarmgoals.sandboxes.v1";

export interface UserSandbox {
  id: string;
  name: string;
  /** Premade world id (see premades.ts). */
  baseWorld: string;
  code: string;
  /** ms since the epoch. */
  createdAt: number;
}

function valid(v: unknown): v is UserSandbox {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return typeof o.id === "string" && typeof o.name === "string" && typeof o.baseWorld === "string" && typeof o.code === "string" && typeof o.createdAt === "number";
}

export class SandboxStore {
  constructor(
    private readonly store: JsonStore = appStore(),
    private readonly now: () => number = () => Date.now(),
  ) {}

  list(): UserSandbox[] {
    const raw = this.store.get(SANDBOXES_KEY);
    return Array.isArray(raw) ? raw.filter(valid) : [];
  }

  get(id: string): UserSandbox | undefined {
    return this.list().find((s) => s.id === id);
  }

  private write(list: UserSandbox[]): void {
    this.store.set(SANDBOXES_KEY, list);
  }

  private newId(list: UserSandbox[], t: number): string {
    const ids = new Set(list.map((s) => s.id));
    let id = t.toString(36);
    while (ids.has(id)) id = (++t).toString(36);
    return id;
  }

  create(name: string, baseWorld: string, code: string): UserSandbox {
    const list = this.list();
    const createdAt = this.now();
    const s: UserSandbox = { id: this.newId(list, createdAt), name: name.trim() || "Untitled", baseWorld, code, createdAt };
    list.push(s);
    this.write(list);
    return s;
  }

  rename(id: string, name: string): void {
    this.update(id, (s) => (s.name = name.trim() || s.name));
  }

  saveCode(id: string, code: string): void {
    this.update(id, (s) => (s.code = code));
  }

  duplicate(id: string): UserSandbox | undefined {
    const s = this.get(id);
    return s ? this.create(`${s.name} (copy)`, s.baseWorld, s.code) : undefined;
  }

  remove(id: string): void {
    this.write(this.list().filter((s) => s.id !== id));
  }

  private update(id: string, fn: (s: UserSandbox) => void): void {
    const list = this.list();
    const s = list.find((x) => x.id === id);
    if (!s) return;
    fn(s);
    this.write(list);
  }
}
