// The level's plan() data as the Briefing panel shows it (pure, no DOM; the
// DOM is in planPanel.ts). plan() is read-only level data, the same for every
// drone: in Act 1 usually an array of {x, y, r, g, b} records, but its shape
// varies by level, so any value is handled:
// - an array of records becomes a table: index, then the fields in FIELD_ORDER;
// - any other array or map becomes key-value rows, nesting tables under their key;
// - a scalar is shown as it is.
// Also: the field order (shared with the inspector) and "Copy as JS", a
// readable JavaScript literal of the plan. Rows and ids start at 0, so
// plan()[id()] is a drone's own row.

import { PLAN_MAX_DEPTH } from "../engine/plan";
import type { Cell } from "../engine/types";
import type { DroneValue } from "../engine/vm";

/** Fields that come first, in this order; every other key follows alphabetically. */
export const FIELD_ORDER = ["x", "y", "r", "g", "b"] as const;

/** Sort order of table keys: x, y, r, g, b, then numeric keys by value, then the rest alphabetically. */
export function compareFieldKeys(a: string, b: string): number {
  const ia = (FIELD_ORDER as readonly string[]).indexOf(a);
  const ib = (FIELD_ORDER as readonly string[]).indexOf(b);
  if (ia >= 0 || ib >= 0) return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  const na = /^-?\d+$/.test(a);
  const nb = /^-?\d+$/.test(b);
  if (na && nb) return Number(a) - Number(b);
  if (na !== nb) return na ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Keys in display order (see compareFieldKeys). */
export function orderFields(keys: Iterable<string>): string[] {
  return [...keys].sort(compareFieldKeys);
}

export type PlanScalar = string | number | boolean | null | undefined;
type Rgb = readonly [number, number, number];

export interface PlanRow {
  /** 0-based position in its array: plan()[index] for the top-level table. */
  index: number;
  /** JS path of the row, e.g. "plan()[3]" or "plan().frames[2][5]". */
  path: string;
  values: { readonly [key: string]: DroneValue };
  /** The cell it names (numeric x and y), if any. */
  cell: Cell | null;
  /** Its colour (numeric r, g, b, or a 3-number color/colour field), if any. */
  colour: Rgb | null;
  /** The drone whose own row this is (plan()[id()] levels, top-level table only). */
  drone: number | null;
}

export type PlanNode =
  | { kind: "scalar"; path: string; value: PlanScalar }
  /** An array of records: one table row per record. */
  | { kind: "records"; path: string; columns: string[]; rows: PlanRow[]; colour: boolean; truncated: number }
  /** An array of scalars, shown inline. */
  | { kind: "values"; path: string; values: PlanScalar[] }
  /** A map, or an array of mixed or nested values: one entry per key. */
  | { kind: "map"; path: string; entries: { key: string; node: PlanNode }[]; truncated: number };

export interface PlanModelOptions {
  /** plan()[id()] is each drone's own row: link top-level rows to drones. */
  idIndexed?: boolean;
  /** Most rows and entries shown in all (long plans stay fast); the rest are counted. */
  maxRows?: number;
}

export const PLAN_MAX_ROWS = 600;

const isScalar = (v: DroneValue | undefined): v is PlanScalar => v === null || typeof v !== "object";
const isRecord = (v: DroneValue | undefined): v is { [k: string]: DroneValue } => !!v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length > 0;
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const keyPath = (path: string, key: string) => (IDENT.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`);

function cellOf(v: { readonly [k: string]: DroneValue }): Cell | null {
  const { x, y } = v;
  return typeof x === "number" && typeof y === "number" ? { x, y } : null;
}

function colourOf(v: { readonly [k: string]: DroneValue }): Rgb | null {
  const { r, g, b } = v;
  if (typeof r === "number" && typeof g === "number" && typeof b === "number") return [r, g, b];
  const c = v.color ?? v.colour;
  if (Array.isArray(c) && c.length === 3 && c.every((n) => typeof n === "number")) return c as unknown as Rgb;
  return null;
}

/** The plan as a display tree, or null when the level has no plan. */
export function planModel(plan: DroneValue | undefined, opts: PlanModelOptions = {}): PlanNode | null {
  if (plan === undefined || plan === null) return null;
  let budget = opts.maxRows ?? PLAN_MAX_ROWS;
  const build = (v: DroneValue, path: string, depth: number): PlanNode => {
    if (isScalar(v)) return { kind: "scalar", path, value: v };
    if (depth > PLAN_MAX_DEPTH) return { kind: "scalar", path, value: "{...}" };
    if (Array.isArray(v)) {
      if (v.length > 0 && v.every(isRecord)) {
        const cols = new Set<string>();
        for (const r of v) for (const k of Object.keys(r)) cols.add(k);
        const shown = v.slice(0, Math.max(0, budget));
        budget -= shown.length;
        const top = depth === 0 && !!opts.idIndexed;
        const rows = shown.map((r, i): PlanRow => ({ index: i, path: `${path}[${i}]`, values: r, cell: cellOf(r), colour: colourOf(r), drone: top ? i : null }));
        return { kind: "records", path, columns: orderFields(cols), rows, colour: rows.some((r) => r.colour !== null), truncated: v.length - shown.length };
      }
      if (v.every(isScalar)) return { kind: "values", path, values: v };
      return mapNode(v.map((x, i) => [String(i), x, `${path}[${i}]`] as const), path, depth);
    }
    return mapNode(orderFields(Object.keys(v)).map((k) => [k, v[k]!, keyPath(path, k)] as const), path, depth);
  };
  const mapNode = (items: readonly (readonly [string, DroneValue, string])[], path: string, depth: number): PlanNode => {
    const shown = items.slice(0, Math.max(1, budget));
    budget -= shown.length;
    return { kind: "map", path, entries: shown.map(([key, val, p]) => ({ key, node: build(val, p, depth + 1) })), truncated: items.length - shown.length };
  };
  return build(plan, "plan()", 0);
}

/** Every table row of the model, in display order. */
export function planRows(node: PlanNode | null): PlanRow[] {
  if (!node) return [];
  if (node.kind === "records") return node.rows;
  if (node.kind === "map") return node.entries.flatMap((e) => planRows(e.node));
  return [];
}

/** What is hovered on the field: a drone and/or the cell under the pointer. */
export interface FieldHover {
  drone: number | null;
  cell: Cell | null;
}

/** Rows that refer to the hovered drone (its own row) or cell (a record at that x, y). */
export function rowsForHover(rows: readonly PlanRow[], hover: FieldHover | null): PlanRow[] {
  if (!hover || (hover.drone === null && !hover.cell)) return [];
  const c = hover.cell;
  return rows.filter((r) => (hover.drone !== null && r.drone === hover.drone) || (c !== null && r.cell !== null && r.cell.x === c.x && r.cell.y === c.y));
}

/** What the field highlights for some rows: their cells and their drones (deduplicated). */
export function highlightFor(rows: readonly PlanRow[]): { cells: Cell[]; drones: number[] } | null {
  if (!rows.length) return null;
  const cells = new Map<string, Cell>();
  const drones = new Set<number>();
  for (const r of rows) {
    if (r.cell) cells.set(`${r.cell.x},${r.cell.y}`, r.cell);
    if (r.drone !== null) drones.add(r.drone);
  }
  return cells.size || drones.size ? { cells: [...cells.values()], drones: [...drones] } : null;
}

/** A scalar as a short JS cell text. */
export function formatScalar(v: PlanScalar): string {
  if (v === null) return "null";
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(6)));
  return String(v);
}

// ---------------------------------------------------------------- Copy as JS

/** JS for one value on one line (keys in field order). */
function inlineJs(v: DroneValue, depth: number): string {
  if (v === null || v === undefined) return String(v);
  if (v === true || v === false || typeof v === "number") return String(v);
  if (typeof v === "string") return JSON.stringify(v);
  if (depth > PLAN_MAX_DEPTH) throw new Error(`plan data nested deeper than ${PLAN_MAX_DEPTH}`);
  if (Array.isArray(v)) return `[${v.map((x) => inlineJs(x, depth + 1)).join(", ")}]`;
  const keys = orderFields(Object.keys(v));
  return keys.length ? `{${keys.map((k) => `${jsKey(k)}: ${inlineJs(v[k]!, depth + 1)}`).join(", ")}}` : "{}";
}

function jsKey(k: string): string {
  return IDENT.test(k) || /^(0|[1-9]\d*)$/.test(k) ? k : JSON.stringify(k);
}

const WIDTH = 88;

function prettyJs(v: DroneValue, indent: string, depth: number): string {
  const flat = inlineJs(v, depth);
  if (v === null || typeof v !== "object" || indent.length + flat.length <= WIDTH) return flat;
  const inner = indent + "  ";
  const items = Array.isArray(v) ? v.map((x) => prettyJs(x, inner, depth + 1)) : orderFields(Object.keys(v)).map((k) => `${jsKey(k)}: ${prettyJs(v[k]!, inner, depth + 1)}`);
  const [open, close] = Array.isArray(v) ? ["[", "]"] : ["{", "}"];
  return `${open}\n${items.map((s) => inner + s).join(",\n")},\n${indent}${close}`;
}

/**
 * The plan as a readable JavaScript literal: `[...]` with one record per line,
 * fields in display order. Arrays start at 0 and keys are as plan() has them,
 * so the literal equals plan().
 */
export function planToJs(plan: DroneValue): string {
  return prettyJs(plan, "", 0);
}
