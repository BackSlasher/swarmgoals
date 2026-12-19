// Theme tokens. A theme is a backdrop, a palette and lighting; the UI frame
// (layout, shapes, type) stays the same in every theme and only takes its
// colours from these tokens.
//
// - `ui` and `code` become CSS custom properties (see cssVars() in ./index.ts):
//   `ui.panelRaised` -> `--panel-raised`, `code.keyword` -> `--code-keyword`.
// - `fonts` become `--font-display`, `--font-ui`, `--font-mono`.
// - `scene` is read directly by the renderers (2D canvas and 3D) through
//   currentTheme().scene. Colours are CSS colour strings (hex, optionally with
//   alpha); canvas and three.js both accept "#rrggbb".
//
// A calmer "focus" variant (README of the style study) would be a
// ThemeVariant: a partial override of these tokens plus `effects.glow = false`,
// applied on top of the base theme. Only "full" exists today.

export type ThemeId = "neon-night";
export type ThemeVariant = "full";

/** Colours of the UI chrome (panels, top bar, controls, toasts). */
export interface UiTokens {
  /** Page background (flat; the base of `bgGradient`). */
  bg: string;
  /** Page background as a CSS image (gradient), drawn over `bg`. */
  bgGradient: string;
  /** Panel surface (may be translucent glass over the page background). */
  panel: string;
  /** Raised surface inside a panel: list items, chips, hovered rows. */
  panelRaised: string;
  /** Opaque surface for floating things: toasts, the control bar, tooltips, popups. */
  surface: string;
  /** Editor and other "well" surfaces (opaque). */
  well: string;
  /** Hairlines and panel borders. */
  line: string;
  /** Body text. */
  text: string;
  /** Secondary text: labels, metadata. Must still pass AA on `panel`. */
  muted: string;
  /** Primary accent (brand, primary buttons, the Code panel dot). */
  accent: string;
  /** Second accent (current selection, focus rings, the Levels dot). */
  accent2: string;
  /** Third accent (headings, the Briefing dot). */
  accent3: string;
  /** End colour of the primary button gradient (accent -> accentEnd). */
  accentEnd: string;
  /** Text on a bright fill (accent, accent2, success, danger buttons and pills). */
  onAccent: string;
  success: string;
  danger: string;
  warning: string;
}

/** Code editor colours. Text colours must pass AA (4.5:1) on `bg`. */
export interface CodeTokens {
  bg: string;
  text: string;
  keyword: string;
  function: string;
  number: string;
  string: string;
  comment: string;
  punctuation: string;
  /** Standard library names (Math, Object, Array...). */
  builtin: string;
  gutterText: string;
  gutterActiveText: string;
  /** Line the cursor is on. */
  activeLine: string;
  selection: string;
  cursor: string;
  /** Line the debugger is paused at: background and its left bar. */
  pausedLine: string;
  pausedBar: string;
  /** Faint "where the selected drone's last step() ended" line. */
  lastLine: string;
  lastBar: string;
  breakpoint: string;
  /** Line with a drone error. */
  errorLine: string;
}

export interface FontTokens {
  /** Chunky rounded display type: wordmark, titles, panel labels, big numbers. */
  display: string;
  /** UI text. */
  ui: string;
  /** Code (must stay very legible). */
  mono: string;
}

/** What the renderers draw with. */
export interface ScenePalette {
  /** Canvas clear colour around the field. */
  background: string;
  /** The play field's surface. */
  field: string;
  /** The field's rim (a neon edge in neon-night). */
  fieldEdge: string;
  /** Grid lines on the field. */
  gridLine: string;
  /** Launch pad outline and numbers (Act 1: the near row, y = 0). */
  pad: string;
  /** Target ("ghost") tiles: drawn in the target's own colour with these alphas, dashed while waiting. */
  ghost: { fillAlpha: number; strokeAlpha: number; dash: readonly [number, number]; lineWidth: number };
  /** Drone body with its LED off, and its edge. */
  droneBody: string;
  droneEdge: string;
  /** A dead or fried drone. */
  droneDead: string;
  /** Drone number on a lit LED and on a dark body. */
  labelOnLit: string;
  labelOnDark: string;
  /** Ground shadow under a drone (3D). */
  shadow: string;
  /** Comm links and highlighted neighbours. */
  link: string;
  /** The selected drone's comm range: a faint square (the renderers apply their own low alpha; give it opaque). */
  commRange: string;
  /** Selected drone outline. */
  selection: string;
  /** Drone the debugger is paused at. */
  paused: string;
  /** Crash cells and rings, a second ring colour, sparks. */
  crash: string;
  crash2: string;
  spark: string;
  obstacle: string;
  /** A pallet left on the floor (Act 2's object layer): a wooden crate, warm against the walls. */
  pallet: string;
  /** Wheels of a ground robot (Act 2's lifters), at the sides of the body. */
  tread: string;
  /** A ground robot's body with its LED off: lifters are painted, so they stand out from the walls. */
  lifter: string;
  /** A shelf (Act 2's object layer) resting on the floor, and one being carried (brighter: it rides on a drone). */
  shelf: string;
  shelfCarried: string;
  /** A packing station (a fixture): where ordered shelves are brought. */
  station: string;
  /** Coordinate axes around the field: the x / y arrows and the "(0, 0)" label (the renderers draw them faint; give it opaque). */
  axis: string;
  /** Goal progress text on the field: normal, goal met (holding), done. */
  text: string;
  textMet: string;
  textDone: string;
  /** Whether lit things glow (LED bloom, neon rim). A focus variant would turn this off. */
  glow: boolean;
}

/** Words the UI uses for feedback in this theme (toast kickers). */
export interface ThemeWords {
  crashKicker: string;
  solvedKicker: string;
}

export interface Theme {
  id: ThemeId;
  name: string;
  variant: ThemeVariant;
  ui: UiTokens;
  code: CodeTokens;
  fonts: FontTokens;
  scene: ScenePalette;
  words: ThemeWords;
}
