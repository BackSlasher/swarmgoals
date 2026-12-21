// Drone JS subset: parse (acorn), validate against the subset, and compile to
// bytecode (./opcodes). Two passes over the AST:
//   1. analyse(): rejects everything outside the subset with a friendly message
//      and a line and column, checks const assignment and use-before-declaration,
//      and finds which local variables are captured by closures (those live in
//      boxes; all others in plain stack slots);
//   2. compile(): emits bytecode per function, with a line table, the source
//      text of member/call targets for runtime messages, and the scope ranges of
//      locals for the debugger.
// Every accepted program is valid JavaScript and means the same thing as it
// does in a JS engine running in strict mode (docs/jsvm.md lists the few
// places where the VM refuses at run time what JS would allow).
//
// Line events: a LINE instruction (free) starts every statement, and another
// one is emitted inside a statement whenever evaluation moves on to a later
// source line (a multi-line `if` condition, a chained call on the next line).
// The line table records, for every instruction, the line of the last LINE
// before it, so pauses, errors, budget stops and the call stack all report the
// same line.

import { parse, parseExpressionAt, type Node as AcornNode } from "acorn";
import { FORBIDDEN_GLOBALS, GLOBAL_FUNCTIONS, NAMESPACE_CONSTANTS, NAMESPACES, NATIVE_ID, NATIVES } from "./builtins";
import { MATH_ARITY, mathArgMessage } from "./values";
import * as O from "./opcodes";
import { apiMissingMessage, apiMissingReason, GAME_API } from "../engine/api";

// acorn's ESTree types are loose; the compiler reads nodes structurally.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;

export class CompileError extends Error {
  constructor(
    message: string,
    readonly line: number,
    readonly column: number,
    /** Length in source characters of the code the error is about, when it is more than a token (for the editor's underline). */
    readonly span?: number,
  ) {
    super(message);
  }
}

export interface LocalDebug {
  name: string;
  slot: number;
  boxed: boolean;
  /** Visible for pc in [start, end). */
  start: number;
  end: number;
}

export interface FuncProto {
  name: string;
  code: Int32Array;
  /** Source line per code word (0 = none). */
  lines: Int32Array;
  consts: unknown[];
  /** Parameter slots, the rest parameter included. */
  nparams: number;
  /** The last parameter is a rest parameter (`...xs`). */
  rest: boolean;
  /** Arguments a call must pass: up to the last parameter without a default (a rest parameter is never required). */
  minArgs: number;
  /** Source text of the parameter list, for messages ("a, b"). */
  params: string;
  /** Local slots (params included); the expression stack starts after them. */
  nslots: number;
  maxStack: number;
  /** Per upvalue: [kind, index] pairs; kind 0 = parent's slot (a box), 1 = parent's upvalue. */
  captures: Int32Array;
  upvalNames: string[];
  locals: LocalDebug[];
  /** Source text of the object or callee at member/call instructions, by pc. */
  desc: (string | undefined)[];
  /** Built-in helper (array methods): hidden from the debugger and line reports. */
  prelude: boolean;
  line: number;
  /** A function expression or arrow: the line it starts on, where breakpoints don't fire inside it
   *  (they belong to the enclosing statement on that line; docs/jsvm.md section 7). 0 otherwise. */
  inlineLine: number;
  /** Source text of the function (String(f)); undefined for prelude helpers. */
  source: string | undefined;
  /** Index in Program.protos (-1: the top level). */
  index: number;
}

export interface Program {
  main: FuncProto;
  protos: FuncProto[];
  /** Top-level bindings of the script, by global index. */
  globals: string[];
  globalKinds: ("let" | "const" | "function")[];
}

// ---------------------------------------------------------------------------
// Friendly messages for what the subset leaves out.

const UNSUPPORTED: Record<string, string> = {
  ThisExpression: "`this` is not supported: pass values to functions as arguments instead",
  ClassDeclaration: "`class` is not supported: use plain objects `{}` and functions",
  ClassExpression: "`class` is not supported: use plain objects `{}` and functions",
  NewExpression: "`new` is not supported: use literals such as `[]` and `{}`",
  AwaitExpression: "`await` is not supported: step() runs once per tick, so keep state in variables between ticks",
  YieldExpression: "generators (`yield`) are not supported",
  TryStatement: "`try` is not supported: an error stops the run and is shown with its line",
  ThrowStatement: "`throw` is not supported: an error stops the run and is shown with its line",
  WithStatement: "`with` is not supported",
  ForInStatement: "`for ... in` is not supported: use `for (const k of Object.keys(obj))`",
  DebuggerStatement: "`debugger` is not supported: click the line number to set a breakpoint",
  SequenceExpression: "the comma operator is not supported: write separate statements",
  TaggedTemplateExpression: "tagged templates are not supported",
  ImportExpression: "drones cannot load modules",
  ImportDeclaration: "drones cannot load modules",
  ExportNamedDeclaration: "drones cannot export anything",
  ExportDefaultDeclaration: "drones cannot export anything",
  MetaProperty: "`new.target` and `import.meta` are not supported",
  SpreadElement: "spread (`...`) is not supported here",
  RestElement: "rest elements (`...`) are not supported here",
  AssignmentPattern: "default values are not supported here",
  ObjectPattern: "destructuring is supported in `let` / `const` declarations, parameters, `for ... of` and plain `[a, b] = ...` assignments",
  ArrayPattern: "destructuring is supported in `let` / `const` declarations, parameters, `for ... of` and plain `[a, b] = ...` assignments",
};

const BINARY: Record<string, number> = {
  "+": O.ADD, "-": O.SUB, "*": O.MUL, "/": O.DIV, "%": O.MOD, "**": O.POW,
  "<": O.LT, "<=": O.LE, ">": O.GT, ">=": O.GE, "===": O.SEQ, "!==": O.SNE, in: O.IN,
};

const BINARY_REJECT: Record<string, string> = {
  "==": "use `===` instead of `==` (`==` converts types in surprising ways)",
  "!=": "use `!==` instead of `!=` (`!=` converts types in surprising ways)",
  instanceof: "`instanceof` is not supported: use `Array.isArray(x)` or `typeof`",
  "&": "bitwise operators are not supported",
  "|": "bitwise operators are not supported (did you mean `||`?)",
  "^": "bitwise operators are not supported",
  "<<": "bitwise operators are not supported",
  ">>": "bitwise operators are not supported",
  ">>>": "bitwise operators are not supported",
};

const COMPOUND: Record<string, number> = { "+=": O.ADD, "-=": O.SUB, "*=": O.MUL, "/=": O.DIV, "%=": O.MOD, "**=": O.POW };

const NO_NAMES: ReadonlySet<string> = new Set();

const MATH_FUNCS = NATIVES.filter((d) => d.name.startsWith("Math.")).map((d) => d.name.slice(5));

const LOOPS = new Set(["WhileStatement", "DoWhileStatement", "ForStatement", "ForOfStatement"]);

/** Other names to suggest when a declaration would hide a builtin (the no-shadowing rule). */
const BUILTIN_RENAMES: Record<string, string> = {
  id: "`me` or `myId`", pos: "`p` or `here`", move: "`dir` or `delta`", stop: "`halt` or `done`", neighbors: "`ns` or `near`", sense: "`seen` or `around`", route: "`steps` or `way`",
  lift: "`raise` or `pickUp`", drop: "`putDown` or `release`", carrying: "`load` or `cargo`",
  broadcast: "`msg` or `sent`", light: "`color` or `rgb`", status: "`label` or `state`", log: "`entry` or `note`",
  plan: "`p` or `layout`", random: "`r` or `roll`", Math: "`m` or `maths`", Object: "`obj` or `o`", Array: "`arr` or `list`",
  Number: "`n` or `num`", String: "`s` or `str`", JSON: "`json` or `text`", parseInt: "`toInt` or `n`", parseFloat: "`toFloat` or `x`",
  same: "`equal` or `isSame`", assert: "`check` or `ensure`",
};

function fail(node: N, message: string, whole = false): never {
  const loc = node?.loc?.start ?? { line: 1, column: 0 };
  throw new CompileError(message, loc.line, loc.column + 1, whole ? node.end - node.start : undefined);
}

/** Source text of a node for messages: whitespace collapsed, cut to 40 characters. */
function snippet(src: string, node: N): string {
  const t = src.slice(node.start, node.end).replace(/\s+/g, " ");
  return t.length > 40 ? t.slice(0, 37) + "..." : t;
}

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i]![j] = Math.min(dp[i - 1]![j]! + 1, dp[i]![j - 1]! + 1, dp[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length]![b.length]!;
}

export function suggest(name: string, candidates: Iterable<string>): string | null {
  let best: string | null = null;
  let bestD = name.length <= 3 ? 1 : 2;
  for (const c of candidates) {
    if (c === name || (name.length === 1 && c.length === 1)) continue; // `r` for `x` is noise, `dx` for `x` is not
    const d = c.toLowerCase() === name.toLowerCase() ? 0 : editDistance(name, c);
    if (d <= bestD && (best === null || d < bestD)) {
      best = c;
      bestD = d;
    }
  }
  return best;
}

const propKey = (prop: N): string => (prop.key.type === "Identifier" ? prop.key.name : String(prop.key.value));

// ---------------------------------------------------------------------------
// Pass 1: validation and capture analysis

interface ABinding {
  name: string;
  node: N;
  kind: "let" | "const" | "function" | "param";
  fn: AFn;
  declEnd: number;
  global: boolean;
  /** `const name = init`: what it is bound to, for the certain-array check. */
  init?: N;
}
interface AFn {
  parent: AFn | null;
}
interface AScope {
  vars: Map<string, ABinding>;
  fn: AFn;
  global: boolean;
  parent: AScope | null;
}

/** Names a declaration statement introduces: [id node, kind, end of its declaration]. */
function declaredIds(stmt: N): [N, ABinding["kind"], number][] {
  if (stmt.type === "FunctionDeclaration") return [[stmt.id, "function", stmt.start]];
  if (stmt.type !== "VariableDeclaration") return [];
  const out: [N, ABinding["kind"], number][] = [];
  for (const d of stmt.declarations) for (const [id, end] of patternIds(d.id, d.end)) out.push([id, stmt.kind, end]);
  return out;
}

/** Identifiers bound by a pattern, each with the end of the element that binds it. */
function patternIds(p: N, end: number): [N, number][] {
  if (!p) return [];
  switch (p.type) {
    case "Identifier":
      return [[p, end]];
    case "AssignmentPattern":
      return patternIds(p.left, p.end);
    case "ArrayPattern": {
      const out: [N, number][] = [];
      p.elements.forEach((el: N, i: number) => {
        if (el === null) return;
        if (el.type === "RestElement") {
          if (i !== p.elements.length - 1) fail(el, "a rest element must be last");
          out.push(...patternIds(el.argument, el.end));
        } else out.push(...patternIds(el, el.end));
      });
      return out;
    }
    case "ObjectPattern": {
      const out: [N, number][] = [];
      for (const prop of p.properties) {
        if (prop.type === "RestElement") {
          if (prop.argument.type !== "Identifier") fail(prop.argument, "the rest of an object pattern must be a plain name: `{ a, ...rest }`");
          out.push([prop.argument, prop.end]);
          continue;
        }
        if (prop.computed) fail(prop, "computed keys in destructuring are not supported");
        if (propKey(prop) === "__proto__") fail(prop, "`__proto__` is not supported");
        out.push(...patternIds(prop.value, prop.end));
      }
      return out;
    }
    case "MemberExpression":
      fail(p, "destructure into variables (`let [a, b] = ...`), then assign the fields");
    // falls through (fail never returns)
    default:
      fail(p, `${p.type} is not supported here`);
  }
}

/** Why a browser or Node global isn't there (FORBIDDEN_GLOBALS), pointing only at
 *  built-ins the level's drones have: `fetch` suggests broadcast() only where there is one. */
export function forbiddenReason(name: string, gated: ReadonlySet<string>): string {
  if (name === "fetch") {
    const radio = ["broadcast", "neighbors"].filter((n) => !gated.has(n)).map((n) => `\`${n}()\``);
    return radio.length ? `drones have no network: use ${radio.join(" and ")}` : "drones have no network";
  }
  if (name === "console" && gated.has("log")) return "drones have no console";
  return FORBIDDEN_GLOBALS.get(name) ?? "it isn't available";
}

class Analyzer {
  readonly captured = new Set<N>();
  /** The built-in prelude (prelude.ts) is exempt from the no-shadowing rule and the certain-mistake checks. */
  constructor(
    private readonly src: string,
    private readonly prelude = false,
    /** Game built-ins the level's robots lack (LevelConfig.api): naming one is a load error. */
    private readonly gated: ReadonlySet<string> = NO_NAMES,
  ) {
    this.scope = { vars: new Map(), fn: this.fn, global: true, parent: null };
  }

  private fn: AFn = { parent: null };
  private scope: AScope;
  private loopDepth = 0;
  private breakDepth = 0;
  private inFunction = false;

  program(ast: N): void {
    this.hoist(ast.body, this.scope);
    for (const s of ast.body) this.stmt(s);
  }

  private hoist(body: N[], scope: AScope): ABinding[] {
    const out: ABinding[] = [];
    for (const s of body) {
      if (s.type === "VariableDeclaration" && s.kind === "var") fail(s, "`var` is not supported: use `let` (or `const` if it never changes)");
      for (const [id, kind, end] of declaredIds(s)) {
        const name: string = id.name;
        this.checkDeclName(id);
        if (scope.vars.has(name)) fail(id, `\`${name}\` is already declared in this scope`);
        this.checkShadow(id, scope.parent);
        const b: ABinding = { name, node: id, kind, fn: scope.fn, declEnd: end, global: scope.global };
        if (kind === "const") b.init = s.declarations.find((d: N) => d.id === id)?.init ?? undefined;
        scope.vars.set(name, b);
        out.push(b);
      }
    }
    return out;
  }

  private checkDeclName(id: N): void {
    const name: string = id.name;
    if (name === "undefined" || name === "NaN" || name === "Infinity") fail(id, `\`${name}\` cannot be redeclared`);
    if (FORBIDDEN_GLOBALS.has(name) && name !== "self" && name !== "global") fail(id, `\`${name}\` is a reserved name here: ${forbiddenReason(name, this.gated)}`);
  }

  /** No shadowing: a declaration may not hide a name visible from an enclosing scope
   *  (declared anywhere in it, before or after) or a builtin. Sibling scopes may reuse names. */
  private checkShadow(id: N, outer: AScope | null): void {
    if (this.prelude) return;
    const name: string = id.name;
    for (let s = outer; s; s = s.parent) {
      const b = s.vars.get(name);
      if (b) fail(id, `\`${name}\` is already declared on line ${b.node.loc.start.line}, in an enclosing scope. Give this one a different name.`);
    }
    const rename = BUILTIN_RENAMES[name] ?? `\`my${name[0]!.toUpperCase()}${name.slice(1)}\``;
    // A built-in this level lacks keeps its name: code carried to the level that has it would break there.
    if (this.gated.has(name)) fail(id, `\`${name}\` is the name of a drone built-in (${apiMissingReason(name)}); pick another name, like ${rename}`);
    if (GLOBAL_FUNCTIONS.has(name) || NAMESPACES.has(name)) fail(id, `\`${name}\` is a built-in; pick another name, like ${rename}`);
  }

  private withScope(fn: () => void, body?: N[], onHoist?: (bs: ABinding[]) => void): void {
    const scope: AScope = { vars: new Map(), fn: this.fn, global: false, parent: this.scope };
    this.scope = scope;
    if (body) {
      const bs = this.hoist(body, scope);
      onHoist?.(bs);
    }
    try {
      fn();
    } finally {
      this.scope = scope.parent!;
    }
  }

  private resolve(name: string): ABinding | null {
    for (let s: AScope | null = this.scope; s; s = s.parent) {
      const b = s.vars.get(name);
      if (b) return b;
    }
    return null;
  }

  private ref(id: N): void {
    const name: string = id.name;
    const b = this.resolve(name);
    if (!b) {
      if (FORBIDDEN_GLOBALS.has(name)) fail(id, `\`${name}\` is not available: ${forbiddenReason(name, this.gated)}`);
      if (this.gated.has(name)) fail(id, apiMissingMessage(name));
      return; // builtin, or undefined (a runtime ReferenceError, as in JS)
    }
    if (b.fn !== this.fn) {
      if (!b.global) this.captured.add(b.node);
    } else if (b.kind !== "function" && id.start < b.declEnd) {
      fail(id, `\`${name}\` is used before its declaration`);
    }
  }

  private assignTarget(t: N): void {
    if (t.type === "Identifier") {
      const b = this.resolve(t.name);
      if (!b) {
        if (this.gated.has(t.name)) fail(t, apiMissingMessage(t.name));
        if (GLOBAL_FUNCTIONS.has(t.name) || NAMESPACES.has(t.name)) fail(t, `\`${t.name}\` is built in and cannot be assigned`);
        if (t.name === "undefined" || t.name === "NaN" || t.name === "Infinity") fail(t, `\`${t.name}\` cannot be assigned`);
      } else if (b.kind === "const") fail(t, `\`${t.name}\` is a constant: declare it with \`let\` to change it`);
      else if (b.kind === "function") fail(t, `\`${t.name}\` is a function declaration: declare it with \`let\` to replace it`);
      this.ref(t);
      return;
    }
    if (t.type === "MemberExpression") {
      if (t.optional) fail(t, "cannot assign to an optional chain (`?.`)");
      return this.expr(t);
    }
    fail(t, UNSUPPORTED[t.type] ?? `cannot assign to ${t.type}`);
  }

  /** Default values (and computed parts) of a pattern, in evaluation order. */
  private patternExprs(p: N): void {
    switch (p.type) {
      case "AssignmentPattern":
        this.expr(p.right);
        return this.patternExprs(p.left);
      case "ArrayPattern":
        for (const el of p.elements) if (el) this.patternExprs(el.type === "RestElement" ? el.argument : el);
        return;
      case "ObjectPattern":
        for (const prop of p.properties) this.patternExprs(prop.type === "RestElement" ? prop.argument : prop.value);
        return;
    }
  }

  private stmt(s: N): void {
    switch (s.type) {
      case "EmptyStatement":
        return;
      case "ExpressionStatement":
        if (s.directive) return; // "use strict"
        return this.expr(s.expression);
      case "VariableDeclaration":
        for (const d of s.declarations) {
          if (d.init) this.expr(d.init);
          else if (d.id.type !== "Identifier") fail(d, "destructuring needs a value: `const [x, y] = ...`");
          else fail(d, `give \`${d.id.name}\` a starting value, e.g. \`let ${d.id.name} = 0\` or \`let ${d.id.name} = null\``);
          this.patternExprs(d.id);
        }
        return;
      case "FunctionDeclaration":
        return this.func(s);
      case "BlockStatement":
        return this.withScope(() => s.body.forEach((x: N) => this.stmt(x)), s.body);
      case "IfStatement":
        this.expr(s.test);
        this.nested(s.consequent);
        if (s.alternate) this.nested(s.alternate);
        return;
      case "WhileStatement":
        this.expr(s.test);
        return this.loop(() => this.nested(s.body));
      case "DoWhileStatement":
        this.loop(() => this.nested(s.body));
        return this.expr(s.test);
      case "ForStatement":
        return this.withScope(
          () => {
            if (s.init) {
              if (s.init.type === "VariableDeclaration") this.stmt(s.init);
              else this.expr(s.init);
            }
            if (s.test) this.expr(s.test);
            if (s.update) this.expr(s.update);
            this.loop(() => this.nested(s.body));
          },
          s.init?.type === "VariableDeclaration" ? [s.init] : [],
        );
      case "ForOfStatement":
        if (s.await) fail(s, UNSUPPORTED.AwaitExpression!);
        if (s.left.type !== "VariableDeclaration") fail(s.left, "declare the loop variable: `for (const x of list)`");
        if (s.left.kind === "var") fail(s.left, "`var` is not supported: use `const` (or `let`)");
        this.expr(s.right);
        return this.withScope(
          () => {
            this.patternExprs(s.left.declarations[0].id);
            this.loop(() => this.nested(s.body));
          },
          [{ ...s.left, declarations: s.left.declarations.map((d: N) => ({ ...d, end: d.start })) }],
        );
      case "SwitchStatement": {
        this.expr(s.discriminant);
        const all = s.cases.flatMap((c: N) => c.consequent);
        this.breakDepth++;
        try {
          // let/const in cases are boxed: a case can jump past a declaration, and the box's TDZ check catches the use
          return this.withScope(
            () => {
              for (const c of s.cases) {
                if (c.test) this.expr(c.test);
                for (const x of c.consequent) this.stmt(x);
              }
            },
            all,
            (bs) => bs.forEach((b) => b.kind !== "function" && this.captured.add(b.node)),
          );
        } finally {
          this.breakDepth--;
        }
      }
      case "LabeledStatement":
        if (s.body.type === "FunctionDeclaration") fail(s, "labels on functions are not supported");
        if (LOOPS.has(s.body.type) || s.body.type === "SwitchStatement" || s.body.type === "LabeledStatement") return this.stmt(s.body);
        return this.nested(s.body);
      case "BreakStatement":
        if (!s.label && this.breakDepth === 0) fail(s, "`break` is only allowed inside a loop or a `switch`");
        return;
      case "ContinueStatement":
        if (this.loopDepth === 0) fail(s, "`continue` is only allowed inside a loop");
        return;
      case "ReturnStatement":
        if (!this.inFunction) fail(s, "`return` is only allowed inside a function");
        if (s.argument) this.expr(s.argument);
        return;
      default:
        fail(s, UNSUPPORTED[s.type] ?? `${s.type} is not supported`);
    }
  }

  /** A statement in a position where a declaration needs its own block. */
  private nested(s: N): void {
    if (s.type === "VariableDeclaration" || s.type === "FunctionDeclaration") fail(s, "wrap this declaration in braces `{ ... }`");
    this.stmt(s);
  }

  private loop(fn: () => void): void {
    this.loopDepth++;
    this.breakDepth++;
    try {
      fn();
    } finally {
      this.loopDepth--;
      this.breakDepth--;
    }
  }

  private func(f: N): void {
    if (f.async) fail(f, "`async` functions are not supported: step() runs once per tick, so keep state in variables between ticks");
    if (f.generator) fail(f, UNSUPPORTED.YieldExpression!);
    const outerFn = this.fn,
      outerLoop = this.loopDepth,
      outerBreak = this.breakDepth,
      outerIn = this.inFunction;
    this.fn = { parent: outerFn };
    this.loopDepth = 0;
    this.breakDepth = 0;
    this.inFunction = true;
    const scope: AScope = { vars: new Map(), fn: this.fn, global: false, parent: this.scope };
    this.scope = scope;
    try {
      f.params.forEach((p: N, i: number) => {
        if (p.type === "RestElement" && i !== f.params.length - 1) fail(p, "a rest parameter must be last");
        for (const [id] of patternIds(p.type === "RestElement" ? p.argument : p, p.end)) {
          this.checkDeclName(id);
          if (scope.vars.has(id.name)) fail(id, `duplicate parameter \`${id.name}\``);
          this.checkShadow(id, scope.parent);
          // a parameter is in its temporal dead zone until its own position: `(a = b, b) => ...` is an error
          scope.vars.set(id.name, { name: id.name, node: id, kind: "param", fn: this.fn, declEnd: p.end, global: false });
        }
      });
      // default values see the parameters, not the body's declarations
      for (const p of f.params) this.patternExprs(p.type === "RestElement" ? p.argument : p);
      if (f.body.type === "BlockStatement") {
        this.hoist(f.body.body, scope);
        for (const s of f.body.body) this.stmt(s);
      } else this.expr(f.body);
    } finally {
      this.scope = scope.parent!;
      this.fn = outerFn;
      this.loopDepth = outerLoop;
      this.breakDepth = outerBreak;
      this.inFunction = outerIn;
    }
  }

  private spreadable(list: N[], holeMsg: string | null, node: N): void {
    for (const el of list) {
      if (el === null) {
        if (holeMsg) fail(node, holeMsg);
        continue;
      }
      this.expr(el.type === "SpreadElement" ? el.argument : el);
    }
  }

  private expr(e: N): void {
    switch (e.type) {
      case "Identifier":
        if (NAMESPACES.has(e.name) && !GLOBAL_FUNCTIONS.has(e.name) && !this.resolve(e.name))
          fail(e, `\`${e.name}\` can only be used through its members, such as \`${e.name === "Math" ? "Math.floor(x)" : e.name === "Object" ? "Object.keys(obj)" : e.name === "JSON" ? "JSON.stringify(x)" : "Array.isArray(x)"}\``);
        return this.ref(e);
      case "Literal":
        if (e.regex) fail(e, "regular expressions are not supported");
        if (typeof e.value === "bigint") fail(e, "BigInt literals are not supported");
        return;
      case "TemplateLiteral":
        return e.expressions.forEach((x: N) => this.expr(x));
      case "ArrayExpression":
        return this.spreadable(e.elements, "holes in array literals are not supported", e);
      case "ObjectExpression":
        for (const p of e.properties) {
          if (p.type === "SpreadElement") {
            this.expr(p.argument);
            continue;
          }
          if (p.kind === "get" || p.kind === "set") fail(p, "getters and setters are not supported");
          if (p.method) fail(p, `methods are not supported: write \`${p.key.name ?? "name"}: (...) => ...\``);
          if (p.computed) fail(p, "computed keys `[k]: v` are not supported: create the object, then set `obj[k] = v`");
          if (propKey(p) === "__proto__") fail(p, "`__proto__` is not supported");
          this.expr(p.value);
        }
        return;
      case "ChainExpression":
        return this.expr(e.expression);
      case "MemberExpression":
        if (e.object.type === "Identifier" && NAMESPACES.has(e.object.name) && !this.resolve(e.object.name)) {
          if (e.computed) fail(e, `use \`${e.object.name}.name\`, not \`${e.object.name}[...]\``);
          if (e.optional) fail(e, `\`${e.object.name}\` is always there: use \`${e.object.name}.${e.property.name}\``);
          return this.namespaceMember(e, false);
        }
        if (e.object.type === "Super") fail(e, "`super` is not supported");
        if (e.property.type === "PrivateIdentifier") fail(e, "private names are not supported");
        if (!e.computed && e.property.name === "__proto__") fail(e.property, "`__proto__` is not supported");
        this.expr(e.object);
        if (e.computed) this.expr(e.property);
        return;
      case "CallExpression":
        if (e.callee.type === "Super") fail(e, "`super` is not supported");
        if (e.callee.type === "MemberExpression" && !e.callee.computed && e.callee.object.type === "Identifier" && NAMESPACES.has(e.callee.object.name) && !this.resolve(e.callee.object.name)) {
          if (e.callee.optional) fail(e, `\`${e.callee.object.name}\` is always there: drop the \`?.\``);
          this.namespaceMember(e.callee, true);
          if (e.callee.object.name === "Math") this.mathArgs(e);
        } else this.expr(e.callee);
        return this.spreadable(e.arguments, null, e);
      case "ArrowFunctionExpression":
      case "FunctionExpression":
        return this.func(e);
      case "UnaryExpression":
        if (e.operator === "delete") fail(e, "`delete` is not supported: set the field to `null`, or build a new object");
        if (e.operator === "void") fail(e, "`void` is not supported: use `undefined`");
        if (e.operator === "~") fail(e, "bitwise operators are not supported");
        // `typeof random` where the level lacks random() is a load error like any other mention (the strict choice:
        // a drone can't test for a built-in it will never have). Other undeclared names are "undefined", as in JS.
        if (e.operator === "typeof" && e.argument.type === "Identifier" && !this.resolve(e.argument.name) && !this.gated.has(e.argument.name)) return;
        return this.expr(e.argument);
      case "BinaryExpression":
        if (BINARY_REJECT[e.operator]) fail(e, BINARY_REJECT[e.operator]!);
        if (e.operator === "===" || e.operator === "!==") this.literalCompare(e);
        if (e.left.type === "PrivateIdentifier") fail(e, "private names are not supported");
        this.expr(e.left);
        return this.expr(e.right);
      case "LogicalExpression":
        this.expr(e.left);
        return this.expr(e.right);
      case "ConditionalExpression":
        this.expr(e.test);
        this.expr(e.consequent);
        return this.expr(e.alternate);
      case "AssignmentExpression":
        if (e.operator !== "=" && !COMPOUND[e.operator]) fail(e, `\`${e.operator}\` is not supported: write it out, e.g. \`x = x ${e.operator.slice(0, -1)} y\``);
        if (e.left.type === "ObjectPattern" || e.left.type === "ArrayPattern") {
          this.expr(e.right);
          for (const [id] of patternIds(e.left, e.left.end)) this.assignTarget(id);
          return this.patternExprs(e.left);
        }
        this.expr(e.right);
        return this.assignTarget(e.left);
      case "UpdateExpression":
        return this.assignTarget(e.argument);
      case "ParenthesizedExpression":
        return this.expr(e.expression);
      default:
        fail(e, UNSUPPORTED[e.type] ?? `${e.type} is not supported`);
    }
  }

  // ---- certain mistakes (docs/jsvm.md, section 1): flagged only when the compiler can be sure

  /** Is `e` certainly an array? A literal; the result of .map, .filter or .flat (on anything: strings and
   *  numbers have none of them), or of .slice or .concat on a certain array (strings have those too);
   *  Object.keys, values or entries; neighbors() or pos(); or a const bound to one of those. */
  private isArray(e: N, depth = 0): boolean {
    while (e.type === "ParenthesizedExpression") e = e.expression;
    if (depth > 20) return false;
    if (e.type === "ArrayExpression") return true;
    if (e.type === "Identifier") {
      const b = this.resolve(e.name);
      return !!b && b.kind === "const" && b.init !== undefined && this.isArray(b.init, depth + 1);
    }
    if (e.type !== "CallExpression" || e.optional) return false;
    const c = e.callee;
    if (c.type === "Identifier") return (c.name === "neighbors" || c.name === "pos") && !this.resolve(c.name);
    if (c.type !== "MemberExpression" || c.computed || c.optional) return false;
    const m: string = c.property.name;
    if (c.object.type === "Identifier" && c.object.name === "Object" && !this.resolve("Object")) return m === "keys" || m === "values" || m === "entries";
    if (m === "map" || m === "filter" || m === "flat") return true;
    return (m === "slice" || m === "concat") && this.isArray(c.object, depth + 1);
  }

  /** An array passed straight to a Math function: the run-time error (builtins.ts), at compile time. */
  private mathArgs(e: N): void {
    if (this.prelude || e.arguments.some((a: N) => a.type === "SpreadElement")) return;
    const fn = `Math.${e.callee.property.name}`;
    const arity = MATH_ARITY[e.callee.property.name] ?? -1;
    const n = arity < 0 ? e.arguments.length : Math.min(arity, e.arguments.length);
    for (let i = 0; i < n; i++) {
      if (this.isArray(e.arguments[i])) {
        fail(e.arguments[i], mathArgMessage(fn, "an array", i, e.arguments.length, e.arguments.map((a: N) => snippet(this.src, a))), true);
      }
    }
  }

  /** `x === [1, -1]`, `{} !== y`: a fresh array or object is never identical to anything. */
  private literalCompare(e: N): void {
    if (this.prelude) return;
    const strip = (x: N): N => (x.type === "ParenthesizedExpression" ? strip(x.expression) : x);
    const l = strip(e.left),
      r = strip(e.right);
    const isLit = (x: N): boolean => x.type === "ArrayExpression" || x.type === "ObjectExpression";
    if (!isLit(l) && !isLit(r)) return;
    const arrays = l.type === "ArrayExpression" || r.type === "ArrayExpression";
    const eq = e.operator === "===";
    const t = (x: N): string | null => {
      const s = snippet(this.src, x);
      return s.endsWith("...") || x.type === "ArrayExpression" || x.type === "ObjectExpression" || x.type === "SpreadElement" ? null : s;
    };
    const simple = (x: N): boolean => x.type === "Identifier" || (x.type === "MemberExpression" && !x.optional && simple(x.object));
    // pairs [left, right] of the comparison the player meant, if we can write it out
    let pairs: [string | null, string | null][] | null = null;
    if (l.type === "ArrayExpression" && r.type === "ArrayExpression") {
      if (l.elements.length === r.elements.length && l.elements.length > 0 && l.elements.length <= 4 && l.elements.every((x: N) => x)) pairs = l.elements.map((x: N, i: number) => [t(x), r.elements[i] ? t(r.elements[i]) : null]);
    } else {
      const lit = isLit(l) ? l : r;
      const other = lit === l ? r : l;
      const o = simple(other) ? t(other) : null;
      if (o !== null && lit.type === "ArrayExpression" && lit.elements.length > 0 && lit.elements.length <= 4 && lit.elements.every((x: N) => x)) {
        pairs = lit.elements.map((x: N, i: number) => [`${o}[${i}]`, t(x)]);
      } else if (o !== null && lit.type === "ObjectExpression" && lit.properties.length > 0 && lit.properties.length <= 4 && lit.properties.every((p: N) => p.type === "Property" && !p.computed && p.key.type === "Identifier")) {
        pairs = lit.properties.map((p: N) => [`${o}.${p.key.name}`, t(p.value)]);
      }
    }
    const example =
      pairs && pairs.every(([a, b]) => a !== null && b !== null)
        ? pairs.map(([a, b]) => `${a} ${e.operator} ${b}`).join(eq ? " && " : " || ")
        : arrays
          ? eq ? "n.dx === 1 && n.dy === -1" : "n.dx !== 1 || n.dy !== -1"
          : eq ? "p.x === 1 && p.y === 2" : "p.x !== 1 || p.y !== 2";
    // same(left, right) when both can be written out
    const [lt, rt] = [snippet(this.src, l), snippet(this.src, r)];
    const sameCall = `${eq ? "" : "!"}same(${lt.endsWith("...") || rt.endsWith("...") ? "a, b" : `${lt}, ${rt}`})`;
    fail(e, `this is always ${eq ? "false" : "true"}: ${arrays ? "arrays" : "objects"} are compared by identity, not contents. Compare the ${arrays ? "elements" : "fields"}, e.g. \`${example}\`, or use \`${sameCall}\`.`, true);
  }

  private namespaceMember(m: N, call: boolean): void {
    const full = `${m.object.name}.${m.property.name}`;
    if (full === "Math.random") {
      if (this.gated.has("random")) fail(m, `\`Math.random()\` is not available, and neither is \`random()\` here: ${apiMissingReason("random")}`);
      fail(m, "`Math.random()` is not available: use `random()`, which is seeded per drone so every run repeats exactly");
    }
    if (NATIVE_ID.has(full)) return;
    if (!call && NAMESPACE_CONSTANTS.has(full)) return;
    if (m.object.name === "Math") fail(m, `\`${full}\` is not available. Math has: ${MATH_FUNCS.join(", ")}, PI and E (they give exactly the same result on every machine)`);
    fail(m, `\`${full}\` is not available`);
  }
}

// ---------------------------------------------------------------------------
// Pass 2: code generation

interface CBinding {
  name: string;
  kind: "let" | "const" | "function" | "param";
  where: "slot" | "box" | "global";
  index: number;
  fs: FnState;
  debug: LocalDebug | null;
}
interface CScope {
  vars: Map<string, CBinding>;
  startSlot: number;
  global: boolean;
  parent: CScope | null;
}
interface LoopCtx {
  kind: "loop" | "switch" | "block";
  labels: string[];
  breaks: number[];
  continues: number[];
}

class FnState {
  code: number[] = [];
  lines: number[] = [];
  desc: (string | undefined)[] = [];
  consts: unknown[] = [];
  private constIdx = new Map<unknown, number>();
  nslots = 0;
  maxSlots = 0;
  depth = 0;
  maxDepth = 0;
  captures: number[] = [];
  upvalNames: string[] = [];
  upvalOf = new Map<CBinding, number>();
  locals: LocalDebug[] = [];
  loops: LoopCtx[] = [];
  /** Labels waiting for the next loop/switch statement. */
  pendingLabels: string[] = [];
  /** The current line event: recorded for every instruction emitted. */
  line = 0;
  scope: CScope;

  constructor(
    readonly parent: FnState | null,
    readonly name: string,
    readonly prelude: boolean,
    outerScope: CScope | null,
  ) {
    this.scope = { vars: new Map(), startSlot: 0, global: false, parent: outerScope };
  }

  get pc(): number {
    return this.code.length;
  }

  k(v: unknown): number {
    const key = typeof v === "number" && Object.is(v, -0) ? "-0" : v;
    let i = this.constIdx.get(key);
    if (i === undefined) {
      i = this.consts.length;
      this.consts.push(v);
      if (typeof v !== "object" || v === null) this.constIdx.set(key, i);
    }
    return i;
  }

  /** Last emitted op and where, and the last position a jump targets (peephole guards). */
  private lastOp = -1;
  private lastAt = -1;
  private labelAt = -1;

  emit(op: number, ...args: number[]): number {
    const at = this.code.length;
    // Peephole: INT n; ADD|SUB|MUL|MOD  ->  ADDI|SUBI|MULI|MODI n
    if (this.lastOp === O.INT && this.lastAt === at - 2 && this.labelAt !== at && FUSE_INT[op] !== undefined) {
      this.code[at - 2] = FUSE_INT[op]!;
      this.lastOp = FUSE_INT[op]!;
      this.adjust(-1);
      return at - 2;
    }
    this.lastOp = op;
    this.lastAt = at;
    this.code.push(op, ...args);
    for (let i = 0; i <= args.length; i++) this.lines.push(this.prelude ? 0 : this.line);
    this.adjust(stackEffect(op, args));
    return at;
  }

  adjust(d: number): void {
    this.depth += d;
    if (this.depth > this.maxDepth) this.maxDepth = this.depth;
  }

  /** Emit a jump; returns the operand position to patch. */
  jump(op: number): number {
    const at = this.code.length;
    // Peephole: LT|LE|GT|GE|SEQ|SNE; JF  ->  JLT|... (pop two, jump if false)
    if (op === O.JF && this.lastAt === at - 1 && this.labelAt !== at && FUSE_JF[this.lastOp] !== undefined) {
      this.code[at - 1] = FUSE_JF[this.lastOp]!;
      this.lastOp = this.code[at - 1]!;
      this.code.push(-1);
      this.lines.push(this.prelude ? 0 : this.line);
      this.adjust(-1);
      return at;
    }
    return this.emit(op, -1) + 1;
  }

  /** Mark the current position as a jump target. */
  label(): number {
    this.labelAt = this.code.length;
    return this.labelAt;
  }

  patch(at: number, target = this.pc): void {
    if (target === this.pc) this.labelAt = target;
    this.code[at] = target;
  }

  allocSlot(): number {
    const s = this.nslots++;
    if (this.nslots > this.maxSlots) this.maxSlots = this.nslots;
    return s;
  }
}

const FUSE_INT: Record<number, number> = { [O.ADD]: O.ADDI, [O.SUB]: O.SUBI, [O.MUL]: O.MULI, [O.MOD]: O.MODI };
const FUSE_JF: Record<number, number> = { [O.LT]: O.JLT, [O.LE]: O.JLE, [O.GT]: O.JGT, [O.GE]: O.JGE, [O.SEQ]: O.JSEQ, [O.SNE]: O.JSNE };

/** Does `node` assign to the plain name `name` anywhere (so `name += node` can't read `name` late)? */
function assignsTo(node: N, name: string): boolean {
  if (node === null || typeof node !== "object") return false;
  if ((node.type === "AssignmentExpression" && node.left.type === "Identifier" && node.left.name === name) || (node.type === "UpdateExpression" && node.argument.type === "Identifier" && node.argument.name === name)) return true;
  if (node.type === "AssignmentExpression" && (node.left.type === "ArrayPattern" || node.left.type === "ObjectPattern") && patternIds(node.left, 0).some(([id]) => id.name === name)) return true;
  for (const k of Object.keys(node)) {
    if (k === "loc") continue;
    const v = node[k];
    if (Array.isArray(v) ? v.some((x) => assignsTo(x, name)) : v && typeof v === "object" && typeof v.type === "string" && assignsTo(v, name)) return true;
  }
  return false;
}

function stackEffect(op: number, a: number[]): number {
  switch (op) {
    case O.CONST: case O.UNDEF: case O.NULL: case O.TRUE: case O.FALSE: case O.INT: case O.LOAD: case O.LOADB:
    case O.LOADU: case O.LOADG: case O.LOADBI: case O.GETLP: case O.DUP: case O.CLOSURE: case O.FOROF: case O.UNDEFREF:
      return 1;
    case O.DUP2:
      return 2;
    case O.POP: case O.STORE: case O.STOREB: case O.STOREU: case O.STOREG: case O.DEFG: case O.GETE: case O.SETP:
    case O.ADD: case O.SUB: case O.MUL: case O.DIV: case O.MOD: case O.POW: case O.IN: case O.LT: case O.LE: case O.GT: case O.GE: case O.SEQ: case O.SNE:
    case O.JF: case O.JT: case O.JFK: case O.JTK: case O.JNNK: case O.RET: case O.ADDL:
    case O.APPEND: case O.SPREADA: case O.OBJSPREAD: case O.OBJSET: case O.CALLV: case O.JNUNDEF:
      return -1;
    case O.SETE: case O.CALLMV:
    case O.JLT: case O.JLE: case O.JGT: case O.JGE: case O.JSEQ: case O.JSNE:
      return -2;
    case O.CALL: case O.CALLM:
      return -(a[a.length - 1]! & 0xffff);
    case O.GETLPS:
      return 1;
    case O.GETES:
      return -1;
    case O.CALLN:
      return 1 - a[1]!;
    case O.ARR: case O.TEMPLATE:
      return 1 - a[0]!;
    case O.OBJ:
      return 1 - a[1]!;
    case O.UNPACK:
      return a[0]! - 1;
    case O.UNPACKO:
      return a[1]! - 1;
    default:
      return 0;
  }
}

function innermost(loops: LoopCtx[], pred: (l: LoopCtx) => boolean): LoopCtx | undefined {
  for (let i = loops.length - 1; i >= 0; i--) if (pred(loops[i]!)) return loops[i];
  return undefined;
}

/** A pattern the fused UNPACK / UNPACKO instructions handle: plain names only. */
function simplePattern(p: N): boolean {
  if (p.type === "ArrayPattern") return p.elements.every((el: N) => el === null || el.type === "Identifier");
  if (p.type === "ObjectPattern") return p.properties.every((prop: N) => prop.type === "Property" && prop.value.type === "Identifier");
  return false;
}

/** The call a statement, `return` or arrow body consists of (`f(x)`, `o?.m()`), or null. */
function callNode(e: N): N | null {
  while (e.type === "ChainExpression" || e.type === "ParenthesizedExpression") e = e.expression;
  return e.type === "CallExpression" ? e : null;
}

class Compiler {
  readonly protos: FuncProto[] = [];
  /** Member reads that may find nothing (soft reads): the member chain under `??` and `typeof`. */
  private readonly soft = new Set<N>();
  /** Calls whose result is dropped (CALL_DISCARD) or returned (CALL_PASS); every other call uses its result. */
  private readonly callModes = new Map<N, number>();
  readonly globals: string[] = [];
  readonly globalKinds: ("let" | "const" | "function")[] = [];
  private fs!: FnState;
  private readonly globalScope: CScope = { vars: new Map(), startSlot: 0, global: true, parent: null };
  /** Pending short-circuit jumps of the optional chains being compiled (innermost last). */
  private chains: number[][] = [];

  constructor(
    private readonly src: string,
    private readonly captured: Set<N>,
    private readonly prelude: boolean,
    private readonly gated: ReadonlySet<string> = NO_NAMES,
  ) {}

  program(ast: N): FuncProto {
    const fs = new FnState(null, "(top level)", this.prelude, this.globalScope);
    this.fs = fs;
    // Top-level declarations are globals.
    for (const s of ast.body) {
      for (const [id, kind] of declaredIds(s)) {
        const index = this.globals.length;
        this.globals.push(id.name);
        this.globalKinds.push(kind === "param" ? "let" : kind);
        this.globalScope.vars.set(id.name, { name: id.name, kind, where: "global", index, fs, debug: null });
      }
    }
    fs.scope = this.globalScope;
    for (const s of ast.body) {
      if (s.type === "FunctionDeclaration") {
        fs.line = s.loc.start.line;
        fs.emit(O.CLOSURE, this.func(s, s.id.name));
        fs.emit(O.DEFG, this.globalScope.vars.get(s.id.name)!.index);
      }
    }
    for (const s of ast.body) this.stmt(s);
    fs.emit(O.RETU);
    return this.finish(fs, 0, false, 0, "", 1, undefined, -1);
  }

  private finish(fs: FnState, nparams: number, rest: boolean, minArgs: number, params: string, line: number, source: string | undefined, index: number): FuncProto {
    return {
      name: fs.name,
      code: Int32Array.from(fs.code),
      lines: Int32Array.from(fs.lines),
      consts: fs.consts,
      nparams,
      rest,
      minArgs,
      params,
      nslots: fs.maxSlots,
      maxStack: fs.maxDepth + 4,
      captures: Int32Array.from(fs.captures),
      upvalNames: fs.upvalNames,
      locals: fs.locals,
      desc: fs.desc,
      prelude: fs.prelude,
      line,
      inlineLine: 0,
      source,
      index,
    };
  }

  private text(node: N): string {
    return snippet(this.src, node);
  }

  private setDesc(pc: number, node: N): void {
    this.fs.desc[pc] = this.text(node);
  }

  /** Description of an operator: "whole\0left\0right" (right empty for a unary operator). */
  private opDesc(pc: number, whole: N, left: N, right: N | null): void {
    this.fs.desc[pc] = `${this.text(whole)}\0${this.text(left)}\0${right ? this.text(right) : ""}`;
  }

  /** Description of a destructuring step: "pattern\0source" (source empty when it is not written out). */
  private patDesc(pc: number, pattern: N, src: N | null): void {
    this.fs.desc[pc] = `${this.text(pattern)}\0${src ? this.text(src) : ""}`;
  }

  /** Mark the member chain directly under `??` or `typeof` as soft: `a.b.c ?? 0` reads b and c softly. */
  private markSoft(n: N): void {
    for (;;) {
      if (n.type === "ChainExpression" || n.type === "ParenthesizedExpression") n = n.expression;
      else if (n.type === "MemberExpression") {
        this.soft.add(n);
        n = n.object;
      } else if (n.type === "LogicalExpression" && n.operator === "??") n = n.right; // (a.x ?? b.y) ?? 0
      else return;
    }
  }

  // ---- scopes

  private enterScope(body: N[] | null): CScope {
    const fs = this.fs;
    const scope: CScope = { vars: new Map(), startSlot: fs.nslots, global: false, parent: fs.scope };
    fs.scope = scope;
    if (body) this.hoist(body);
    return scope;
  }

  private exitScope(scope: CScope): void {
    const fs = this.fs;
    for (const b of scope.vars.values()) if (b.debug) b.debug.end = fs.pc;
    fs.nslots = scope.startSlot;
    fs.scope = scope.parent!;
  }

  private declare(id: N, kind: CBinding["kind"], hidden = false): CBinding {
    const fs = this.fs;
    const boxed = this.captured.has(id);
    const slot = fs.allocSlot();
    const b: CBinding = { name: id.name, kind, where: boxed ? "box" : "slot", index: slot, fs, debug: null };
    if (!hidden) {
      b.debug = { name: id.name, slot, boxed, start: 1 << 30, end: 1 << 30 };
      fs.locals.push(b.debug);
    }
    fs.scope.vars.set(id.name, b);
    return b;
  }

  /** Hoist a block's declarations: slots, boxes (TDZ) and function closures. */
  private hoist(body: N[]): void {
    const fs = this.fs;
    const fns: [N, CBinding][] = [];
    for (const s of body) for (const [id, kind] of declaredIds(s)) {
      const b = this.declare(id, kind);
      if (b.where === "box") fs.emit(O.NEWBOX, b.index);
      if (kind === "function") fns.push([s, b]);
    }
    for (const [s, b] of fns) {
      fs.line = s.loc.start.line;
      fs.emit(O.CLOSURE, this.func(s, s.id.name));
      this.storeBinding(b, false);
      b.debug!.start = fs.pc;
    }
  }

  private lookup(name: string): CBinding | null {
    for (let fs: FnState | null = this.fs; fs; fs = fs.parent) {
      for (let s: CScope | null = fs.scope; s; s = s.parent) {
        if (s.global) {
          const g = s.vars.get(name);
          return g ?? null;
        }
        const b = s.vars.get(name);
        if (b) return b;
        // the function's outermost scope: continue in the parent function
        if (s.parent === null) break;
      }
    }
    return null;
  }

  private upval(fs: FnState, b: CBinding): number {
    let i = fs.upvalOf.get(b);
    if (i !== undefined) return i;
    if (b.fs === fs.parent) fs.captures.push(0, b.index);
    else fs.captures.push(1, this.upval(fs.parent!, b));
    i = fs.upvalNames.length;
    fs.upvalNames.push(b.name);
    fs.upvalOf.set(b, i);
    return i;
  }

  private loadBinding(b: CBinding): void {
    const fs = this.fs;
    if (b.where === "global") fs.emit(O.LOADG, b.index);
    else if (b.fs !== fs) fs.emit(O.LOADU, this.upval(fs, b));
    else if (b.where === "box") fs.emit(O.LOADB, b.index);
    else fs.emit(O.LOAD, b.index);
  }

  /** Store the top of the stack into a binding; `keep` leaves it on the stack. */
  private storeBinding(b: CBinding, keep: boolean): void {
    const fs = this.fs;
    if (b.where === "global") fs.emit(keep ? O.SETG : O.STOREG, b.index);
    else if (b.fs !== fs) fs.emit(keep ? O.SETU : O.STOREU, this.upval(fs, b));
    else if (b.where === "box") fs.emit(keep ? O.SETB : O.STOREB, b.index);
    else fs.emit(keep ? O.SET : O.STORE, b.index);
  }

  private visibleNames(): Set<string> {
    const names = new Set<string>([...GLOBAL_FUNCTIONS, ...NAMESPACES].filter((n) => !this.gated.has(n)));
    for (let fs: FnState | null = this.fs; fs; fs = fs.parent)
      for (let s: CScope | null = fs.scope; s; s = s.parent) for (const k of s.vars.keys()) names.add(k);
    for (const k of this.globalScope.vars.keys()) names.add(k);
    return names;
  }

  private undefinedRef(id: N, assign: boolean): void {
    const s = suggest(id.name, this.visibleNames());
    const msg = assign
      ? `\`${id.name}\` is not declared${s ? `; did you mean \`${s}\`?` : `: declare it first with \`let ${id.name} = ...\``}`
      : `\`${id.name}\` is not defined${s ? `; did you mean \`${s}\`?` : ""}`;
    this.fs.emit(O.UNDEFREF, this.fs.k(msg));
  }

  // ---- functions

  private func(f: N, name: string): number {
    const outer = this.fs;
    const outerChains = this.chains;
    this.chains = [];
    const fs = new FnState(outer, name, this.prelude, outer.scope);
    this.fs = fs;
    fs.line = f.loc.start.line;
    // The function's own scope chains to the enclosing scope (lookup walks it via FnState.parent).
    fs.scope = { vars: new Map(), startSlot: 0, global: false, parent: null };
    // Parameter i lives in slot i: a plain name binds it directly; a pattern
    // (or a rest pattern) keeps the raw argument in a hidden slot.
    const plain: (CBinding | null)[] = [];
    for (const p of f.params) {
      const id = p.type === "Identifier" ? p : p.type === "AssignmentPattern" && p.left.type === "Identifier" ? p.left : p.type === "RestElement" && p.argument.type === "Identifier" ? p.argument : null;
      if (id) {
        const b = this.declare(id, "param");
        b.debug!.start = 0;
        plain.push(b);
      } else {
        fs.allocSlot();
        plain.push(null);
      }
    }
    for (const b of plain) if (b && b.where === "box") fs.emit(O.WRAPBOX, b.index);
    // defaults and patterns, left to right (before the body's declarations exist)
    f.params.forEach((p: N, i: number) => {
      const b = plain[i];
      if (b && p.type === "AssignmentPattern") {
        this.lineAt(p);
        this.loadBinding(b);
        const j = fs.emit(O.JNUNDEF, -1) + 1;
        this.expr(p.right, false, b.name);
        fs.patch(j);
        this.storeBinding(b, false);
      } else if (!b) {
        this.lineAt(p);
        fs.emit(O.LOAD, i);
        this.destructure(
          p.type === "RestElement" ? p.argument : p,
          (id) => {
            const pb = this.declare(id, "param");
            if (pb.where === "box") fs.emit(O.NEWBOX, pb.index);
            this.storeDecl(pb);
          },
          null,
        );
      }
    });
    if (f.body.type === "BlockStatement") {
      this.hoist(f.body.body);
      for (const s of f.body.body) this.stmt(s);
      fs.emit(O.RETU);
    } else {
      this.line(f.body); // a line event for single-expression arrows, so "step into" stops in them
      const c = callNode(f.body);
      if (c) this.callModes.set(c, O.CALL_PASS);
      this.expr(f.body);
      fs.emit(O.RET);
    }
    for (const b of fs.scope.vars.values()) if (b.debug) b.debug.end = fs.pc;
    const rest = f.params.length > 0 && f.params[f.params.length - 1].type === "RestElement";
    let minArgs = 0;
    f.params.forEach((p: N, i: number) => {
      if (p.type !== "RestElement" && p.type !== "AssignmentPattern") minArgs = i + 1;
    });
    const params = f.params.map((p: N) => this.text(p)).join(", ");
    const proto = this.finish(fs, f.params.length, rest, minArgs, params, f.loc.start.line, this.prelude ? undefined : this.src.slice(f.start, f.end), this.protos.length);
    if (f.type !== "FunctionDeclaration") proto.inlineLine = f.loc.start.line;
    this.fs = outer;
    this.chains = outerChains;
    this.protos.push(proto);
    return proto.index;
  }

  // ---- statements and line events

  /** A statement starts: a line event, always. */
  private line(node: N): void {
    this.fs.line = node.loc.start.line;
    if (!this.prelude) this.fs.emit(O.LINE, node.loc.start.line);
  }

  /** Evaluation reaches `node`: a line event if it starts on a later line than the current one. */
  private lineAt(node: N): void {
    const l: number = node.loc.start.line;
    if (l > this.fs.line) {
      this.fs.line = l;
      if (!this.prelude) this.fs.emit(O.LINE, l);
    }
  }

  private takeLabels(): string[] {
    const l = this.fs.pendingLabels;
    this.fs.pendingLabels = [];
    return l;
  }

  private stmt(s: N): void {
    const fs = this.fs;
    if (s.type !== "LabeledStatement" && !LOOPS.has(s.type) && s.type !== "SwitchStatement") fs.pendingLabels = [];
    fs.line = s.loc.start.line;
    switch (s.type) {
      case "EmptyStatement":
      case "FunctionDeclaration": // hoisted
        return;
      case "ExpressionStatement":
        if (s.directive) return;
        this.line(s);
        return this.expr(s.expression, true);
      case "VariableDeclaration":
        this.line(s);
        for (const d of s.declarations) this.declarator(d);
        return;
      case "BlockStatement": {
        const scope = this.enterScope(s.body);
        for (const x of s.body) this.stmt(x);
        return this.exitScope(scope);
      }
      case "IfStatement": {
        this.line(s);
        const jElse = this.jumpIfFalse(s.test);
        this.stmt(s.consequent);
        if (s.alternate) {
          const jEnd = fs.jump(O.JMP);
          for (const j of jElse) fs.patch(j);
          this.stmt(s.alternate);
          fs.patch(jEnd);
        } else for (const j of jElse) fs.patch(j);
        return;
      }
      case "WhileStatement": {
        const labels = this.takeLabels();
        const top = fs.label();
        this.line(s);
        const forever = s.test.type === "Literal" && !!s.test.value;
        const jEnd = forever ? [] : this.jumpIfFalse(s.test);
        const loop = this.loopBody(s.body, labels);
        for (const c of loop.continues) fs.patch(c, top);
        fs.patch(fs.jump(O.JMP), top);
        for (const j of jEnd) fs.patch(j);
        for (const b of loop.breaks) fs.patch(b);
        fs.label();
        return;
      }
      case "DoWhileStatement": {
        const labels = this.takeLabels();
        const top = fs.label();
        const loop = this.loopBody(s.body, labels);
        const cont = fs.label();
        for (const c of loop.continues) fs.patch(c, cont);
        this.line(s.test);
        for (const j of this.jumpIfTrue(s.test)) fs.patch(j, top);
        for (const b of loop.breaks) fs.patch(b);
        fs.label();
        return;
      }
      case "ForStatement":
        return this.forStmt(s);
      case "ForOfStatement":
        return this.forOf(s);
      case "SwitchStatement":
        return this.switchStmt(s);
      case "LabeledStatement": {
        const labels = [s.label.name];
        let body = s.body;
        while (body.type === "LabeledStatement") {
          labels.push(body.label.name);
          body = body.body;
        }
        if (LOOPS.has(body.type) || body.type === "SwitchStatement") {
          fs.pendingLabels = labels;
          return this.stmt(body);
        }
        const ctx: LoopCtx = { kind: "block", labels, breaks: [], continues: [] };
        fs.loops.push(ctx);
        this.stmt(body);
        fs.loops.pop();
        for (const b of ctx.breaks) fs.patch(b);
        fs.label();
        return;
      }
      case "BreakStatement": {
        this.line(s);
        const ctx = innermost(fs.loops, s.label ? (l) => l.labels.includes(s.label.name) : (l) => l.kind !== "block");
        ctx!.breaks.push(fs.jump(O.JMP));
        return;
      }
      case "ContinueStatement": {
        this.line(s);
        const ctx = innermost(fs.loops, s.label ? (l) => l.labels.includes(s.label.name) : (l) => l.kind === "loop");
        ctx!.continues.push(fs.jump(O.JMP));
        return;
      }
      case "ReturnStatement":
        this.line(s);
        if (s.argument) {
          const c = callNode(s.argument);
          if (c) this.callModes.set(c, O.CALL_PASS);
          this.expr(s.argument);
          fs.emit(O.RET);
        } else fs.emit(O.RETU);
        return;
      default:
        fail(s, `${s.type} is not supported`);
    }
  }

  private loopBody(body: N, labels: string[]): LoopCtx {
    const fs = this.fs;
    const loop: LoopCtx = { kind: "loop", labels, breaks: [], continues: [] };
    fs.loops.push(loop);
    this.stmt(body);
    fs.loops.pop();
    return loop;
  }

  private declarator(d: N): void {
    const fs = this.fs;
    const lookupLocal = (id: N): CBinding => fs.scope.vars.get(id.name) ?? this.lookup(id.name)!;
    if (d.id.type === "Identifier") {
      if (d.init) this.expr(d.init, false, d.id.name);
      else fs.emit(O.UNDEF);
      this.storeDecl(lookupLocal(d.id));
      return;
    }
    this.expr(d.init);
    this.destructure(d.id, (id) => this.storeDecl(lookupLocal(id)), d.init);
  }

  /** Destructure the value on top of the stack (pops it); `store(id)` pops the top into that name. */
  private destructure(p: N, store: (id: N) => void, src: N | null): void {
    const fs = this.fs;
    switch (p.type) {
      case "Identifier":
        return store(p);
      case "AssignmentPattern": {
        const j = fs.emit(O.JNUNDEF, -1) + 1;
        this.expr(p.right, false, p.left.type === "Identifier" ? p.left.name : undefined);
        fs.patch(j);
        return this.destructure(p.left, store, null);
      }
      case "ArrayPattern": {
        if (simplePattern(p)) {
          // trailing holes (`[a, ,]`) read nothing, so they don't make the source longer than needed
          let n = p.elements.length;
          while (n > 0 && p.elements[n - 1] === null) n--;
          const at = fs.emit(O.UNPACK, n);
          this.patDesc(at, p, src);
          for (let i = n - 1; i >= 0; i--) {
            const el = p.elements[i];
            if (el === null) fs.emit(O.POP);
            else store(el);
          }
          return;
        }
        const at = fs.emit(O.TOARR);
        this.patDesc(at, p, src);
        // an element with a default reads softly: `[a, b = 0] = [1]` is fine
        p.elements.forEach((el: N, i: number) => {
          if (el === null) return;
          fs.emit(O.DUP);
          if (el.type === "RestElement") {
            fs.emit(O.RESTA, i);
            this.destructure(el.argument, store, null);
          } else {
            fs.emit(O.INT, i);
            this.patDesc(fs.emit(el.type === "AssignmentPattern" || this.prelude ? O.GETES : O.GETE), p, src);
            this.destructure(el, store, null);
          }
        });
        fs.emit(O.POP);
        return;
      }
      case "ObjectPattern": {
        if (simplePattern(p)) {
          const keys: string[] = p.properties.map(propKey);
          const at = fs.emit(O.UNPACKO, fs.k(keys), keys.length);
          this.patDesc(at, p, src);
          for (let i = keys.length - 1; i >= 0; i--) store(p.properties[i].value);
          return;
        }
        const at = fs.emit(O.OBJCHK);
        this.patDesc(at, p, src);
        const keys: string[] = [];
        for (const prop of p.properties) {
          fs.emit(O.DUP);
          if (prop.type === "RestElement") {
            fs.emit(O.RESTO, fs.k([...keys]));
            this.destructure(prop.argument, store, null);
            continue;
          }
          const k = propKey(prop);
          keys.push(k);
          const g = fs.emit(prop.value.type === "AssignmentPattern" || this.prelude ? O.GETPS : O.GETP, fs.k(k));
          this.patDesc(g, p, src);
          this.destructure(prop.value, store, null);
        }
        fs.emit(O.POP);
        return;
      }
      default:
        fail(p, `${p.type} is not supported here`);
    }
  }

  private storeDecl(b: CBinding): void {
    const fs = this.fs;
    if (b.where === "global") fs.emit(O.DEFG, b.index);
    else this.storeBinding(b, false);
    if (b.debug) b.debug.start = fs.pc;
  }

  private forStmt(s: N): void {
    const fs = this.fs;
    const labels = this.takeLabels();
    const isDecl = s.init?.type === "VariableDeclaration";
    const scope = this.enterScope(isDecl ? [s.init] : null);
    if (s.init) {
      this.line(s);
      if (isDecl) for (const d of s.init.declarations) this.declarator(d);
      else this.expr(s.init, true);
    }
    const top = fs.label();
    let jEnd: number[] = [];
    if (s.test) {
      this.line(s);
      jEnd = this.jumpIfFalse(s.test);
    }
    const loop = this.loopBody(s.body, labels);
    const cont = fs.label();
    for (const c of loop.continues) fs.patch(c, cont);
    // A fresh binding per iteration for loop variables captured by closures.
    for (const b of scope.vars.values()) if (b.where === "box") fs.emit(O.COPYBOX, b.index);
    if (s.update) {
      fs.line = s.update.loc.start.line; // no line event: the test's comes right after
      this.expr(s.update, true);
    }
    fs.patch(fs.jump(O.JMP), top);
    for (const j of jEnd) fs.patch(j);
    for (const b of loop.breaks) fs.patch(b);
    fs.label();
    this.exitScope(scope);
  }

  private forOf(s: N): void {
    const fs = this.fs;
    const labels = this.takeLabels();
    this.line(s);
    this.expr(s.right);
    const at = fs.emit(O.FOROF_INIT);
    this.setDesc(at, s.right);
    const outer = this.enterScope(null);
    const arrSlot = fs.allocSlot();
    fs.allocSlot(); // index
    fs.emit(O.STORE, arrSlot);
    fs.emit(O.INT, 0);
    fs.emit(O.STORE, arrSlot + 1);
    const top = fs.label();
    this.line(s);
    const d = s.left.declarations[0];
    let jEnd: number;
    let inner: CScope;
    if (d.id.type === "Identifier" && !this.captured.has(d.id)) {
      // plain local loop variable: FOROFL stores the element straight into its slot
      inner = this.enterScope([s.left]);
      const b = inner.vars.get(d.id.name)!;
      jEnd = fs.emit(O.FOROFL, arrSlot, -1, b.index) + 2;
      b.debug!.start = fs.pc;
    } else {
      jEnd = fs.emit(O.FOROF, arrSlot, -1) + 2;
      inner = this.enterScope([s.left]);
      this.destructure(d.id, (id) => this.storeDecl(inner.vars.get(id.name)!), null);
    }
    const loop = this.loopBody(s.body, labels);
    this.exitScope(inner);
    for (const c of loop.continues) fs.patch(c, top);
    fs.patch(fs.jump(O.JMP), top);
    fs.patch(jEnd);
    for (const b of loop.breaks) fs.patch(b);
    fs.label();
    this.exitScope(outer);
  }

  private switchStmt(s: N): void {
    const fs = this.fs;
    const labels = this.takeLabels();
    this.line(s);
    this.expr(s.discriminant);
    const outer = this.enterScope(null);
    const tmp = fs.allocSlot();
    fs.emit(O.STORE, tmp);
    const scope = this.enterScope(s.cases.flatMap((c: N) => c.consequent));
    // tests in order; each jumps to its body when the value matches (===)
    const toBody: number[] = [];
    for (const c of s.cases) {
      if (!c.test) {
        toBody.push(-1);
        continue;
      }
      fs.emit(O.LOAD, tmp);
      this.expr(c.test);
      const jt = fs.emit(O.JSNE, -1);
      fs.desc[jt] = `switch\0${this.text(s.discriminant)}\0${this.text(c.test)}`; // for the identity check's message (vm.ts identityCheck)
      toBody.push(jt + 1); // JSNE jumps unless a !== b, i.e. when equal
    }
    const noMatch = fs.jump(O.JMP);
    const ctx: LoopCtx = { kind: "switch", labels, breaks: [], continues: [] };
    fs.loops.push(ctx);
    s.cases.forEach((c: N, i: number) => {
      const at = fs.label();
      fs.patch(c.test ? toBody[i]! : noMatch, at);
      for (const x of c.consequent) this.stmt(x);
    });
    fs.loops.pop();
    if (s.cases.every((c: N) => c.test)) fs.patch(noMatch);
    for (const b of ctx.breaks) fs.patch(b);
    fs.label();
    this.exitScope(scope);
    this.exitScope(outer);
  }

  // ---- conditions: compiled as jumps, without materialising && / || / ! values

  /** Emit `e` as a condition; returns the jumps taken when it is falsy (it falls through when truthy). */
  private jumpIfFalse(e: N): number[] {
    const fs = this.fs;
    if (e.type === "UnaryExpression" && e.operator === "!") {
      this.lineAt(e);
      return this.jumpIfTrue(e.argument);
    }
    if (e.type === "LogicalExpression" && e.operator === "&&") return [...this.jumpIfFalse(e.left), ...this.jumpIfFalse(e.right)];
    if (e.type === "LogicalExpression" && e.operator === "||") {
      const t = this.jumpIfTrue(e.left);
      const f = this.jumpIfFalse(e.right);
      for (const j of t) fs.patch(j);
      return f;
    }
    if (e.type === "ParenthesizedExpression") return this.jumpIfFalse(e.expression);
    this.expr(e);
    return [fs.jump(O.JF)];
  }

  /** Emit `e` as a condition; returns the jumps taken when it is truthy. */
  private jumpIfTrue(e: N): number[] {
    const fs = this.fs;
    if (e.type === "UnaryExpression" && e.operator === "!") {
      this.lineAt(e);
      return this.jumpIfFalse(e.argument);
    }
    if (e.type === "LogicalExpression" && e.operator === "||") return [...this.jumpIfTrue(e.left), ...this.jumpIfTrue(e.right)];
    if (e.type === "LogicalExpression" && e.operator === "&&") {
      const f = this.jumpIfFalse(e.left);
      const t = this.jumpIfTrue(e.right);
      for (const j of f) fs.patch(j);
      return t;
    }
    if (e.type === "ParenthesizedExpression") return this.jumpIfTrue(e.expression);
    this.expr(e);
    return [fs.jump(O.JT)];
  }

  // ---- expressions

  /** Compile an expression, leaving its value on the stack (nothing if `discard`). */
  private expr(e: N, discard = false, nameHint?: string): void {
    const fs = this.fs;
    this.lineAt(e);
    switch (e.type) {
      case "AssignmentExpression":
        this.assign(e, discard);
        break;
      case "UpdateExpression":
        this.update(e, discard);
        break;
      default:
        if (discard) {
          const c = callNode(e);
          if (c) this.callModes.set(c, O.CALL_DISCARD);
        }
        this.value(e, nameHint);
        if (discard) fs.emit(O.POP);
    }
  }

  /** Elements with spreads: [a, ...xs, b] builds the array step by step. */
  private spreadList(els: N[]): void {
    const fs = this.fs;
    let k = 0;
    while (k < els.length && els[k].type !== "SpreadElement") this.expr(els[k++]);
    fs.emit(O.ARR, k);
    for (; k < els.length; k++) {
      const el = els[k];
      if (el.type === "SpreadElement") {
        this.expr(el.argument);
        this.setDesc(fs.emit(O.SPREADA), el.argument);
      } else {
        this.expr(el);
        fs.emit(O.APPEND);
      }
    }
  }

  private value(e: N, nameHint?: string): void {
    const fs = this.fs;
    switch (e.type) {
      case "Literal":
        if (e.value === null) fs.emit(O.NULL);
        else if (e.value === true) fs.emit(O.TRUE);
        else if (e.value === false) fs.emit(O.FALSE);
        else if (typeof e.value === "number" && Number.isInteger(e.value) && Math.abs(e.value) < 1 << 30 && !Object.is(e.value, -0)) fs.emit(O.INT, e.value);
        else fs.emit(O.CONST, fs.k(e.value));
        return;
      case "Identifier":
        return this.ident(e);
      case "TemplateLiteral": {
        let n = 0;
        for (let i = 0; i < e.quasis.length; i++) {
          const q: string = e.quasis[i].value.cooked;
          if (q !== "") {
            fs.emit(O.CONST, fs.k(q));
            n++;
          }
          if (i < e.expressions.length) {
            this.expr(e.expressions[i]);
            n++;
          }
        }
        if (n === 0) fs.emit(O.CONST, fs.k(""));
        else fs.emit(O.TEMPLATE, n);
        return;
      }
      case "ArrayExpression":
        if (e.elements.some((el: N) => el.type === "SpreadElement")) return this.spreadList(e.elements);
        for (const el of e.elements) this.expr(el);
        fs.emit(O.ARR, e.elements.length);
        return;
      case "ObjectExpression": {
        const props = e.properties;
        let k = 0;
        const keys: string[] = [];
        for (; k < props.length && props[k].type !== "SpreadElement"; k++) {
          keys.push(propKey(props[k]));
          this.expr(props[k].value, false, keys[keys.length - 1]);
        }
        fs.emit(O.OBJ, fs.k(keys), keys.length);
        for (; k < props.length; k++) {
          const p = props[k];
          if (p.type === "SpreadElement") {
            this.expr(p.argument);
            fs.emit(O.OBJSPREAD);
          } else {
            this.expr(p.value, false, propKey(p));
            fs.emit(O.OBJSET, fs.k(propKey(p)));
          }
        }
        return;
      }
      case "ChainExpression": {
        this.chains.push([]);
        this.expr(e.expression);
        for (const j of this.chains.pop()!) fs.patch(j);
        return;
      }
      case "MemberExpression":
        return this.member(e);
      case "CallExpression":
        return this.call(e);
      case "ArrowFunctionExpression":
      case "FunctionExpression":
        fs.emit(O.CLOSURE, this.func(e, e.id?.name ?? nameHint ?? "(anonymous)"));
        return;
      case "UnaryExpression":
        if (e.operator === "typeof" && e.argument.type === "Identifier" && !this.lookup(e.argument.name) && !GLOBAL_FUNCTIONS.has(e.argument.name) && !["undefined", "NaN", "Infinity"].includes(e.argument.name)) {
          fs.emit(O.CONST, fs.k("undefined"));
          return;
        }
        if (e.operator === "-" && e.argument.type === "Literal" && typeof e.argument.value === "number") {
          const v = -e.argument.value;
          if (Number.isInteger(v) && Math.abs(v) < 1 << 30 && !Object.is(v, -0)) fs.emit(O.INT, v);
          else fs.emit(O.CONST, fs.k(v));
          return;
        }
        if (e.operator === "typeof") this.markSoft(e.argument);
        this.expr(e.argument);
        this.opDesc(fs.emit(e.operator === "-" ? O.NEG : e.operator === "+" ? O.POS : e.operator === "!" ? O.NOT : O.TYPEOF), e, e.argument, null);
        return;
      case "BinaryExpression":
        this.expr(e.left);
        this.expr(e.right);
        this.opDesc(fs.emit(BINARY[e.operator]!), e, e.left, e.right);
        return;
      case "LogicalExpression": {
        if (e.operator === "??") this.markSoft(e.left);
        this.expr(e.left);
        const j = fs.jump(e.operator === "&&" ? O.JFK : e.operator === "||" ? O.JTK : O.JNNK);
        this.expr(e.right);
        fs.patch(j);
        return;
      }
      case "ConditionalExpression": {
        const jElse = this.jumpIfFalse(e.test);
        const d = fs.depth;
        this.expr(e.consequent);
        const jEnd = fs.jump(O.JMP);
        fs.depth = d;
        for (const j of jElse) fs.patch(j);
        this.expr(e.alternate);
        fs.patch(jEnd);
        return;
      }
      case "ParenthesizedExpression":
        return this.value(e.expression, nameHint);
      default:
        fail(e, `${e.type} is not supported`);
    }
  }

  private ident(e: N): void {
    const fs = this.fs;
    const name: string = e.name;
    const b = this.lookup(name);
    if (b) return this.loadBinding(b);
    if (name === "undefined") return void fs.emit(O.UNDEF);
    if (name === "NaN") return void fs.emit(O.CONST, fs.k(NaN));
    if (name === "Infinity") return void fs.emit(O.CONST, fs.k(Infinity));
    const id = NATIVE_ID.get(name);
    if (id !== undefined) return void fs.emit(O.LOADBI, id);
    this.undefinedRef(e, false);
  }

  /** Short-circuit the current optional chain if the top is null/undefined (dropping `drop` more values). */
  private optional(drop: number): void {
    const at = this.fs.emit(O.JNIL, -1, drop);
    this.chains[this.chains.length - 1]!.push(at + 1);
  }

  private isNamespace(obj: N): boolean {
    return obj.type === "Identifier" && NAMESPACES.has(obj.name) && !this.lookup(obj.name);
  }

  private member(e: N): void {
    const fs = this.fs;
    const soft = this.prelude || e.optional || this.soft.has(e);
    if (!e.computed && this.isNamespace(e.object)) {
      const full = `${e.object.name}.${e.property.name}`;
      const k = NAMESPACE_CONSTANTS.get(full);
      if (k !== undefined) fs.emit(O.CONST, fs.k(k));
      else fs.emit(O.LOADBI, NATIVE_ID.get(full)!);
      return;
    }
    if (!e.computed) {
      const name: string = e.property.name;
      if (e.object.type === "Identifier" && !e.optional && e.property.loc.start.line <= fs.line) {
        const b = this.lookup(e.object.name);
        if (b && b.where === "slot" && b.fs === fs) {
          const at = fs.emit(soft ? O.GETLPS : O.GETLP, b.index, fs.k(name));
          this.setDesc(at, e.object);
          return;
        }
      }
      this.expr(e.object);
      if (e.optional) this.optional(0);
      this.lineAt(e.property);
      const at = fs.emit(soft ? O.GETPS : O.GETP, fs.k(name));
      this.setDesc(at, e.object);
      return;
    }
    this.expr(e.object);
    if (e.optional) this.optional(0);
    this.expr(e.property);
    const at = fs.emit(soft ? O.GETES : O.GETE);
    this.setDesc(at, e.object);
  }

  private args(list: N[]): boolean {
    if (list.some((a) => a.type === "SpreadElement")) {
      this.spreadList(list);
      return true;
    }
    for (const a of list) this.expr(a);
    return false;
  }

  private call(e: N): void {
    const fs = this.fs;
    const c = e.callee;
    const argc = e.arguments.length;
    const mode = this.callModes.get(e) ?? O.CALL_USE;
    if (c.type === "MemberExpression" && !c.computed) {
      if (this.isNamespace(c.object)) {
        const id = NATIVE_ID.get(`${c.object.name}.${c.property.name}`)!;
        if (e.arguments.some((a: N) => a.type === "SpreadElement")) {
          fs.emit(O.LOADBI, id);
          this.spreadList(e.arguments);
          fs.emit(O.CALLV, mode);
        } else {
          this.args(e.arguments);
          const at = fs.emit(O.CALLN, id, argc);
          // Math calls keep their arguments' text, for the "takes numbers" error (builtins.ts)
          if (c.object.name === "Math" && argc > 0) fs.desc[at] = e.arguments.map((a: N) => this.text(a)).join("\0");
        }
        return;
      }
      this.expr(c.object);
      if (c.optional) this.optional(0);
      this.lineAt(c.property);
      const k = fs.k(c.property.name);
      if (e.optional) {
        // o.m?.(...): undefined if o.m is null/undefined, else a normal method call
        fs.emit(O.DUP);
        this.setDesc(fs.emit(O.GETPS, k), c.object);
        this.optional(1);
        fs.emit(O.POP);
      }
      const at = this.args(e.arguments) ? fs.emit(O.CALLMV, k, mode) : fs.emit(O.CALLM, k, argc | (mode << 16));
      this.setDesc(at, c.object);
      return;
    }
    if (c.type === "Identifier" && !this.lookup(c.name)) {
      const id = NATIVE_ID.get(c.name);
      if (id !== undefined && GLOBAL_FUNCTIONS.has(c.name)) {
        if (e.arguments.some((a: N) => a.type === "SpreadElement")) {
          fs.emit(O.LOADBI, id);
          this.spreadList(e.arguments);
          fs.emit(O.CALLV, mode);
        } else {
          this.args(e.arguments);
          fs.emit(O.CALLN, id, argc);
        }
        return;
      }
    }
    this.expr(c);
    if (e.optional) this.optional(0);
    const at = this.args(e.arguments) ? fs.emit(O.CALLV, mode) : fs.emit(O.CALL, argc | (mode << 16));
    this.setDesc(at, c);
  }

  private assign(e: N, discard: boolean): void {
    const fs = this.fs;
    const t = e.left;
    const op = e.operator === "=" ? -1 : COMPOUND[e.operator]!;
    if (t.type === "ArrayPattern" || t.type === "ObjectPattern") {
      this.expr(e.right);
      if (!discard) fs.emit(O.DUP);
      this.destructure(
        t,
        (id) => {
          const b = this.lookup(id.name);
          if (b) return this.storeBinding(b, false);
          fs.emit(O.POP);
          this.undefinedRef(id, true);
          fs.adjust(-1);
        },
        e.right,
      );
      return;
    }
    if (t.type === "Identifier") {
      const b = this.lookup(t.name);
      if (!b) {
        this.expr(e.right);
        this.undefinedRef(t, true);
        fs.adjust(-1);
        if (discard) fs.emit(O.POP);
        return;
      }
      if (op === O.ADD && discard && b.where === "slot" && b.fs === fs && !assignsTo(e.right, t.name)) {
        this.expr(e.right);
        this.opDesc(fs.emit(O.ADDL, b.index), e, t, e.right);
        return;
      }
      if (op >= 0) this.loadBinding(b);
      this.expr(e.right, false, t.name);
      if (op >= 0) this.opDesc(fs.emit(op), e, t, e.right);
      this.storeBinding(b, !discard);
      return;
    }
    // member target
    if (t.computed) {
      this.expr(t.object);
      this.expr(t.property);
      if (op >= 0) {
        fs.emit(O.DUP2);
        this.setDesc(fs.emit(O.GETE), t.object);
      }
      this.expr(e.right);
      if (op >= 0) this.opDesc(fs.emit(op), e, t, e.right);
      this.setDesc(fs.emit(O.SETE), t.object);
    } else {
      this.expr(t.object);
      const k = fs.k(t.property.name);
      if (op >= 0) {
        fs.emit(O.DUP);
        this.setDesc(fs.emit(O.GETP, k), t.object);
      }
      this.expr(e.right, false, t.property.name);
      if (op >= 0) this.opDesc(fs.emit(op), e, t, e.right);
      this.setDesc(fs.emit(O.SETP, k), t.object);
    }
    if (discard) fs.emit(O.POP);
  }

  private update(e: N, discard: boolean): void {
    const fs = this.fs;
    const t = e.argument;
    const inc = e.operator === "++" ? O.INC : O.DEC;
    const postfix = !e.prefix && !discard;
    if (t.type === "Identifier") {
      const b = this.lookup(t.name);
      if (!b) {
        this.undefinedRef(t, true);
        if (discard) fs.emit(O.POP);
        return;
      }
      if (discard && b.where === "slot" && b.fs === fs) {
        this.opDesc(fs.emit(O.INCL, b.index, e.operator === "++" ? 1 : -1), e, t, null);
        return;
      }
      this.loadBinding(b);
      if (postfix) {
        this.opDesc(fs.emit(O.POS), e, t, null);
        fs.emit(O.DUP);
      }
      this.opDesc(fs.emit(inc), e, t, null);
      this.storeBinding(b, !discard && !postfix);
      return;
    }
    // member target: obj[key] = +obj[key] + 1
    const tmp = postfix ? fs.allocSlot() : -1;
    if (t.computed) {
      this.expr(t.object);
      this.expr(t.property);
      fs.emit(O.DUP2);
      this.setDesc(fs.emit(O.GETE), t.object);
    } else {
      this.expr(t.object);
      fs.emit(O.DUP);
      this.setDesc(fs.emit(O.GETP, fs.k(t.property.name)), t.object);
    }
    if (postfix) {
      this.opDesc(fs.emit(O.POS), e, t, null);
      fs.emit(O.SET, tmp);
    }
    this.opDesc(fs.emit(inc), e, t, null);
    this.setDesc(t.computed ? fs.emit(O.SETE) : fs.emit(O.SETP, fs.k(t.property.name)), t.object);
    if (postfix) {
      fs.emit(O.POP);
      fs.emit(O.LOAD, tmp);
      fs.nslots--;
    } else if (discard) fs.emit(O.POP);
  }
}

export interface CompileOptions {
  /** The built-in prelude (prelude.ts): exempt from the player-code rules. */
  prelude?: boolean;
  /** The game built-ins the level's robots have (LevelConfig.api). Naming any other game
   *  built-in (GAME_API) doesn't load. Omitted: all of them. */
  api?: Iterable<string>;
}

/** Game built-ins missing from an `api` list (none when it is omitted). */
export function gatedNames(api: Iterable<string> | undefined): ReadonlySet<string> {
  if (api === undefined) return NO_NAMES;
  const have = new Set(api);
  return new Set(GAME_API.filter((n) => !have.has(n)));
}

/** Parse, validate and compile a drone script. Throws CompileError. */
export function compileProgram(source: string, opts: CompileOptions = {}): Program {
  let ast: AcornNode;
  try {
    ast = parse(source, { ecmaVersion: 2022, sourceType: "script", locations: true, allowHashBang: false });
  } catch (e) {
    const err = e as SyntaxError & { loc?: { line: number; column: number } };
    const msg = err.message.replace(/\s*\(\d+:\d+\)$/, "");
    throw new CompileError(`syntax error: ${msg}`, err.loc?.line ?? 1, (err.loc?.column ?? 0) + 1);
  }
  const gated = gatedNames(opts.api);
  const an = new Analyzer(source, !!opts.prelude, gated);
  an.program(ast);
  const c = new Compiler(source, an.captured, !!opts.prelude, gated);
  const main = c.program(ast);
  return { main, protos: c.protos, globals: c.globals, globalKinds: c.globalKinds };
}

/** The debugger's eval box: null if `src` is one expression that assigns nothing (outside
 *  functions written in it), else why not. The VM still undoes any change it makes. */
export function evalExpressionError(src: string): string | null {
  let e: N;
  try {
    e = parseExpressionAt(src, 0, { ecmaVersion: 2022 });
  } catch (err) {
    return `syntax error: ${(err as Error).message.replace(/\s*\(\d+:\d+\)$/, "")}`;
  }
  if (src.slice(e.end).trim() !== "") return "type one expression, not statements";
  const todo: N[] = [e];
  while (todo.length) {
    const n = todo.pop();
    if (!n || typeof n !== "object") continue;
    if (Array.isArray(n)) {
      todo.push(...n);
      continue;
    }
    if (n.type === "AssignmentExpression" || n.type === "UpdateExpression" || (n.type === "UnaryExpression" && n.operator === "delete")) return `eval is read-only: \`${snippet(src, n)}\` changes a variable`;
    if (n.type === "ArrowFunctionExpression" || n.type === "FunctionExpression") continue; // their own locals are theirs to change
    for (const [k, v] of Object.entries(n)) if (k !== "loc" && v && typeof v === "object") todo.push(v);
  }
  return null;
}

/** Bytecode listing, for tests and the docs. */
export function disassemble(p: FuncProto): string {
  const out: string[] = [];
  for (let pc = 0; pc < p.code.length; ) {
    const op = p.code[pc]!;
    const n = O.opSize(op);
    const args = Array.from(p.code.subarray(pc + 1, pc + n));
    out.push(`${String(pc).padStart(4)}  ${(O.OP_NAMES[op] ?? `?${op}`).padEnd(10)} ${args.join(" ")}`);
    pc += n;
  }
  return out.join("\n");
}
