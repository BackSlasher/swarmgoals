import { describe, expect, it } from "vitest";
import { MemoryStore } from "../storage";
import { isTypingTarget } from "./rendererSwitch";
import { UI_PREFS_KEY, UiPrefsStore } from "./uiPrefs";

/** A fake element: `closest` matches when the element sits inside one of `inside`. */
const el = (inside: string[], editable = false) => ({
  isContentEditable: editable,
  closest: (sel: string) => (sel.split(",").some((s) => inside.includes(s.trim())) ? {} : null),
});

describe("the V shortcut", () => {
  it("is ignored while typing in the editor or a form field", () => {
    expect(isTypingTarget(el([".cm-editor"]) as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget(el(["input"]) as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget(el([], true) as unknown as EventTarget)).toBe(true);
  });

  it("works elsewhere", () => {
    expect(isTypingTarget(el([]) as unknown as EventTarget)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
    expect(isTypingTarget({} as EventTarget)).toBe(false); // window, document
  });
});

describe("view preference", () => {
  it("defaults to 3D and remembers 2D", () => {
    const store = new MemoryStore();
    const prefs = new UiPrefsStore(store);
    expect(prefs.get().view).toBe("3d");
    prefs.update({ view: "2d" });
    expect(new UiPrefsStore(store).get().view).toBe("2d");
  });

  it("reads anything unexpected as 3D", () => {
    const store = new MemoryStore();
    store.set(UI_PREFS_KEY, { view: "4d" });
    expect(new UiPrefsStore(store).get().view).toBe("3d");
  });
});
