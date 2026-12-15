// Actionable crash report: which robots crashed, what each was trying to do,
// and buttons to rewind or to replay the crash tick stepping into a robot.

import type { CrashReport, DroneSnapshot, WorldSnapshot } from "../engine/types";
import { describeRequest, h } from "./inspectorView";

export interface CrashActions {
  /** Rewind to the start of `tick`. */
  rewind(tick: number): void;
  selectDrone(id: number): void;
  /** Rewind to the start of `tick` and step into drone `id` there. */
  stepIntoAt(tick: number, id: number): void;
}

function reasonText(c: CrashReport): string {
  const cells = c.cells.map((p) => `(${p.x}, ${p.y})`).join(" / ");
  switch (c.reason) {
    case "contest":
      return `${c.drones.length} robots moved into the same cell ${cells}`;
    case "swap":
      return `two robots swapped cells ${cells} (passed through each other)`;
    case "blocked":
      return `a robot moved into ${cells}, but the robot there stayed put`;
    case "edge":
      return `a robot flew off the map at ${cells}`;
    case "obstacle":
      return `a robot hit an obstacle at ${cells}`;
  }
}

function doing(d: DroneSnapshot): string {
  if (!d.alive) return "fried: not moving";
  if (!d.idx && !d.idy) return "stayed put";
  return `tried to ${describeRequest(d.idx, d.idy)} into (${d.x + d.idx}, ${d.y + d.idy})`;
}

/** Render the crash report for `snap` into `el`, or hide `el` if the run did not crash. */
export function renderCrashReport(el: HTMLElement, snap: WorldSnapshot | null, act: CrashActions): void {
  const o = snap?.outcome;
  if (!snap || !o || o.kind !== "crash") {
    el.hidden = true;
    el.replaceChildren();
    return;
  }
  el.hidden = false;
  const tick = o.tick;
  const btn = (label: string, title: string, fn: () => void) => {
    const b = h("button", { title }, label);
    b.onclick = fn;
    return b;
  };
  el.replaceChildren(
    h("div", { class: "crash-title" }, `CRASH at tick ${tick}`),
    h(
      "div",
      { class: "crash-buttons" },
      btn("⏮ Rewind 5 ticks", `Go back to the start of tick ${Math.max(0, tick - 5)}`, () => act.rewind(Math.max(0, tick - 5))),
      btn("Rewind 1 tick", `Go back to just before the crash tick (${tick - 1})`, () => act.rewind(Math.max(0, tick - 1))),
    ),
  );
  for (const c of o.crashes) {
    const list = h("ul", null);
    for (const id of c.drones) {
      const d = snap.drones.find((x) => x.id === id);
      if (!d) continue;
      const link = h("a", { href: "#", class: "drone-link" }, `#${id}`);
      link.onclick = (e) => {
        e.preventDefault();
        act.selectDrone(id);
      };
      const into = btn("step into", `Replay tick ${tick} and pause at the first line of drone #${id}`, () => act.stepIntoAt(tick - 1, id));
      into.className = "small";
      list.append(h("li", null, link, ` at (${d.x}, ${d.y}) ${doing(d)}`, d.status ? ` — status "${d.status}"` : "", " ", into));
    }
    el.append(h("div", { class: "crash-item" }, h("div", null, reasonText(c)), list));
  }
}
