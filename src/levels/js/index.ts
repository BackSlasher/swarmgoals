// JS starters for the drone JS subset spike (docs/jsvm-spike.md): the same
// levels, with starter code in JavaScript and 0-based ids. Keyed by level id.
// Only the levels ported so far (1-1, 1-2) have one.

const files = import.meta.glob<string>("./starter/*.js", { eager: true, query: "?raw", import: "default" });

const byFile: Record<string, string> = {};
for (const [path, src] of Object.entries(files)) byFile[path.slice(path.lastIndexOf("/") + 1)] = src;

/** The JS starter of a level (by its Lua starter's file name), or undefined if not ported. */
export function jsStarterFor(luaStarter: string): string | undefined {
  return byFile[luaStarter.replace(/\.lua$/, ".js")];
}
