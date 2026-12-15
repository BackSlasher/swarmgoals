// The level's plan() data as the Briefing panel shows it (pure, no DOM; the
// DOM is in planPanel.ts). plan() is read-only level data, the same for every
// drone: in Act 1 usually an array of {x, y, r, g, b} records, but its shape
// varies by level, so any Lua value is handled:
// - an array of records becomes a table: index, then the fields in FIELD_ORDER;
// - any other array or map becomes key-value rows, nesting tables under their key;
// - a scalar is shown as it is.
// Also: the field order (shared with the inspector) and "Copy as Lua", a
// readable Lua table literal of the plan.

import { LUA_KEYWORDS, luaNumber, luaString, PLAN_MAX_DEPTH } from "../engine/plan";
import type { Cell } from "../engine/types";
import type { LuaValue } from "../vm/types";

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

export type PlanScalar = string | number | boolean | null;
type Rgb = readonly [number, number, number];

export interface PlanRow {
  /** 1-based position in its array: plan()[index] for the top-level table. */
  index: number;
  /** Lua path of the row, e.g. "plan()[3]" or "plan().frames[2][5]". */
  path: string;
  values: { readonly [key: string]: LuaValue };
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

const isScalar = (v: LuaValue | undefined): v is PlanScalar => v === null || typeof v !== "object";
const isRecord = (v: LuaValue | undefined): v is { [k: string]: LuaValue } => !!v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length > 0;
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const keyPath = (path: string, key: string) => (IDENT.test(key) && !LUA_KEYWORDS.has(key) ? `${path}.${key}` : `${path}[${luaString(key)}]`);

function cellOf(v: { readonly [k: string]: LuaValue }): Cell | null {
  const { x, y } = v;
  return typeof x === "number" && typeof y === "number" ? { x, y } : null;
}

function colourOf(v: { readonly [k: string]: LuaValue }): Rgb | null {
  const { r, g, b } = v;
  if (typeof r === "number" && typeof g === "number" && typeof b === "number") return [r, g, b];
  const c = v.color ?? v.colour;
  if (Array.isArray(c) && c.length === 3 && c.every((n) => typeof n === "number")) return c as unknown as Rgb;
  return null;
}

/** The plan as a display tree, or null when the level has no plan. */
export function planModel(plan: LuaValue | undefined, opts: PlanModelOptions = {}): PlanNode | null {
  if (plan === undefined || plan === null) return null;
  let budget = opts.maxRows ?? PLAN_MAX_ROWS;
  const build = (v: LuaValue, path: string, depth: number): PlanNode => {
    if (isScalar(v)) return { kind: "scalar", path, value: v };
    if (depth > PLAN_MAX_DEPTH) return { kind: "scalar", path, value: "{...}" };
    if (Array.isArray(v)) {
      if (v.length > 0 && v.every(isRecord)) {
        const cols = new Set<string>();
        for (const r of v) for (const k of Object.keys(r)) cols.add(k);
        const shown = v.slice(0, Math.max(0, budget));
        budget -= shown.length;
        const top = depth === 0 && !!opts.idIndexed;
        const rows = shown.map((r, i): PlanRow => ({ index: i + 1, path: `${path}[${i + 1}]`, values: r, cell: cellOf(r), colour: colourOf(r), drone: top ? i + 1 : null }));
        return { kind: "records", path, columns: orderFields(cols), rows, colour: rows.some((r) => r.colour !== null), truncated: v.length - shown.length };
      }
      if (v.every(isScalar)) return { kind: "values", path, values: v };
      return mapNode(v.map((x, i) => [String(i + 1), x, `${path}[${i + 1}]`] as const), path, depth);
    }
    return mapNode(orderFields(Object.keys(v)).map((k) => [k, v[k]!, keyPath(path, k)] as const), path, depth);
  };
  const mapNode = (items: readonly (readonly [string, LuaValue, string])[], path: string, depth: number): PlanNode => {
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

/** A scalar as a short Lua-ish cell text. */
export function formatScalar(v: PlanScalar): string {
  if (v === null) return "nil";
  if (typeof v === "string") return luaString(v);
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(6)));
  return String(v);
}

// ---------------------------------------------------------------- Copy as Lua

/** Lua for one value on one line (keys in field order). Same data as engine/plan.ts's toLuaLiteral. */
function inlineLua(v: LuaValue, depth: number): string {
  if (v === null) return "nil";
  if (v === true || v === false) return String(v);
  if (typeof v === "number") return luaNumber(v);
  if (typeof v === "string") return luaString(v);
  if (depth > PLAN_MAX_DEPTH) throw new Error(`plan data nested deeper than ${PLAN_MAX_DEPTH}`);
  if (Array.isArray(v)) return v.length ? `{${v.map((x) => inlineLua(x, depth + 1)).join(", ")}}` : "{}";
  const keys = orderFields(Object.keys(v));
  return keys.length ? `{${keys.map((k) => `${luaKey(k)} = ${inlineLua(v[k]!, depth + 1)}`).join(", ")}}` : "{}";
}

function luaKey(k: string): string {
  return IDENT.test(k) && !LUA_KEYWORDS.has(k) ? k : `[${luaString(k)}]`;
}

const WIDTH = 88;

function prettyLua(v: LuaValue, indent: string, depth: number): string {
  const flat = inlineLua(v, depth);
  if (v === null || typeof v !== "object" || indent.length + flat.length <= WIDTH) return flat;
  const inner = indent + "  ";
  const items = Array.isArray(v) ? v.map((x) => prettyLua(x, inner, depth + 1)) : orderFields(Object.keys(v)).map((k) => `${luaKey(k)} = ${prettyLua(v[k]!, inner, depth + 1)}`);
  return `{\n${items.map((s) => inner + s).join(",\n")},\n${indent}}`;
}

/**
 * The plan as a readable Lua table literal: `{...}` with one record per line,
 * fields in display order. Arrays are 1-based sequences and map keys are
 * strings, exactly as plan() builds them, so `return <this>` loads as a table
 * equal to plan().
 */
export function planToLua(plan: LuaValue): string {
  return prettyLua(plan, "", 0);
}
