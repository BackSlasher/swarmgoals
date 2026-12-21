// Layout preferences (column width, dock height and collapsed state, last place
// in each mode, the full game instead of demo mode on a small screen), stored through the JsonStore interface.
//
// Older versions saved one collapsed flag per accordion panel
// (collapsed.list / level / inspector). Those keys are still read and kept, but
// nothing uses them any more: the dock has a single flag, collapsed.dock.
// collapsed.plan (the Plan block once folded in the Brief) is read but unused:
// the plan has its own tab now.

import { appStore, type JsonStore } from "../storage";

export const UI_PREFS_KEY = "swarmgoals.ui.v1";

export interface UiPrefs {
  sideWidth: number | null;
  /** Height of the dock under the editor in px, once the player has dragged it; null: the default. */
  dockHeight: number | null;
  /** Collapsible id -> collapsed: "dock" (the tabbed panel under the editor); "insp.<section>" (the
   *  Drone tab's sections: "insp.nb", "insp.constants"...; unset: the section's default); "plan" is no longer used. */
  collapsed: Record<string, boolean>;
  /** Last route hash in each mode, for the mode switch. */
  lastCampaign: string | null;
  lastSandbox: string | null;
  /** Field view: the 3D scene (default) or the 2D schematic. */
  view: "3d" | "2d";
  /** Levels the player has run at least once: their Brief folds the story ("The job"). */
  storyFolded: string[];
  /** "Open the full game anyway": skip demo mode on a small screen (src/demo/detect.ts). */
  fullGame: boolean;
  /** The Drone tab's pinned eval expressions, by level id ("sandbox:<id>" for sandboxes). */
  watches: Record<string, string[]>;
}

const DEFAULTS: UiPrefs = { sideWidth: null, dockHeight: null, collapsed: {}, lastCampaign: null, lastSandbox: null, view: "3d", storyFolded: [], fullGame: false, watches: {} };

const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function watchLists(v: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [k, xs] of Object.entries(v)) if (Array.isArray(xs)) out[k] = xs.filter((x): x is string => typeof x === "string");
  return out;
}

export class UiPrefsStore {
  constructor(private readonly store: JsonStore = appStore()) {}

  get(): UiPrefs {
    const raw = this.store.get<Partial<UiPrefs>>(UI_PREFS_KEY);
    if (!raw || typeof raw !== "object") return { ...DEFAULTS, collapsed: {}, storyFolded: [], watches: {} };
    return {
      sideWidth: finite(raw.sideWidth),
      dockHeight: finite(raw.dockHeight),
      collapsed: raw.collapsed && typeof raw.collapsed === "object" ? { ...raw.collapsed } : {},
      lastCampaign: typeof raw.lastCampaign === "string" ? raw.lastCampaign : null,
      lastSandbox: typeof raw.lastSandbox === "string" ? raw.lastSandbox : null,
      view: raw.view === "2d" ? "2d" : "3d",
      storyFolded: Array.isArray(raw.storyFolded) ? raw.storyFolded.filter((x): x is string => typeof x === "string") : [],
      fullGame: raw.fullGame === true,
      watches: watchLists(raw.watches),
    };
  }

  update(patch: Partial<UiPrefs>): void {
    this.store.set(UI_PREFS_KEY, { ...this.get(), ...patch });
  }
}
