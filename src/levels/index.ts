// Level registry: every JSON file under src/levels/act*/ with its starter code
// (JavaScript, src/levels/starter/*.js), sorted by act and order. Bundled by Vite (import.meta.glob), also in Vitest.

import { type Level, resolveLevel } from "./schema";

const files = import.meta.glob<unknown>("./act*/*.json", { eager: true, import: "default" });
const starterFiles = import.meta.glob<string>("./starter/*.js", { eager: true, query: "?raw", import: "default" });

const starters: Record<string, string> = {};
for (const [path, src] of Object.entries(starterFiles)) starters[path.slice(path.lastIndexOf("/") + 1)] = src;

function load(): Level[] {
  const levels = Object.entries(files).map(([path, json]) => resolveLevel(json, path.slice(2), starters));
  levels.sort((a, b) => a.act - b.act || a.order - b.order);
  const ids = new Set<string>();
  for (const l of levels) {
    if (ids.has(l.id)) throw new Error(`duplicate level id ${l.id}`);
    ids.add(l.id);
  }
  return levels;
}

export const LEVELS: readonly Level[] = load();

export function levelById(id: string): Level | undefined {
  return LEVELS.find((l) => l.id === id);
}

export type { Level } from "./schema";
