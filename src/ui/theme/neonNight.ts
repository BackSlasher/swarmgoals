// "neon-night": Candy Neon Night, full version. Act 1 (light shows) and the
// sandbox. A funfair at dusk: warm grape and plum surfaces, glass panels,
// bubblegum / aqua / lemon accents, lime for success, tangerine red for danger.

import type { Theme } from "./types";

const TXT = "#EFE9FF";
const DEEP = "#1D1045";
const PINK = "#FF6AD5";
const AQUA = "#5CF2E3";
const LEMON = "#FFE66D";
const LIME = "#C8FF5A";
const TANG = "#FFA24C";
const RED = "#FF7A5C";

export const neonNight: Theme = {
  id: "neon-night",
  name: "Candy Neon Night",
  variant: "full",
  ui: {
    bg: "#241457",
    bgGradient: "linear-gradient(165deg, #2C1866, #1D1045 60%)",
    panel: "#FFFFFF12",
    panelRaised: "#FFFFFF14",
    surface: "#22124F",
    well: DEEP,
    line: "#FFFFFF24",
    text: TXT,
    muted: "#B9A9E8",
    accent: PINK,
    accent2: AQUA,
    accent3: LEMON,
    accentEnd: TANG,
    onAccent: DEEP,
    success: LIME,
    danger: RED,
    warning: TANG,
  },
  code: {
    bg: DEEP,
    text: TXT,
    keyword: "#FF7ADB",
    function: "#6DF0E2",
    number: LEMON,
    string: LIME,
    comment: "#ACA0DC",
    punctuation: "#BDB2E6",
    builtin: "#9FF7EE",
    gutterText: "#8E80C6",
    gutterActiveText: TXT,
    activeLine: "#FFFFFF08",
    selection: "#5CF2E324",
    cursor: PINK,
    pausedLine: "linear-gradient(90deg, #5CF2E322, #5CF2E308)",
    pausedBar: AQUA,
    lastLine: "#FFE66D10",
    lastBar: "#FFE66D80",
    breakpoint: RED,
    errorLine: "linear-gradient(90deg, #FF7A5C2A, #FF7A5C0C)",
  },
  fonts: {
    display: "'Fredoka', 'Outfit', ui-rounded, system-ui, sans-serif",
    ui: "'Outfit', system-ui, sans-serif",
    mono: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  },
  scene: {
    background: "#1D1045",
    field: "#2C1866",
    fieldEdge: PINK,
    gridLine: "#5CF2E32E",
    pad: LIME,
    ghost: { fillAlpha: 0.14, strokeAlpha: 0.95, dash: [0.2, 0.12], lineWidth: 0.06 },
    droneBody: "#3B2A78",
    droneEdge: "#8D7BD0",
    droneDead: "#5B4C8C",
    labelOnLit: "#3A1458",
    labelOnDark: TXT,
    shadow: "#0E0628",
    link: AQUA,
    commRange: AQUA,
    selection: TXT,
    paused: LEMON,
    crash: RED,
    crash2: PINK,
    spark: LEMON,
    obstacle: "#4A3A86",
    pallet: "#E89A5B",
    tread: "#1A0F3A",
    lifter: "#4FD1C5",
    shelf: "#6F7BD8",
    shelfCarried: "#B4BEFF",
    station: "#7CF29A",
    axis: "#BBAEEA",
    text: "#C9BCF0",
    textMet: LEMON,
    textDone: LIME,
    glow: true,
  },
  words: {
    crashKicker: "Lights out",
    solvedKicker: "Showtime · client delighted",
  },
};
