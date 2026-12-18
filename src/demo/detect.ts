// Demo mode or the full game? Pure functions; src/entry.ts applies them at
// start-up and src/demo/demo.ts again on resize and orientation changes.
//
// The editor layout (src/ui/style/app.css) is a field beside a 420 px code
// column (400 px at its narrowest), under a 52 px top bar, with the dock under
// the editor. Below 800 px of width the field is squeezed to nothing, and
// below 500 px of height the editor and dock don't both fit. Phones in either
// orientation, and small tablets in portrait, land in demo mode.

export const DEMO_MAX_WIDTH = 800;
export const DEMO_MAX_HEIGHT = 500;

export type StartMode = "demo" | "app";

/** Too small for the editor layout. */
export function tooSmallForEditor(width: number, height: number): boolean {
  return width < DEMO_MAX_WIDTH || height < DEMO_MAX_HEIGHT;
}

/** `?demo=1` (or a bare `?demo`) forces demo mode, `?demo=0` the full game; null: no say. */
export function forcedMode(search: string): StartMode | null {
  const q = new URLSearchParams(search);
  if (!q.has("demo")) return null;
  const v = q.get("demo");
  return v === "0" || v === "false" || v === "off" ? "app" : "demo";
}

export interface ModeInput {
  width: number;
  height: number;
  /** location.search */
  search: string;
  /** The player chose "Open the full game anyway" (UiPrefs.fullGame). */
  fullGame: boolean;
}

/** Which mode to run: the URL wins, then the player's choice, then the screen size. */
export function startMode(i: ModeInput): StartMode {
  return forcedMode(i.search) ?? (i.fullGame ? "app" : tooSmallForEditor(i.width, i.height) ? "demo" : "app");
}

/** The search string without the `demo` parameter (after leaving demo mode, a reload opens the game). */
export function withoutDemoParam(search: string): string {
  const q = new URLSearchParams(search);
  q.delete("demo");
  const s = q.toString();
  return s ? `?${s}` : "";
}
