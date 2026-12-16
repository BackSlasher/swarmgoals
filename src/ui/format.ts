// "Format code" (the editor bar's ⋯ menu, Shift+Alt+F): Prettier's standalone
// build with its acorn parser, in the starters' style. Prettier loads on first
// use, so it stays out of the page's first download.
//
// The result goes into the editor as the smallest token-level changes rather
// than one whole-document replace, so CodeMirror can map the cursor, the
// breakpoints and the diagnostics through it (see CodeEditor.format).

import type { Options, Plugin } from "prettier";

/** The starters' style (src/levels/starter): 2-space indent, semicolons, double
 *  quotes, lines up to 80 columns, parenthesised arrow parameters. */
export const FORMAT_OPTIONS = {
  parser: "acorn",
  printWidth: 80,
  tabWidth: 2,
  useTabs: false,
  semi: true,
  singleQuote: false,
  quoteProps: "as-needed",
  trailingComma: "all",
  bracketSpacing: true,
  arrowParens: "always",
  endOfLine: "lf",
} as const satisfies Options;

export type FormatResult =
  | { ok: true; code: string }
  /** The code doesn't parse (or Prettier failed): `line` is 1-based, null if unknown. */
  | { ok: false; line: number | null; message: string };

type Prettier = { format(code: string, opts: Options): Promise<string>; plugins: Plugin[] };
let prettier: Promise<Prettier> | null = null;

function loadPrettier(): Promise<Prettier> {
  prettier ??= Promise.all([import("prettier/standalone"), import("prettier/plugins/acorn"), import("prettier/plugins/estree")]).then(
    ([standalone, acorn, estree]) => ({ format: standalone.format, plugins: [acorn as Plugin, estree as Plugin] }),
    (e: unknown) => {
      prettier = null; // a failed download: try again next time
      throw e;
    },
  );
  return prettier;
}

/** The message for code that can't be formatted. */
export const cantFormatMessage = (line: number | null): string => (line !== null ? `Can't format: fix the error on line ${line} first.` : "Can't format: fix the error first.");

/** Format drone code in the starters' style. Comments are kept. */
export async function formatCode(code: string): Promise<FormatResult> {
  const p = await loadPrettier();
  try {
    return { ok: true, code: await p.format(code, { ...FORMAT_OPTIONS, plugins: p.plugins }) };
  } catch (e) {
    const line = (e as { loc?: { start?: { line?: unknown } } }).loc?.start?.line;
    const n = typeof line === "number" && line >= 1 ? line : null;
    return { ok: false, line: n, message: cantFormatMessage(n) };
  }
}

// ---------------------------------------------------------------- minimal changes

export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

/** Tokens: a newline, a run of spaces or tabs, a word, or one other character. */
const TOKEN = /\n|[ \t]+|[\w$]+|[^]/g;
const tokens = (s: string): string[] => s.match(TOKEN) ?? [];

/** Past this many token edits, give up on a minimal diff (one whole replace instead). */
const MAX_EDITS = 3000;

/** The changes that turn `a` into `b`, token by token (Myers' diff), relative to `a`, in order.
 *  Formatting mostly re-spaces code, so these are small and keep every unchanged token in
 *  place: positions in `a` map to the same token in `b`. */
export function textChanges(a: string, b: string): TextChange[] {
  if (a === b) return [];
  const A = tokens(a);
  const B = tokens(b);
  // the common prefix and suffix are unchanged
  let pre = 0;
  while (pre < A.length && pre < B.length && A[pre] === B[pre]) pre++;
  let suf = 0;
  while (suf < A.length - pre && suf < B.length - pre && A[A.length - 1 - suf] === B[B.length - 1 - suf]) suf++;
  const a1 = A.slice(pre, A.length - suf);
  const b1 = B.slice(pre, B.length - suf);
  const base = A.slice(0, pre).join("").length;
  const script = diff(a1, b1);
  if (!script) return [{ from: 0, to: a.length, insert: b }];

  const out: TextChange[] = [];
  let pos = base;
  let cur: TextChange | null = null;
  for (const [op, tok] of script) {
    if (op === "=") {
      if (cur) out.push(cur);
      cur = null;
      pos += tok.length;
    } else {
      cur ??= { from: pos, to: pos, insert: "" };
      if (op === "-") cur.to = pos += tok.length;
      else cur.insert += tok;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** Myers' O(ND) diff: an edit script of kept ("="), deleted ("-") and inserted ("+") tokens,
 *  or null past MAX_EDITS. */
function diff(a: string[], b: string[]): [op: "=" | "-" | "+", token: string][] | null {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, MAX_EDITS);
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = []; // trace[d]: v[-d..d] after round d
  let done = -1;
  for (let d = 0; d <= max && done < 0; d++) {
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1]! < v[off + k + 1]!) ? v[off + k + 1]! : v[off + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) {
        done = d;
        break;
      }
    }
    trace.push(v.slice(off - d, off + d + 1));
  }
  if (done < 0) return null;

  // walk back from (n, m)
  const rev: [op: "=" | "-" | "+", token: string][] = [];
  let x = n;
  let y = m;
  for (let d = done; d > 0; d--) {
    const prev = trace[d - 1]!;
    const at = (k: number) => prev[k + d - 1]!;
    const k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
    const pk = down ? k + 1 : k - 1;
    const px = at(pk);
    const py = px - pk;
    const sx = down ? px : px + 1; // where the snake after the edit starts
    while (x > sx) {
      rev.push(["=", a[--x]!]);
      y--;
    }
    if (down) rev.push(["+", b[py]!]);
    else rev.push(["-", a[px]!]);
    x = px;
    y = py;
  }
  while (x > 0) rev.push(["=", a[--x]!]);
  return rev.reverse();
}
