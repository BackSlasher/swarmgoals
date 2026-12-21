import { describe, expect, it } from "vitest";
import { MemoryStore } from "../storage";
import { UI_PREFS_KEY, UiPrefsStore } from "./uiPrefs";

describe("UI prefs", () => {
  it("defaults when nothing is stored", () => {
    const p = new UiPrefsStore(new MemoryStore()).get();
    expect(p).toEqual({ sideWidth: null, dockHeight: null, collapsed: {}, lastCampaign: null, lastSandbox: null, view: "3d", storyFolded: [], fullGame: false, watches: {} });
  });

  it("reads prefs saved by the accordion layout: widths and routes kept, old panel keys harmless", () => {
    const store = new MemoryStore();
    store.set(UI_PREFS_KEY, { sideWidth: 420, collapsed: { list: true, level: false, inspector: true, plan: true }, lastCampaign: "#/count-off", lastSandbox: null, view: "2d" });
    const prefs = new UiPrefsStore(store);
    const p = prefs.get();
    expect(p.sideWidth).toBe(420);
    expect(p.dockHeight).toBeNull();
    expect(p.collapsed.plan).toBe(true);
    expect(p.collapsed.dock).toBeUndefined(); // the old per-panel flags don't collapse the dock
    expect(p.view).toBe("2d");
    expect(p.storyFolded).toEqual([]);
    prefs.update({ dockHeight: 300, collapsed: { ...p.collapsed, dock: true } });
    expect(prefs.get()).toMatchObject({ sideWidth: 420, dockHeight: 300, collapsed: { dock: true, plan: true }, lastCampaign: "#/count-off" });
  });

  it("drops malformed values", () => {
    const store = new MemoryStore();
    store.set(UI_PREFS_KEY, { sideWidth: "wide", dockHeight: Infinity, collapsed: 3, storyFolded: ["a", 2, null, "b"] });
    const p = new UiPrefsStore(store).get();
    expect(p).toMatchObject({ sideWidth: null, dockHeight: null, collapsed: {}, storyFolded: ["a", "b"] });
  });

  it("remembers 'Open the full game anyway'; anything but true is no", () => {
    const store = new MemoryStore();
    const prefs = new UiPrefsStore(store);
    store.set(UI_PREFS_KEY, { fullGame: "yes" });
    expect(prefs.get().fullGame).toBe(false);
    prefs.update({ fullGame: true });
    expect(prefs.get().fullGame).toBe(true);
  });

  it("keeps the Drone tab's watches per level and its section folds, dropping malformed entries", () => {
    const store = new MemoryStore();
    const prefs = new UiPrefsStore(store);
    prefs.update({ watches: { encore: ["frame", "frames[frame]"] }, collapsed: { "insp.nb": true, "insp.constants": false } });
    expect(prefs.get()).toMatchObject({ watches: { encore: ["frame", "frames[frame]"] }, collapsed: { "insp.nb": true, "insp.constants": false } });
    store.set(UI_PREFS_KEY, { watches: { a: ["x", 3], b: "y" } });
    expect(prefs.get().watches).toEqual({ a: ["x"] });
    store.set(UI_PREFS_KEY, { watches: ["x"] });
    expect(prefs.get().watches).toEqual({});
  });
});
