// Shape inference for the editor's member completion and hover: after `n.`, what is n?
// No type checker: a small pass over CodeMirror's own Lezer syntax tree, run on demand
// (per completion request), that follows the bindings of the expression before the dot
// back to what we know: the drone built-ins (neighbors() entries, pos(), plan() from the
// level's actual plan value), literals, array methods and the player's own broadcasts
// (the keys of n.data). Anything it can't follow is "unknown", and the caller falls back
// to the generic list. Rough on purpose: the drone language forbids shadowing, so names
// resolve to the nearest enclosing declaration.

import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";
import type { DroneValue } from "../engine/vm";
import { NEIGHBOR_CARRYING_FIELD, NEIGHBOR_FIELDS, POS_FIELDS, SENSE_FIELDS, SENSE_NAME_FIELD } from "./apiDocs";

export interface Field {
  shape: Shape;
  /** What it is, for the completion's info and the hover tooltip. */
  doc?: string;
}

export type Shape =
  | { kind: "unknown" }
  | { kind: "null" }
  | { kind: "number" }
  | { kind: "string" }
  | { kind: "bool" }
  | { kind: "array"; of: Shape }
  /** `indexed`: also an array of numbers (a pos() result is [x, y] with .x and .y). */
  | { kind: "object"; fields: Readonly<Record<string, Field>>; indexed?: boolean };

/** What the inference may assume about the level. */
export interface ShapeEnv {
  /** LevelConfig.api: the drone built-ins the level has (undefined: all). */
  api?: readonly string[];
  /** The shown test's plan() value (undefined: none). */
  plan?: DroneValue;
}

export const UNKNOWN: Shape = { kind: "unknown" };
const NUMBER: Shape = { kind: "number" };
const STRING: Shape = { kind: "string" };
const BOOL: Shape = { kind: "bool" };
const NULL: Shape = { kind: "null" };
const arrayOf = (of: Shape): Shape => ({ kind: "array", of });

const fieldsOf = (list: readonly { name: string; doc: string }[], shape: (name: string) => Shape): Record<string, Field> =>
  Object.fromEntries(list.map((f) => [f.name, { shape: shape(f.name), doc: f.doc }]));

/** A field of an object shape, if it has one (own keys only: not `constructor`). */
export function fieldOf(s: Shape, name: string): Field | undefined {
  return s.kind === "object" && Object.prototype.hasOwnProperty.call(s.fields, name) ? s.fields[name] : undefined;
}

const POS: Shape = { kind: "object", fields: fieldsOf(POS_FIELDS, () => NUMBER), indexed: true };
const SENSED: Shape = { kind: "object", fields: fieldsOf(SENSE_FIELDS, (f) => (f === "kind" ? STRING : NUMBER)) };
/** A sense() entry where there are shelves: "shelf" entries also have a name. */
const SENSED_SHELVES: Shape = { kind: "object", fields: { ...SENSED.fields, ...fieldsOf([SENSE_NAME_FIELD], () => STRING) } };

/** Combine two possibilities: optimistic (unknown or null gives way to what is known). */
export function mergeShapes(a: Shape, b: Shape, depth = 0): Shape {
  if (a.kind === "unknown" || a.kind === "null") return b.kind === "unknown" ? a : b;
  if (b.kind === "unknown" || b.kind === "null") return a;
  if (a.kind === "array" && b.kind === "array") return depth > 8 ? a : arrayOf(mergeShapes(a.of, b.of, depth + 1));
  if (a.kind === "object" && b.kind === "object") {
    if (depth > 8) return a;
    const fields: Record<string, Field> = { ...a.fields };
    for (const [k, f] of Object.entries(b.fields)) {
      const g = Object.prototype.hasOwnProperty.call(fields, k) ? fields[k] : undefined;
      fields[k] = g ? { shape: mergeShapes(g.shape, f.shape, depth + 1), doc: g.doc ?? f.doc } : f;
    }
    return { kind: "object", fields, indexed: a.indexed && b.indexed };
  }
  return a.kind === b.kind ? a : UNKNOWN;
}

// ---------------------------------------------------------------- shapes of values (plan())

const MAX_ITEMS = 64; // array elements / object keys looked at
const MAX_DEPTH = 8;

function preview(v: DroneValue): string {
  const s = JSON.stringify(v) ?? "undefined";
  return s.length > 40 ? `${s.slice(0, 39)}…` : s;
}

/** The shape of a JSON-like value, e.g. a level's plan. */
export function shapeOfValue(v: DroneValue, depth = 0): Shape {
  if (v === null) return NULL;
  if (typeof v === "number") return NUMBER;
  if (typeof v === "string") return STRING;
  if (typeof v === "boolean") return BOOL;
  if (v === undefined || depth > MAX_DEPTH) return UNKNOWN;
  if (Array.isArray(v)) {
    let of: Shape = UNKNOWN;
    for (const e of v.slice(0, MAX_ITEMS)) of = mergeShapes(of, shapeOfValue(e, depth + 1));
    return arrayOf(of);
  }
  const fields: Record<string, Field> = {};
  for (const [k, e] of Object.entries(v).slice(0, MAX_ITEMS)) if (k !== "__proto__") fields[k] = { shape: shapeOfValue(e, depth + 1), doc: `From the level's plan, e.g. ${preview(e)}` };
  return { kind: "object", fields };
}

const planShapes = new WeakMap<object, Shape>();
function planShape(plan: DroneValue): Shape {
  if (plan === null || typeof plan !== "object") return shapeOfValue(plan);
  let s = planShapes.get(plan);
  if (!s) planShapes.set(plan, (s = shapeOfValue(plan)));
  return s;
}

/** A short description: "number", "array of {x, y}", "{id, dx, dy, dist, data}". */
export function describeShape(s: Shape, depth = 0): string {
  switch (s.kind) {
    case "unknown":
      return "a value";
    case "null":
      return "null";
    case "bool":
      return "true or false";
    case "number":
    case "string":
      return s.kind;
    case "array":
      return depth > 1 || s.of.kind === "unknown" ? "array" : `array of ${describeShape(s.of, depth + 1)}`;
    case "object": {
      const keys = Object.keys(s.fields);
      if (!keys.length) return "object";
      const shown = keys.length > 6 ? [...keys.slice(0, 5), "…"] : keys;
      return `{${shown.join(", ")}}`;
    }
  }
}

// ---------------------------------------------------------------- the inference

const PATTERN = new Set(["ObjectPattern", "ArrayPattern", "PatternProperty"]);
const BINDING = new Set(["VariableDefinition", "ObjectPattern", "ArrayPattern"]);
const FUNCTION = new Set(["ArrowFunction", "FunctionDeclaration", "FunctionExpression"]);
const PUNCT = new Set(["(", ")", ",", "[", "]", "{", "}", "⚠", "Spread", "LineComment", "BlockComment"]);

/** Array methods whose callback gets (element, index). */
const ELEMENT_CALLBACK = new Set(["map", "filter", "some", "find", "findIndex", "findLast", "findLastIndex", "forEach", "every", "flatMap"]);

/** The arguments of an ArgList (or the items of an array), skipping punctuation. */
function items(list: SyntaxNode): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  for (let c = list.firstChild; c; c = c.nextSibling) if (!PUNCT.has(c.name)) out.push(c);
  return out;
}

/** Bindings of a ParamList, by position (defaults skipped). */
function params(list: SyntaxNode): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  for (let c = list.firstChild; c; c = c.nextSibling) if (BINDING.has(c.name) && c.prevSibling?.name !== "Equals") out.push(c);
  return out;
}

/** The node after an `=` sibling following `n`, if any (an initialiser or a default). */
function initAfter(n: SyntaxNode): SyntaxNode | null {
  const eq = n.nextSibling;
  return eq?.name === "Equals" ? eq.nextSibling : null;
}

class Analysis {
  private readonly defs = new Map<string, SyntaxNode[]>();
  private readonly uses = new Map<string, SyntaxNode[]>();
  private readonly memo = new Map<string, Shape>();
  private readonly busy = new Set<string>();
  private data: Shape | null = null;
  private steps = 0;

  constructor(
    private readonly state: EditorState,
    private readonly root: SyntaxNode,
    private readonly env: ShapeEnv,
  ) {
    const c = root.cursor();
    do {
      if (c.name === "VariableDefinition" || c.name === "VariableName") {
        const map = c.name === "VariableDefinition" ? this.defs : this.uses;
        const name = this.state.sliceDoc(c.from, c.to);
        let list = map.get(name);
        if (!list) map.set(name, (list = []));
        list.push(c.node);
      }
    } while (c.next());
  }

  private text(n: SyntaxNode): string {
    return this.state.sliceDoc(n.from, n.to);
  }

  private has(builtin: string): boolean {
    return this.env.api === undefined || this.env.api.includes(builtin);
  }

  /** Memoised, cycle-safe. */
  private once(key: string, f: () => Shape): Shape {
    const m = this.memo.get(key);
    if (m) return m;
    if (this.busy.has(key) || ++this.steps > 2000) return UNKNOWN;
    this.busy.add(key);
    try {
      const s = f();
      this.memo.set(key, s);
      return s;
    } finally {
      this.busy.delete(key);
    }
  }

  // ---- expressions

  shape(n: SyntaxNode | null): Shape {
    if (!n) return UNKNOWN;
    return this.once(`e${n.from}:${n.to}:${n.name}`, () => this.shapeNow(n));
  }

  private shapeNow(n: SyntaxNode): Shape {
    switch (n.name) {
      case "Number":
        return NUMBER;
      case "String":
      case "TemplateString":
        return STRING;
      case "BooleanLiteral":
        return BOOL;
      case "null":
        return NULL;
      case "ParenthesizedExpression":
        return this.shape(items(n)[0] ?? null);
      case "ArrayExpression": {
        let of: Shape = UNKNOWN;
        for (const e of items(n).slice(0, MAX_ITEMS)) of = mergeShapes(of, this.shape(e));
        return arrayOf(of);
      }
      case "ObjectExpression":
        return this.objectLiteral(n);
      case "VariableName":
        return this.variable(n);
      case "MemberExpression":
        return this.member(n);
      case "CallExpression":
        return this.call(n);
      case "AssignmentExpression":
        return this.shape(n.lastChild);
      case "ConditionalExpression": {
        const [, , a, , b] = this.childList(n);
        return mergeShapes(this.shape(a ?? null), this.shape(b ?? null));
      }
      case "UnaryExpression": {
        const op = this.text(n.firstChild!);
        return op === "!" ? BOOL : op === "typeof" ? STRING : op === "-" || op === "+" ? NUMBER : UNKNOWN;
      }
      case "PostfixExpression":
        return NUMBER;
      case "BinaryExpression":
        return this.binary(n);
      default:
        return UNKNOWN;
    }
  }

  private childList(n: SyntaxNode): SyntaxNode[] {
    const out: SyntaxNode[] = [];
    for (let c = n.firstChild; c; c = c.nextSibling) out.push(c);
    return out;
  }

  private binary(n: SyntaxNode): Shape {
    const [l, opNode, r] = this.childList(n);
    if (!l || !opNode) return UNKNOWN;
    const op = this.text(opNode);
    if (op === "??" || op === "||" || op === "&&") {
      const left = this.shape(l);
      if (op === "&&") return this.shape(r ?? null);
      return left.kind === "unknown" || left.kind === "null" ? this.shape(r ?? null) : left;
    }
    if (op === "+") {
      const a = this.shape(l);
      const b = this.shape(r ?? null);
      if (a.kind === "string" || b.kind === "string") return STRING;
      return a.kind === "number" && b.kind === "number" ? NUMBER : UNKNOWN;
    }
    if (/^(-|\*|\/|%|\*\*)$/.test(op)) return NUMBER;
    if (/^(===|!==|<|<=|>|>=|in)$/.test(op)) return BOOL;
    return UNKNOWN;
  }

  private objectLiteral(n: SyntaxNode): Shape {
    const fields: Record<string, Field> = {};
    for (const p of n.getChildren("Property")) {
      const key = p.firstChild;
      if (!key) continue;
      if (key.name === "Spread") {
        const s = this.shape(key.nextSibling);
        if (s.kind === "object") Object.assign(fields, s.fields);
        continue;
      }
      const name = key.name === "String" ? this.text(key).slice(1, -1) : key.name === "PropertyDefinition" ? this.text(key) : null;
      if (name === null || name === "__proto__") continue;
      const value = key.nextSibling?.name === ":" ? key.nextSibling.nextSibling : null;
      // shorthand `{ x }`: the variable x, as seen from here
      fields[name] = { shape: value ? this.shape(value) : this.variableNamed(name, key.from) };
    }
    return { kind: "object", fields };
  }

  private member(n: SyntaxNode): Shape {
    const obj = n.firstChild;
    const op = obj?.nextSibling;
    if (!obj || !op) return UNKNOWN;
    const o = this.shape(obj);
    if (op.name === "[") {
      const index = op.nextSibling;
      if (o.kind === "array") return o.of;
      if (o.kind === "string") return STRING;
      if (o.kind === "object") {
        if (o.indexed) return NUMBER;
        if (index?.name === "String") return fieldOf(o, this.text(index).slice(1, -1))?.shape ?? UNKNOWN;
        // a computed key: any of the fields, if they agree
        let s: Shape = UNKNOWN;
        for (const f of Object.values(o.fields)) s = mergeShapes(s, f.shape);
        return s;
      }
      return UNKNOWN;
    }
    const prop = op.nextSibling;
    if (prop?.name !== "PropertyName") return UNKNOWN;
    const name = this.text(prop);
    if (name === "length" && (o.kind === "array" || o.kind === "string" || (o.kind === "object" && o.indexed))) return NUMBER;
    return fieldOf(o, name)?.shape ?? UNKNOWN;
  }

  private call(n: SyntaxNode): Shape {
    const callee = n.firstChild;
    const args = n.getChild("ArgList");
    if (!callee) return UNKNOWN;
    const argv = args ? items(args) : [];
    if (callee.name === "VariableName") {
      const name = this.text(callee);
      const def = this.resolve(name, callee.from);
      if (def) return this.functionResult(def);
      return this.builtinCall(name);
    }
    if (callee.name !== "MemberExpression") return UNKNOWN;
    const obj = callee.firstChild;
    const prop = callee.lastChild;
    if (!obj || prop?.name !== "PropertyName") return UNKNOWN;
    const method = this.text(prop);
    if (obj.name === "VariableName" && !this.resolve(this.text(obj), obj.from)) {
      const ns = this.text(obj);
      if (ns === "Math") return NUMBER;
      if (ns === "Number") return method.startsWith("is") ? BOOL : NUMBER;
      if (ns === "Array" && method === "isArray") return BOOL;
      if (ns === "JSON") return method === "stringify" ? STRING : UNKNOWN;
      if (ns === "Object") {
        const o = argv[0] ? this.shape(argv[0]) : UNKNOWN;
        if (method === "keys") return arrayOf(STRING);
        let values: Shape = UNKNOWN;
        if (o.kind === "object") for (const f of Object.values(o.fields)) values = mergeShapes(values, f.shape);
        if (method === "values") return arrayOf(values);
        if (method === "entries") return arrayOf(arrayOf(UNKNOWN));
        return UNKNOWN;
      }
    }
    const recv = this.shape(obj);
    if (recv.kind !== "array") return UNKNOWN;
    switch (method) {
      case "filter":
      case "slice":
      case "sort":
      case "reverse":
      case "concat":
        return recv;
      case "find":
      case "findLast":
      case "pop":
      case "shift":
      case "at":
        return recv.of;
      case "map":
        return arrayOf(argv[0] ? this.callbackResult(argv[0]) : UNKNOWN);
      case "flatMap": {
        const r = argv[0] ? this.callbackResult(argv[0]) : UNKNOWN;
        return arrayOf(r.kind === "array" ? r.of : r);
      }
      case "reduce":
        return argv[1] ? this.shape(argv[1]) : recv.of;
      case "join":
        return STRING;
      case "indexOf":
      case "findIndex":
      case "findLastIndex":
      case "push":
      case "length":
        return NUMBER;
      case "includes":
      case "some":
      case "every":
        return BOOL;
      default:
        return UNKNOWN;
    }
  }

  private builtinCall(name: string): Shape {
    if (!this.has(name)) return UNKNOWN;
    switch (name) {
      case "id":
      case "random":
        return NUMBER;
      case "pos":
        return POS;
      case "neighbors":
        return arrayOf(this.neighbor());
      case "sense":
        return arrayOf(this.has("lift") ? SENSED_SHELVES : SENSED);
      case "carrying":
        return STRING;
      case "route":
        return arrayOf(arrayOf(NUMBER));
      case "plan":
        return planShape(this.env.plan);
      case "String":
        return STRING;
      case "Number":
      case "parseInt":
      case "parseFloat":
        return NUMBER;
      default:
        return UNKNOWN;
    }
  }

  private neighbor(): Shape {
    const list = this.has("carrying") ? [...NEIGHBOR_FIELDS, NEIGHBOR_CARRYING_FIELD] : NEIGHBOR_FIELDS;
    return { kind: "object", fields: fieldsOf(list, (f) => (f === "data" ? this.broadcasts() : f === "carrying" ? BOOL : NUMBER)) };
  }

  /** n.data: the keys the player's own code broadcasts. */
  private broadcasts(): Shape {
    if (this.data) return this.data;
    const fields: Record<string, Field> = {};
    this.data = { kind: "object", fields }; // re-entry (a broadcast of n.data...) sees what's collected so far
    if (!this.has("broadcast")) return this.data;
    for (const use of this.uses.get("broadcast") ?? []) {
      const call = use.parent;
      if (call?.name !== "CallExpression" || call.firstChild?.from !== use.from || this.resolve("broadcast", use.from)) continue;
      const [key, value] = items(call.getChild("ArgList") ?? call);
      if (key?.name !== "String") continue;
      const k = this.text(key).slice(1, -1);
      if (k === "__proto__") continue;
      const line = this.state.doc.lineAt(key.from).number;
      const shape = value ? this.shape(value) : UNKNOWN;
      const prev = Object.prototype.hasOwnProperty.call(fields, k) ? fields[k] : undefined;
      fields[k] = {
        shape: prev ? mergeShapes(prev.shape, shape) : shape,
        doc: prev?.doc ?? `What the neighbour broadcast last tick with broadcast("${k}", …) (line ${line}). Missing if it didn't send it: read \`n.data.${k} ?? null\`.`,
      };
    }
    return this.data;
  }

  // ---- names

  /** The declaration of `name` visible at `pos`: the nearest enclosing one. */
  resolve(name: string, pos: number): SyntaxNode | null {
    let best: SyntaxNode | null = null;
    let bestSize = Infinity;
    for (const d of this.defs.get(name) ?? []) {
      const scope = this.scopeOf(d);
      if (!scope || pos < scope.from || pos > scope.to) continue;
      const size = scope.to - scope.from;
      if (size < bestSize || (size === bestSize && d.from <= pos)) {
        best = d;
        bestSize = size;
      }
    }
    return best;
  }

  /** The top of the binding pattern a VariableDefinition is in. */
  private bindingTop(d: SyntaxNode): SyntaxNode {
    let top = d;
    while (top.parent && PATTERN.has(top.parent.name)) top = top.parent;
    return top;
  }

  private scopeOf(d: SyntaxNode): SyntaxNode | null {
    const holder = this.bindingTop(d).parent;
    if (!holder) return null;
    if (holder.name === "ParamList") return holder.parent;
    if (holder.name === "ForOfSpec") return holder.parent;
    if (holder.name === "VariableDeclaration") return holder.parent?.name === "ForSpec" ? holder.parent.parent : holder.parent;
    if (holder.name === "FunctionDeclaration") return holder.parent;
    return null;
  }

  private variable(n: SyntaxNode): Shape {
    return this.variableNamed(this.text(n), n.from);
  }

  private variableNamed(name: string, pos: number): Shape {
    const def = this.resolve(name, pos);
    return def ? this.definition(def) : UNKNOWN;
  }

  /** The shape of a declared name. */
  definition(d: SyntaxNode): Shape {
    return this.once(`d${d.from}`, () => {
      const top = this.bindingTop(d);
      const holder = top.parent!;
      let whole: Shape = UNKNOWN;
      if (holder.name === "VariableDeclaration") {
        whole = this.shape(initAfter(top));
      } else if (holder.name === "ForOfSpec") {
        const iter = holder.getChild("of")?.nextSibling ?? null;
        const s = this.shape(iter);
        whole = s.kind === "array" ? s.of : UNKNOWN;
      } else if (holder.name === "ParamList") {
        whole = this.param(holder, top);
        const def = initAfter(top);
        if (whole.kind === "unknown" && def) whole = this.shape(def);
      } else return UNKNOWN; // a function's name
      let s = this.project(whole, top, d);
      // `let x = null` and later `x = ...`: what's assigned
      if ((s.kind === "unknown" || s.kind === "null") && top === d) s = mergeShapes(s, this.assigned(d));
      return s;
    });
  }

  /** Destructuring: the part of `whole` that `d` binds inside pattern `node`. */
  private project(whole: Shape, node: SyntaxNode, d: SyntaxNode): Shape {
    if (node.from === d.from && node.name === "VariableDefinition") return whole;
    if (node.name === "ObjectPattern") {
      for (const p of node.getChildren("PatternProperty")) {
        if (d.from < p.from || d.to > p.to) continue;
        if (p.firstChild?.name === "Spread") return whole;
        const key = p.getChild("PropertyName") ?? p.getChild("VariableDefinition");
        const inner = key?.name === "PropertyName" ? key.nextSibling?.nextSibling : p.getChild("VariableDefinition");
        const field = key ? fieldOf(whole, this.text(key))?.shape ?? UNKNOWN : UNKNOWN;
        return inner ? this.project(field, inner, d) : UNKNOWN;
      }
      return UNKNOWN;
    }
    if (node.name === "ArrayPattern") {
      for (let c = node.firstChild; c; c = c.nextSibling) {
        if (c.name === "Spread") {
          if (c.nextSibling && d.from >= c.nextSibling.from && d.to <= c.nextSibling.to) return whole.kind === "array" ? whole : UNKNOWN;
          continue;
        }
        if (!BINDING.has(c.name) || c.prevSibling?.name === "Equals") continue;
        if (d.from >= c.from && d.to <= c.to) {
          const el = whole.kind === "array" ? whole.of : whole.kind === "object" && whole.indexed ? NUMBER : UNKNOWN;
          return this.project(el, c, d);
        }
      }
      return UNKNOWN;
    }
    return UNKNOWN;
  }

  /** What's assigned to the variable declared by `d` (`x = expr`). */
  private assigned(d: SyntaxNode): Shape {
    const name = this.text(d);
    let s: Shape = UNKNOWN;
    for (const use of this.uses.get(name) ?? []) {
      const a = use.parent;
      if (a?.name !== "AssignmentExpression" || a.firstChild?.from !== use.from || use.nextSibling?.name !== "Equals") continue;
      if (this.resolve(name, use.from)?.from !== d.from) continue;
      s = mergeShapes(s, this.shape(a.lastChild));
    }
    return s;
  }

  /** A function parameter: from the array method the function is given to, or from calls. */
  private param(list: SyntaxNode, binding: SyntaxNode): Shape {
    const fn = list.parent;
    if (!fn || !FUNCTION.has(fn.name)) return UNKNOWN;
    const index = params(list).findIndex((p) => p.from === binding.from);
    if (index < 0) return UNKNOWN;
    // inline: xs.map((x) => ...)
    if (fn.parent?.name === "ArgList") return this.callbackParam(fn, index);
    // named: function f(a) {...} / const f = (a) => ...; look at how it's used
    const nameNode = fn.name === "FunctionDeclaration" ? fn.getChild("VariableDefinition") : fn.prevSibling?.name === "Equals" ? fn.prevSibling.prevSibling : null;
    if (nameNode?.name !== "VariableDefinition") return UNKNOWN;
    const name = this.text(nameNode);
    let s: Shape = UNKNOWN;
    for (const use of this.uses.get(name) ?? []) {
      if (this.resolve(name, use.from)?.from !== nameNode.from) continue;
      const parent = use.parent;
      if (parent?.name === "CallExpression" && parent.firstChild?.from === use.from) {
        const arg = items(parent.getChild("ArgList") ?? parent)[index];
        if (arg) s = mergeShapes(s, this.shape(arg));
      } else if (parent?.name === "ArgList") {
        s = mergeShapes(s, this.callbackParam(use, index));
      }
    }
    return s;
  }

  /** Parameter `index` of the function `fn` passed as an argument: `recv.method(fn)`. */
  private callbackParam(fn: SyntaxNode, index: number): Shape {
    const args = fn.parent!;
    const call = args.parent;
    const callee = call?.firstChild;
    if (call?.name !== "CallExpression" || callee?.name !== "MemberExpression") return UNKNOWN;
    const method = callee.lastChild?.name === "PropertyName" ? this.text(callee.lastChild) : "";
    const argv = items(args);
    if (argv[0]?.from !== fn.from) return UNKNOWN; // the callback is the first argument
    const recv = this.shape(callee.firstChild);
    if (recv.kind !== "array") return UNKNOWN;
    if (ELEMENT_CALLBACK.has(method)) return index === 0 ? recv.of : index === 1 ? NUMBER : index === 2 ? recv : UNKNOWN;
    if (method === "sort") return index < 2 ? recv.of : UNKNOWN;
    if (method === "reduce") return index === 0 ? (argv[1] ? this.shape(argv[1]) : recv.of) : index === 1 ? recv.of : index === 2 ? NUMBER : recv;
    return UNKNOWN;
  }

  /** What calling the function declared by `d` returns. */
  private functionResult(d: SyntaxNode): Shape {
    const holder = d.parent;
    let fn: SyntaxNode | null = null;
    if (holder?.name === "FunctionDeclaration") fn = holder;
    else if (holder?.name === "VariableDeclaration") {
      const init = initAfter(d);
      if (init && FUNCTION.has(init.name)) fn = init;
    }
    return fn ? this.callbackResult(fn) : UNKNOWN;
  }

  /** What a function (node, or a name bound to one) returns. */
  private callbackResult(f: SyntaxNode): Shape {
    if (f.name === "VariableName") {
      const d = this.resolve(this.text(f), f.from);
      return d ? this.functionResult(d) : UNKNOWN;
    }
    if (!FUNCTION.has(f.name)) return UNKNOWN;
    return this.once(`r${f.from}`, () => {
      const body = f.lastChild;
      if (!body) return UNKNOWN;
      if (body.name !== "Block") return this.shape(body); // (x) => expr
      let s: Shape = UNKNOWN;
      const c = body.cursor();
      // return statements of this function, not of nested ones
      const walk = (): void => {
        if (!c.firstChild()) return;
        do {
          if (FUNCTION.has(c.name)) continue;
          if (c.name === "ReturnStatement") {
            const e = c.node.firstChild?.nextSibling;
            if (e && e.name !== ";") s = mergeShapes(s, this.shape(e));
          } else walk();
        } while (c.nextSibling());
        c.parent();
      };
      walk();
      return s;
    });
  }
}

function treeOf(state: EditorState): SyntaxNode {
  return (ensureSyntaxTree(state, state.doc.length, 50) ?? syntaxTree(state)).topNode;
}

/** The shape of the value before the `.` (or `?.`) that ends at `dotEnd`, or null if there is
 *  no member expression there. */
export function shapeBeforeDot(state: EditorState, dotEnd: number, env: ShapeEnv = {}): Shape | null {
  const root = treeOf(state);
  const tok = root.resolveInner(dotEnd, -1);
  if ((tok.name !== "." && tok.name !== "?.") || tok.to !== dotEnd) return null;
  const member = tok.parent;
  if (member?.name !== "MemberExpression" || !member.firstChild || member.firstChild.to > tok.from) return null;
  return new Analysis(state, root, env).shape(member.firstChild);
}

/** The field of a known object at `pos` (a PropertyName after a dot), for hover. */
export function fieldAt(state: EditorState, pos: number, env: ShapeEnv = {}): { from: number; to: number; name: string; field: Field } | null {
  const root = treeOf(state);
  let node: SyntaxNode | null = root.resolveInner(pos, 1);
  if (node.name !== "PropertyName") node = root.resolveInner(pos, -1);
  if (node.name !== "PropertyName") return null;
  const member = node.parent;
  if (member?.name !== "MemberExpression" || !member.firstChild || member.lastChild?.from !== node.from) return null;
  const s = new Analysis(state, root, env).shape(member.firstChild);
  if (s.kind !== "object") return null;
  const name = state.sliceDoc(node.from, node.to);
  const field = fieldOf(s, name);
  return field ? { from: node.from, to: node.to, name, field } : null;
}
