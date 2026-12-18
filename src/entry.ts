// Page entry: the full game (main.ts) or, on a screen too small for the
// editor, demo mode (src/demo/demo.ts). Both load lazily, so a phone never
// loads the editor or starts the simulation worker, and the game never loads
// the demo. The rules: src/demo/detect.ts.

import { startMode } from "./demo/detect";
import { UiPrefsStore } from "./ui/uiPrefs";

const mode = startMode({ width: window.innerWidth, height: window.innerHeight, search: location.search, fullGame: new UiPrefsStore().get().fullGame });
if (mode === "demo") {
  document.documentElement.classList.add("demo-mode");
  void import("./demo/demo").then((m) => m.startDemo());
} else {
  void import("./main");
}
