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
// does in a JS engine running in strict mode.

import { parse, type Node as AcornNode } from "acorn";
import { FORBIDDEN_GLOBALS, GLOBAL_FUNCTIONS, NAMESPACE_CONSTANTS, NAMESPACES, NATIVE_ID, NATIVES } from "./builtins";
import * as O from "./opcodes";

// acorn's ESTree types are loose; the compiler reads nodes structurally.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;

export class CompileError extends Error {
  constructor(
    message: string,
    readonly line: number,
    readonly column: number,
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
  nparams: number;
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
  LabeledStatement: "labels are not supported",
  WithStatement: "`with` is not supported",
  SwitchStatement: "`switch` is not supported: use `if` / `else if`",
  DoWhileStatement: "`do ... while` is not supported: use `while`",
  ForInStatement: "`for ... in` is not supported: use `for (const k of Object.keys(obj))`",
  DebuggerStatement: "`debugger` is not supported: click the line number to set a breakpoint",
  SequenceExpression: "the comma operator is not supported: write separate statements",
  SpreadElement: "spread (`...`) is not supported",
  RestElement: "rest elements (`...`) are not supported",
  AssignmentPattern: "default values are not supported",
  ChainExpression: "optional chaining (`?.`) is not supported: check for `undefined` first",
  TaggedTemplateExpression: "tagged templates are not supported",
  ImportExpression: "drones cannot load modules",
  ImportDeclaration: "drones cannot load modules",
  ExportNamedDeclaration: "drones cannot export anything",
  ExportDefaultDeclaration: "drones cannot export anything",
  MetaProperty: "`new.target` and `import.meta` are not supported",
  ObjectPattern: "destructuring is supported only in `let` / `const` declarations",
  ArrayPattern: "destructuring is supported only in `let` / `const` declarations",
};

const BINARY: Record<string, number> = {
  "+": O.ADD, "-": O.SUB, "*": O.MUL, "/": O.DIV, "%": O.MOD,
  "<": O.LT, "<=": O.LE, ">": O.GT, ">=": O.GE, "===": O.SEQ, "!==": O.SNE,
};

const BINARY_REJECT: Record<string, string> = {
  "==": "use `===` instead of `==` (`==` converts types in surprising ways)",
  "!=": "use `!==` instead of `!=` (`!=` converts types in surprising ways)",
  "**": "`**` is not supported: multiply (`x * x`); powers of non-integers are not exact on every machine",
  in: "`in` is not supported: compare with `undefined` (`obj.key !== undefined`)",
  instanceof: "`instanceof` is not supported: use `Array.isArray(x)` or `typeof`",
  "&": "bitwise operators are not supported",
  "|": "bitwise operators are not supported (did you mean `||`?)",
  "^": "bitwise operators are not supported",
  "<<": "bitwise operators are not supported",
  ">>": "bitwise operators are not supported",
  ">>>": "bitwise operators are not supported",
};

const COMPOUND: Record<string, number> = { "+=": O.ADD, "-=": O.SUB, "*=": O.MUL, "/=": O.DIV, "%=": O.MOD };

const MATH_FUNCS = NATIVES.filter((d) => d.name.startsWith("Math.")).map((d) => d.name.slice(5));

function fail(node: N, message: string): never {
  const loc = node?.loc?.start ?? { line: 1, column: 0 };
  throw new CompileError(message, loc.line, loc.column + 1);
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
    if (c === name) continue;
    const d = c.toLowerCase() === name.toLowerCase() ? 0 : editDistance(name, c);
    if (d <= bestD && (best === null || d < bestD)) {
      best = c;
      bestD = d;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Pass 1: validation and capture analysis

interface ABinding {
  name: string;
  node: N;
  kind: "let" | "const" | "function" | "param";
  fn: AFn;
  declEnd: number;
  global: boolean;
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

/** Names a declaration statement introduces: [id node, kind, declaration end]. */
function declaredIds(stmt: N): [N, ABinding["kind"], number][] {
  if (stmt.type === "FunctionDeclaration") return [[stmt.id, "function", stmt.start]];
  if (stmt.type !== "VariableDeclaration") return [];
  const out: [N, ABinding["kind"], number][] = [];
  for (const d of stmt.declarations) for (const id of patternIds(d.id)) out.push([id, stmt.kind, d.end]);
  return out;
}

function patternIds(p: N): N[] {
  if (!p) return [];
  if (p.type === "Identifier") return [p];
  if (p.type === "ArrayPattern") {
    const out: N[] = [];
    for (const el of p.elements) {
      if (el === null) continue;
      if (el.type !== "Identifier") fail(el, el.type === "RestElement" ? UNSUPPORTED.RestElement! : el.type === "AssignmentPattern" ? UNSUPPORTED.AssignmentPattern! : "nested destructuring is not supported: destructure in two steps");
      out.push(el);
    }
    return out;
  }
  if (p.type === "ObjectPattern") {
    const out: N[] = [];
    for (const prop of p.properties) {
      if (prop.type === "RestElement") fail(prop, UNSUPPORTED.RestElement!);
      if (prop.computed) fail(prop, "computed keys in destructuring are not supported");
      if (prop.value.type !== "Identifier") fail(prop.value, prop.value.type === "AssignmentPattern" ? UNSUPPORTED.AssignmentPattern! : "nested destructuring is not supported: destructure in two steps");
      out.push(prop.value);
    }
    return out;
  }
  fail(p, `${p.type} is not supported here`);
}

class Analyzer {
  readonly captured = new Set<N>();
  private fn: AFn = { parent: null };
  private scope: AScope;
  private loopDepth = 0;
  private inFunction = false;

  constructor() {
    this.scope = { vars: new Map(), fn: this.fn, global: true, parent: null };
  }

  program(ast: N): void {
    this.hoist(ast.body, this.scope);
    for (const s of ast.body) this.stmt(s);
  }

  private hoist(body: N[], scope: AScope): void {
    for (const s of body) {
      if (s.type === "VariableDeclaration" && s.kind === "var") fail(s, "`var` is not supported: use `let` (or `const` if it never changes)");
      for (const [id, kind, end] of declaredIds(s)) {
        const name: string = id.name;
        this.checkDeclName(id);
        if (scope.vars.has(name)) fail(id, `\`${name}\` is already declared in this scope`);
        scope.vars.set(name, { name, node: id, kind, fn: scope.fn, declEnd: end, global: scope.global });
      }
    }
  }

  private checkDeclName(id: N): void {
    const name: string = id.name;
    if (name === "undefined" || name === "NaN" || name === "Infinity") fail(id, `\`${name}\` cannot be redeclared`);
    if (FORBIDDEN_GLOBALS.has(name) && name !== "self" && name !== "global") fail(id, `\`${name}\` is a reserved name here: ${FORBIDDEN_GLOBALS.get(name)}`);
  }

  private withScope(fn: () => void, body?: N[]): void {
    const scope: AScope = { vars: new Map(), fn: this.fn, global: false, parent: this.scope };
    this.scope = scope;
    if (body) this.hoist(body, scope);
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
      if (FORBIDDEN_GLOBALS.has(name)) fail(id, `\`${name}\` is not available: ${FORBIDDEN_GLOBALS.get(name)}`);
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
        if (GLOBAL_FUNCTIONS.has(t.name) || NAMESPACES.has(t.name)) fail(t, `\`${t.name}\` is built in and cannot be assigned`);
        if (t.name === "undefined" || t.name === "NaN" || t.name === "Infinity") fail(t, `\`${t.name}\` cannot be assigned`);
      } else if (b.kind === "const") fail(t, `\`${t.name}\` is a constant: declare it with \`let\` to change it`);
      else if (b.kind === "function") fail(t, `\`${t.name}\` is a function declaration: declare it with \`let\` to replace it`);
      this.ref(t);
      return;
    }
    if (t.type === "MemberExpression") return this.expr(t);
    fail(t, UNSUPPORTED[t.type] ?? `cannot assign to ${t.type}`);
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
          () =>
            this.loop(() => {
              this.nested(s.body);
            }),
          [{ ...s.left, declarations: s.left.declarations.map((d: N) => ({ ...d, end: d.start })) }],
        );
      case "BreakStatement":
      case "ContinueStatement":
        if (s.label) fail(s, UNSUPPORTED.LabeledStatement!);
        if (this.loopDepth === 0) fail(s, `\`${s.type === "BreakStatement" ? "break" : "continue"}\` is only allowed inside a loop`);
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
    try {
      fn();
    } finally {
      this.loopDepth--;
    }
  }

  private func(f: N): void {
    if (f.async) fail(f, "`async` functions are not supported: step() runs once per tick, so keep state in variables between ticks");
    if (f.generator) fail(f, UNSUPPORTED.YieldExpression!);
    const outerFn = this.fn,
      outerLoop = this.loopDepth,
      outerIn = this.inFunction;
    this.fn = { parent: outerFn };
    this.loopDepth = 0;
    this.inFunction = true;
    const scope: AScope = { vars: new Map(), fn: this.fn, global: false, parent: this.scope };
    this.scope = scope;
    try {
      for (const p of f.params) {
        if (p.type !== "Identifier") fail(p, UNSUPPORTED[p.type] ?? "parameters must be plain names");
        this.checkDeclName(p);
        if (scope.vars.has(p.name)) fail(p, `duplicate parameter \`${p.name}\``);
        scope.vars.set(p.name, { name: p.name, node: p, kind: "param", fn: this.fn, declEnd: 0, global: false });
      }
      if (f.body.type === "BlockStatement") {
        this.hoist(f.body.body, scope);
        for (const s of f.body.body) this.stmt(s);
      } else this.expr(f.body);
    } finally {
      this.scope = scope.parent!;
      this.fn = outerFn;
      this.loopDepth = outerLoop;
      this.inFunction = outerIn;
    }
  }

  private expr(e: N): void {
    switch (e.type) {
      case "Identifier":
        if (NAMESPACES.has(e.name) && !this.resolve(e.name)) fail(e, `\`${e.name}\` can only be used to call its functions, such as \`${e.name === "Math" ? "Math.floor(x)" : e.name === "Object" ? "Object.keys(obj)" : "Array.isArray(x)"}\``);
        return this.ref(e);
      case "Literal":
        if (e.regex) fail(e, "regular expressions are not supported");
        if (typeof e.value === "bigint") fail(e, "BigInt literals are not supported");
        return;
      case "TemplateLiteral":
        return e.expressions.forEach((x: N) => this.expr(x));
      case "ArrayExpression":
        for (const el of e.elements) {
          if (el === null) fail(e, "holes in array literals are not supported");
          this.expr(el);
        }
        return;
      case "ObjectExpression":
        for (const p of e.properties) {
          if (p.type === "SpreadElement") fail(p, UNSUPPORTED.SpreadElement!);
          if (p.kind === "get" || p.kind === "set") fail(p, "getters and setters are not supported");
          if (p.method) fail(p, `methods are not supported: write \`${p.key.name ?? "name"}: (...) => ...\``);
          if (p.computed) fail(p, "computed keys `[k]: v` are not supported: create the object, then set `obj[k] = v`");
          const k = p.key.type === "Identifier" ? p.key.name : String(p.key.value);
          if (k === "__proto__") fail(p, "`__proto__` is not supported");
          this.expr(p.value);
        }
        return;
      case "MemberExpression":
        if (e.optional) fail(e, UNSUPPORTED.ChainExpression!);
        if (e.object.type === "Identifier" && NAMESPACES.has(e.object.name) && !this.resolve(e.object.name)) {
          if (e.computed) fail(e, `use \`${e.object.name}.name\`, not \`${e.object.name}[...]\``);
          return this.namespaceMember(e, false);
        }
        if (e.object.type === "Super") fail(e, "`super` is not supported");
        if (!e.computed && e.property.name === "__proto__") fail(e.property, "`__proto__` is not supported");
        this.expr(e.object);
        if (e.computed) this.expr(e.property);
        return;
      case "CallExpression":
        if (e.optional) fail(e, UNSUPPORTED.ChainExpression!);
        if (e.callee.type === "Super") fail(e, "`super` is not supported");
        if (e.callee.type === "MemberExpression" && !e.callee.computed && e.callee.object.type === "Identifier" && NAMESPACES.has(e.callee.object.name) && !this.resolve(e.callee.object.name)) {
          this.namespaceMember(e.callee, true);
        } else this.expr(e.callee);
        for (const a of e.arguments) {
          if (a.type === "SpreadElement") fail(a, UNSUPPORTED.SpreadElement!);
          this.expr(a);
        }
        return;
      case "ArrowFunctionExpression":
      case "FunctionExpression":
        return this.func(e);
      case "UnaryExpression":
        if (e.operator === "delete") fail(e, "`delete` is not supported: set the field to `undefined`, or build a new object");
        if (e.operator === "void") fail(e, "`void` is not supported: use `undefined`");
        if (e.operator === "~") fail(e, "bitwise operators are not supported");
        if (e.operator === "typeof" && e.argument.type === "Identifier" && !this.resolve(e.argument.name)) return;
        return this.expr(e.argument);
      case "BinaryExpression":
        if (BINARY_REJECT[e.operator]) fail(e, BINARY_REJECT[e.operator]!);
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
        if (e.left.type === "ObjectPattern" || e.left.type === "ArrayPattern") fail(e.left, UNSUPPORTED[e.left.type]!);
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

  private namespaceMember(m: N, call: boolean): void {
    const full = `${m.object.name}.${m.property.name}`;
    if (full === "Math.random") fail(m, "`Math.random()` is not available: use `random()`, which is seeded per drone so every run repeats exactly");
    if (call && NATIVE_ID.has(full)) return;
    if (!call && NAMESPACE_CONSTANTS.has(full)) return;
    if (!call && NATIVE_ID.has(full)) fail(m, `\`${full}\` can only be called: \`${full}(...)\``);
    if (m.object.name === "Math") fail(m, `\`${full}\` is not available. Math has: ${MATH_FUNCS.join(", ")} and PI (they give exactly the same result on every machine)`);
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
    case O.ADD: case O.SUB: case O.MUL: case O.DIV: case O.MOD: case O.LT: case O.LE: case O.GT: case O.GE: case O.SEQ: case O.SNE:
    case O.JF: case O.JT: case O.JFK: case O.JTK: case O.JNNK: case O.RET: case O.ADDL:
      return -1;
    case O.SETE:
      return -2;
    case O.CALL: case O.CALLM:
      return -a[a.length - 1]!;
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

class Compiler {
  readonly protos: FuncProto[] = [];
  readonly globals: string[] = [];
  readonly globalKinds: ("let" | "const" | "function")[] = [];
  private fs!: FnState;
  private readonly globalScope: CScope = { vars: new Map(), startSlot: 0, global: true, parent: null };

  constructor(
    private readonly src: string,
    private readonly captured: Set<N>,
    private readonly prelude: boolean,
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
    return this.finish(fs, 0, 1);
  }

  private finish(fs: FnState, nparams: number, line: number): FuncProto {
    return {
      name: fs.name,
      code: Int32Array.from(fs.code),
      lines: Int32Array.from(fs.lines),
      consts: fs.consts,
      nparams,
      nslots: fs.maxSlots,
      maxStack: fs.maxDepth + 4,
      captures: Int32Array.from(fs.captures),
      upvalNames: fs.upvalNames,
      locals: fs.locals,
      desc: fs.desc,
      prelude: fs.prelude,
      line,
    };
  }

  private text(node: N): string {
    const t = this.src.slice(node.start, node.end).replace(/\s+/g, " ");
    return t.length > 40 ? t.slice(0, 37) + "..." : t;
  }

  private setDesc(pc: number, node: N): void {
    this.fs.desc[pc] = this.text(node);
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
      // FnState scopes chain into the parent function's scope at creation; the
      // loop above stops at a scope whose parent is null (only the global one).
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
    const names = new Set<string>([...GLOBAL_FUNCTIONS, ...NAMESPACES]);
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
    const fs = new FnState(outer, name, this.prelude, outer.scope);
    this.fs = fs;
    fs.line = f.loc.start.line;
    // The function's own scope chains to the enclosing scope (lookup walks it via FnState.parent).
    fs.scope = { vars: new Map(), startSlot: 0, global: false, parent: null };
    const params: CBinding[] = [];
    for (const p of f.params) {
      const b = this.declare(p, "param");
      b.debug!.start = 0;
      params.push(b);
    }
    for (const b of params) if (b.where === "box") fs.emit(O.WRAPBOX, b.index);
    if (f.body.type === "BlockStatement") {
      this.hoist(f.body.body);
      for (const s of f.body.body) this.stmt(s);
      fs.emit(O.RETU);
    } else {
      this.line(f.body); // a line event for single-expression arrows, so "step into" stops in them
      this.expr(f.body);
      fs.emit(O.RET);
    }
    for (const b of fs.scope.vars.values()) if (b.debug) b.debug.end = fs.pc;
    const proto = this.finish(fs, f.params.length, f.loc.start.line);
    this.fs = outer;
    this.protos.push(proto);
    return this.protos.length - 1;
  }

  // ---- statements

  private line(node: N): void {
    this.fs.line = node.loc.start.line;
    if (!this.prelude) this.fs.emit(O.LINE, node.loc.start.line);
  }

  private stmt(s: N): void {
    const fs = this.fs;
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
        const top = fs.label();
        this.line(s);
        const forever = s.test.type === "Literal" && !!s.test.value;
        const jEnd = forever ? [] : this.jumpIfFalse(s.test);
        const loop = this.loopBody(s.body);
        for (const c of loop.continues) fs.patch(c, top);
        fs.patch(fs.jump(O.JMP), top);
        for (const j of jEnd) fs.patch(j);
        for (const b of loop.breaks) fs.patch(b);
        fs.label();
        return;
      }
      case "ForStatement":
        return this.forStmt(s);
      case "ForOfStatement":
        return this.forOf(s);
      case "BreakStatement":
        this.line(s);
        fs.loops[fs.loops.length - 1]!.breaks.push(fs.jump(O.JMP));
        return;
      case "ContinueStatement":
        this.line(s);
        fs.loops[fs.loops.length - 1]!.continues.push(fs.jump(O.JMP));
        return;
      case "ReturnStatement":
        this.line(s);
        if (s.argument) {
          this.expr(s.argument);
          fs.emit(O.RET);
        } else fs.emit(O.RETU);
        return;
      default:
        fail(s, `${s.type} is not supported`);
    }
  }

  private loopBody(body: N): LoopCtx {
    const fs = this.fs;
    const loop: LoopCtx = { breaks: [], continues: [] };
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
    this.destructure(d.id, d.init, (id) => this.storeDecl(lookupLocal(id)));
  }

  /** Destructure the value on top of the stack (pops it). */
  private destructure(p: N, init: N | null, store: (id: N) => void): void {
    const fs = this.fs;
    if (p.type === "ArrayPattern") {
      const n = p.elements.length;
      const at = fs.emit(O.UNPACK, n);
      if (init) this.setDesc(at, init);
      for (let i = n - 1; i >= 0; i--) {
        const el = p.elements[i];
        if (el === null) fs.emit(O.POP);
        else store(el);
      }
    } else {
      const keys: string[] = p.properties.map((prop: N) => (prop.key.type === "Identifier" ? prop.key.name : String(prop.key.value)));
      const at = fs.emit(O.UNPACKO, fs.k(keys), keys.length);
      if (init) this.setDesc(at, init);
      for (let i = keys.length - 1; i >= 0; i--) store(p.properties[i].value);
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
    const loop = this.loopBody(s.body);
    const cont = fs.label();
    for (const c of loop.continues) fs.patch(c, cont);
    // A fresh binding per iteration for loop variables captured by closures.
    for (const b of scope.vars.values()) if (b.where === "box") fs.emit(O.COPYBOX, b.index);
    if (s.update) {
      fs.line = s.update.loc.start.line;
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
      if (d.id.type === "Identifier") this.storeDecl(inner.vars.get(d.id.name)!);
      else this.destructure(d.id, null, (id) => this.storeDecl(inner.vars.get(id.name)!));
    }
    const loop = this.loopBody(s.body);
    this.exitScope(inner);
    for (const c of loop.continues) fs.patch(c, top);
    fs.patch(fs.jump(O.JMP), top);
    fs.patch(jEnd);
    for (const b of loop.breaks) fs.patch(b);
    fs.label();
    this.exitScope(outer);
  }

  // ---- conditions: compiled as jumps, without materialising && / || / ! values

  /** Emit `e` as a condition; returns the jumps taken when it is falsy (it falls through when truthy). */
  private jumpIfFalse(e: N): number[] {
    const fs = this.fs;
    const saved = fs.line;
    fs.line = e.loc.start.line;
    try {
      if (e.type === "UnaryExpression" && e.operator === "!") return this.jumpIfTrue(e.argument);
      if (e.type === "LogicalExpression" && e.operator === "&&") return [...this.jumpIfFalse(e.left), ...this.jumpIfFalse(e.right)];
      if (e.type === "LogicalExpression" && e.operator === "||") {
        const t = this.jumpIfTrue(e.left);
        const f = this.jumpIfFalse(e.right);
        for (const j of t) fs.patch(j);
        return f;
      }
      this.expr(e);
      return [fs.jump(O.JF)];
    } finally {
      fs.line = saved;
    }
  }

  /** Emit `e` as a condition; returns the jumps taken when it is truthy. */
  private jumpIfTrue(e: N): number[] {
    const fs = this.fs;
    const saved = fs.line;
    fs.line = e.loc.start.line;
    try {
      if (e.type === "UnaryExpression" && e.operator === "!") return this.jumpIfFalse(e.argument);
      if (e.type === "LogicalExpression" && e.operator === "||") return [...this.jumpIfTrue(e.left), ...this.jumpIfTrue(e.right)];
      if (e.type === "LogicalExpression" && e.operator === "&&") {
        const f = this.jumpIfFalse(e.left);
        const t = this.jumpIfTrue(e.right);
        for (const j of f) fs.patch(j);
        return t;
      }
      this.expr(e);
      return [fs.jump(O.JT)];
    } finally {
      fs.line = saved;
    }
  }

  // ---- expressions

  /** Compile an expression, leaving its value on the stack (nothing if `discard`). */
  private expr(e: N, discard = false, nameHint?: string): void {
    const fs = this.fs;
    const savedLine = fs.line;
    fs.line = e.loc.start.line;
    switch (e.type) {
      case "AssignmentExpression":
        this.assign(e, discard);
        break;
      case "UpdateExpression":
        this.update(e, discard);
        break;
      default:
        this.value(e, nameHint);
        if (discard) fs.emit(O.POP);
    }
    fs.line = savedLine;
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
        for (const el of e.elements) this.expr(el);
        fs.emit(O.ARR, e.elements.length);
        return;
      case "ObjectExpression": {
        const keys: string[] = [];
        for (const p of e.properties) {
          keys.push(p.key.type === "Identifier" ? p.key.name : String(p.key.value));
          this.expr(p.value, false, keys[keys.length - 1]);
        }
        fs.emit(O.OBJ, fs.k(keys), keys.length);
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
        this.expr(e.argument);
        fs.emit(e.operator === "-" ? O.NEG : e.operator === "+" ? O.POS : e.operator === "!" ? O.NOT : O.TYPEOF);
        return;
      case "BinaryExpression":
        this.expr(e.left);
        this.expr(e.right);
        fs.emit(BINARY[e.operator]!);
        return;
      case "LogicalExpression": {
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

  private member(e: N): void {
    const fs = this.fs;
    if (!e.computed && e.object.type === "Identifier" && NAMESPACES.has(e.object.name) && !this.lookup(e.object.name)) {
      fs.emit(O.CONST, fs.k(NAMESPACE_CONSTANTS.get(`${e.object.name}.${e.property.name}`)));
      return;
    }
    if (!e.computed) {
      const name: string = e.property.name;
      if (e.object.type === "Identifier") {
        const b = this.lookup(e.object.name);
        if (b && b.where === "slot" && b.fs === fs) {
          const at = fs.emit(O.GETLP, b.index, fs.k(name));
          this.setDesc(at, e.object);
          return;
        }
      }
      this.expr(e.object);
      const at = fs.emit(O.GETP, fs.k(name));
      this.setDesc(at, e.object);
      return;
    }
    this.expr(e.object);
    this.expr(e.property);
    const at = fs.emit(O.GETE);
    this.setDesc(at, e.object);
  }

  private call(e: N): void {
    const fs = this.fs;
    const c = e.callee;
    const argc = e.arguments.length;
    if (c.type === "MemberExpression" && !c.computed) {
      if (c.object.type === "Identifier" && NAMESPACES.has(c.object.name) && !this.lookup(c.object.name)) {
        for (const a of e.arguments) this.expr(a);
        fs.emit(O.CALLN, NATIVE_ID.get(`${c.object.name}.${c.property.name}`)!, argc);
        return;
      }
      this.expr(c.object);
      for (const a of e.arguments) this.expr(a);
      const at = fs.emit(O.CALLM, fs.k(c.property.name), argc);
      this.setDesc(at, c.object);
      return;
    }
    if (c.type === "Identifier" && !this.lookup(c.name)) {
      const id = NATIVE_ID.get(c.name);
      if (id !== undefined && GLOBAL_FUNCTIONS.has(c.name)) {
        for (const a of e.arguments) this.expr(a);
        fs.emit(O.CALLN, id, argc);
        return;
      }
    }
    this.expr(c);
    for (const a of e.arguments) this.expr(a);
    const at = fs.emit(O.CALL, argc);
    this.setDesc(at, c);
  }

  private assign(e: N, discard: boolean): void {
    const fs = this.fs;
    const t = e.left;
    const op = e.operator === "=" ? -1 : COMPOUND[e.operator]!;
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
        fs.emit(O.ADDL, b.index);
        return;
      }
      if (op >= 0) this.loadBinding(b);
      this.expr(e.right, false, t.name);
      if (op >= 0) fs.emit(op);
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
      if (op >= 0) fs.emit(op);
      this.setDesc(fs.emit(O.SETE), t.object);
    } else {
      this.expr(t.object);
      const k = fs.k(t.property.name);
      if (op >= 0) {
        fs.emit(O.DUP);
        this.setDesc(fs.emit(O.GETP, k), t.object);
      }
      this.expr(e.right, false, t.property.name);
      if (op >= 0) fs.emit(op);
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
        fs.emit(O.INCL, b.index, e.operator === "++" ? 1 : -1);
        return;
      }
      this.loadBinding(b);
      if (postfix) {
        fs.emit(O.POS);
        fs.emit(O.DUP);
      }
      fs.emit(inc);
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
      fs.emit(O.POS);
      fs.emit(O.SET, tmp);
    }
    fs.emit(inc);
    this.setDesc(t.computed ? fs.emit(O.SETE) : fs.emit(O.SETP, fs.k(t.property.name)), t.object);
    if (postfix) {
      fs.emit(O.POP);
      fs.emit(O.LOAD, tmp);
      fs.nslots--;
    } else if (discard) fs.emit(O.POP);
  }
}

/** Parse, validate and compile a drone script. Throws CompileError. */
export function compileProgram(source: string, opts: { prelude?: boolean } = {}): Program {
  let ast: AcornNode;
  try {
    ast = parse(source, { ecmaVersion: 2022, sourceType: "script", locations: true, allowHashBang: false });
  } catch (e) {
    const err = e as SyntaxError & { loc?: { line: number; column: number } };
    const msg = err.message.replace(/\s*\(\d+:\d+\)$/, "");
    throw new CompileError(`syntax error: ${msg}`, err.loc?.line ?? 1, (err.loc?.column ?? 0) + 1);
  }
  const an = new Analyzer();
  an.program(ast);
  const c = new Compiler(source, an.captured, !!opts.prelude);
  const main = c.program(ast);
  return { main, protos: c.protos, globals: c.globals, globalKinds: c.globalKinds };
}

/** Bytecode listing, for tests and the report. */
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
