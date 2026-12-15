// Layout preferences (column width, open panels, last place in each mode),
// stored through the JsonStore interface.

import { appStore, type JsonStore } from "../storage";

export const UI_PREFS_KEY = "swarmgoals.ui.v1";

export interface UiPrefs {
  sideWidth: number | null;
  /** Panel id -> collapsed. */
  collapsed: Record<string, boolean>;
  /** Last route hash in each mode, for the mode switch. */
  lastCampaign: string | null;
  lastSandbox: string | null;
}

const DEFAULTS: UiPrefs = { sideWidth: null, collapsed: {}, lastCampaign: null, lastSandbox: null };

export class UiPrefsStore {
  constructor(private readonly store: JsonStore = appStore()) {}

  get(): UiPrefs {
    const raw = this.store.get<Partial<UiPrefs>>(UI_PREFS_KEY);
    if (!raw || typeof raw !== "object") return { ...DEFAULTS, collapsed: {} };
    return {
      sideWidth: typeof raw.sideWidth === "number" && Number.isFinite(raw.sideWidth) ? raw.sideWidth : null,
      collapsed: raw.collapsed && typeof raw.collapsed === "object" ? { ...raw.collapsed } : {},
      lastCampaign: typeof raw.lastCampaign === "string" ? raw.lastCampaign : null,
      lastSandbox: typeof raw.lastSandbox === "string" ? raw.lastSandbox : null,
    };
  }

  update(patch: Partial<UiPrefs>): void {
    this.store.set(UI_PREFS_KEY, { ...this.get(), ...patch });
  }
}
