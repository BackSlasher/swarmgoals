// Formats DroneInspect results for the inspector panel.

import type { DroneInspect, WorldSnapshot } from "../engine/types";

export function formatInspect(d: DroneInspect | null): string {
  if (!d) return "No such drone.";
  const lines: string[] = [];
  lines.push(`drone #${d.id}  at (${d.x}, ${d.y})  ${d.alive ? "alive" : d.vmState.toUpperCase()}`);
  lines.push(`status: ${d.status || "-"}`);
  lines.push(`led:    rgb(${d.led.join(", ")})`);
  lines.push(`intent: ${d.intent.dx || d.intent.dy ? `move(${d.intent.dx}, ${d.intent.dy})` : "stay"}  vm: ${d.vmState}`);
  lines.push(`instructions last tick: ${d.instructionsLastTick}  memory: ${d.memoryUsed} B`);
  if (d.lastError) lines.push(`last error (tick ${d.lastError.tick}, ${d.lastError.kind}${d.lastError.line !== null ? `, line ${d.lastError.line}` : ""}):\n  ${d.lastError.message}`);
  lines.push("", "globals:");
  const g = Object.keys(d.globals).sort();
  if (g.length === 0) lines.push("  (none)");
  for (const k of g) lines.push(`  ${k} = ${JSON.stringify(d.globals[k])}`);
  const b = Object.keys(d.broadcasts);
  if (b.length) {
    lines.push("", "broadcasting (delivered next tick):");
    for (const k of b) lines.push(`  ${k} = ${JSON.stringify(d.broadcasts[k])}`);
  }
  if (d.events.length) {
    lines.push("", "events:");
    for (const e of d.events.slice(-8)) lines.push(`  [${e.tick}] ${e.kind}: ${e.message}`);
  }
  lines.push("", "log:");
  if (d.log.length === 0) lines.push("  (empty)");
  for (const l of d.log.slice(-20)) lines.push(`  [${l.tick}] ${l.text}`);
  return lines.join("\n");
}

export function describeOutcome(s: WorldSnapshot): { text: string; cls: string } | null {
  const o = s.outcome;
  if (!o) return null;
  if (o.kind === "goal") return { text: `Goal reached at tick ${o.tick}`, cls: "goal" };
  if (o.kind === "timeout") return { text: `Time limit reached at tick ${o.tick}`, cls: "warn" };
  const parts = o.crashes.map((c) => {
    const cells = c.cells.map((p) => `(${p.x},${p.y})`).join("/");
    switch (c.reason) {
      case "contest": return `drones ${c.drones.join(", ")} all moved into ${cells}`;
      case "swap": return `drones ${c.drones.join(" and ")} swapped places ${cells}`;
      case "blocked": return `drone ${c.drones[0]} moved into ${cells} but drone ${c.drones[1]} stayed there`;
      case "edge": return `drone ${c.drones[0]} flew off the map at ${cells}`;
      case "obstacle": return `drone ${c.drones[0]} hit an obstacle at ${cells}`;
    }
  });
  return { text: `CRASH at tick ${o.tick}: ${parts.join("; ")}`, cls: "crash" };
}
