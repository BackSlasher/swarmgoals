// Bytecode for the drone JS subset. A stack machine: operands are inline
// Int32 words after the opcode. Every opcode except LINE costs one instruction
// against the drone's per-tick budget, plus per-element work where noted (see
// docs/jsvm.md, "Cost model"). The set is frozen: changing it changes
// instruction counts, which level budgets are tuned against (costs.test.ts
// pins them). Plain numeric constants (not an enum) so the interpreter's
// switch compares literals.

export const NOP = 0;
export const CONST = 1; // k: push consts[k]
export const UNDEF = 2;
export const NULL = 3;
export const TRUE = 4;
export const FALSE = 5;
export const INT = 6; // n: push small integer literal
export const POP = 7;
export const DUP = 8;
export const DUP2 = 9;
export const LOAD = 10; // s: push slot
export const STORE = 11; // s: pop into slot
export const SET = 12; // s: store top into slot, keep it
export const LOADB = 13; // s: push box value at slot (TDZ checked)
export const STOREB = 14; // s
export const SETB = 15; // s
export const NEWBOX = 16; // s: slot = new box (TDZ)
export const WRAPBOX = 17; // s: slot = new box(slot value)   (boxed parameters)
export const COPYBOX = 18; // s: slot = new box(old box value) (per-iteration loop bindings)
export const LOADU = 19; // i: push upvalue (TDZ checked)
export const STOREU = 20; // i
export const SETU = 21; // i
export const LOADG = 22; // g: push global (TDZ checked)
export const STOREG = 23; // g: pop into global (assignment; TDZ checked)
export const SETG = 24; // g
export const DEFG = 25; // g: pop into global (declaration)
export const UNDEFREF = 26; // k: throw "`name` is not defined"
export const LOADBI = 27; // id: push a builtin function value
export const GETP = 28; // k: obj -> obj[consts[k]]
export const GETLP = 29; // s k: push slot.consts[k] (fused LOAD + GETP)
export const GETE = 30; // obj key -> value
export const SETP = 31; // k: obj val -> val
export const SETE = 32; // obj key val -> val
export const ADD = 33;
export const SUB = 34;
export const MUL = 35;
export const DIV = 36;
export const MOD = 37;
export const LT = 38;
export const LE = 39;
export const GT = 40;
export const GE = 41;
export const SEQ = 42;
export const SNE = 43;
export const NEG = 44;
export const POS = 45;
export const NOT = 46;
export const TYPEOF = 47;
export const INC = 48; // ToNumber(v) + 1
export const DEC = 49;
export const INCL = 50; // s d: slot = +slot + d (statement-level i++ / i += 1 on a plain local)
export const JMP = 51; // t
export const JF = 52; // t: pop; jump if falsy
export const JT = 53; // t: pop; jump if truthy
export const JFK = 54; // t: if falsy jump (keep) else pop     (&&)
export const JTK = 55; // t: if truthy jump (keep) else pop    (||)
export const JNNK = 56; // t: if not nullish jump (keep) else pop (??)
export const CALL = 57; // argc|mode<<16: callee args... -> result (mode: what the caller does with the result, CALL_USE/DISCARD/PASS)
export const CALLM = 58; // k argc|mode<<16: obj args... -> result (method call: array methods, or a function stored in an object)
export const CALLN = 59; // id argc: args... -> result (builtin by id: host API, Math.*, ...)
export const RET = 60;
export const RETU = 61;
export const ARR = 62; // n
export const OBJ = 63; // k n: consts[k] is the key list; values on the stack
export const CLOSURE = 64; // p: proto index
export const FOROF_INIT = 65; // check the iterable at the top is an array
export const FOROF = 66; // s t: arr in slot s, index in slot s+1; push next element or jump to t
export const TEMPLATE = 67; // n: concatenate n values with String()
export const LINE = 68; // line: statement boundary (debugger); free
export const UNPACK = 69; // n: arr -> arr[0] .. arr[n-1]   (const [x, y] = ...)
export const UNPACKO = 70; // k n: obj -> obj[keys[0]] .. obj[keys[n-1]]   (const {x, y} = ...)
// superinstructions (one instruction each against the budget)
export const JLT = 71; // t: pop b, a; jump to t unless a < b   (fused LT + JF)
export const JLE = 72; // t
export const JGT = 73; // t
export const JGE = 74; // t
export const JSEQ = 75; // t: jump unless a === b
export const JSNE = 76; // t: jump unless a !== b
export const ADDI = 77; // n: top + n  (fused INT n + ADD)
export const SUBI = 78; // n
export const MULI = 79; // n
export const MODI = 80; // n
export const ADDL = 81; // s: slot = slot + pop()   (local += expr, statement)
export const FOROFL = 82; // s t d: FOROF that stores the element straight into local slot d
// language features added after the spike
export const POW = 83; // a b -> a ** b (mathx.pow: correctly rounded)
export const IN = 84; // key obj -> key in obj
export const JNIL = 85; // t d: optional chaining: if top is null/undefined, drop d more values, leave undefined, jump to t
export const APPEND = 86; // arr v -> arr   (array literal element after a spread)
export const SPREADA = 87; // arr iterable -> arr   ([...xs]; +1 per element)
export const OBJSPREAD = 88; // obj src -> obj   ({...o}; +1 per key)
export const OBJSET = 89; // k: obj v -> obj   (object literal key after a spread)
export const CALLV = 90; // mode: callee argsArray -> result   (f(...xs); +1 per argument)
export const CALLMV = 91; // k mode: obj argsArray -> result   (o.m(...xs); +1 per argument)
export const TOARR = 92; // v -> array   (array destructuring source: arrays pass, strings split into code points)
export const OBJCHK = 93; // v -> v   (object destructuring source: null/undefined throw)
export const RESTA = 94; // n: arr -> arr.slice(n)   (+1 per element)
export const RESTO = 95; // k: obj -> copy without keys consts[k]   (+1 per key)
export const JNUNDEF = 96; // t: if top !== undefined jump to t (keep) else pop   (default values)
// soft reads: a missing property or index gives undefined instead of an error
// (the left of `??`, after `?.`, under `typeof`, destructuring with a default)
export const GETPS = 97; // k: like GETP
export const GETLPS = 98; // s k: like GETLP
export const GETES = 99; // like GETE

/** What a call's caller does with the result (high bits of CALL/CALLM's argc word, CALLV/CALLMV's operand).
 *  A script function that ends without `return value` is an error when its result is used. */
export const CALL_USE = 0;
/** `f();` as a statement (or a for-loop clause): the result is dropped. */
export const CALL_DISCARD = 1;
/** `return f()` / `() => f()`: the result is the caller's own result, so the caller's caller decides. */
export const CALL_PASS = 2;

export const OP_NAMES: readonly string[] = ["NOP", "CONST", "UNDEF", "NULL", "TRUE", "FALSE", "INT", "POP", "DUP", "DUP2", "LOAD", "STORE", "SET", "LOADB", "STOREB", "SETB", "NEWBOX", "WRAPBOX", "COPYBOX", "LOADU", "STOREU", "SETU", "LOADG", "STOREG", "SETG", "DEFG", "UNDEFREF", "LOADBI", "GETP", "GETLP", "GETE", "SETP", "SETE", "ADD", "SUB", "MUL", "DIV", "MOD", "LT", "LE", "GT", "GE", "SEQ", "SNE", "NEG", "POS", "NOT", "TYPEOF", "INC", "DEC", "INCL", "JMP", "JF", "JT", "JFK", "JTK", "JNNK", "CALL", "CALLM", "CALLN", "RET", "RETU", "ARR", "OBJ", "CLOSURE", "FOROF_INIT", "FOROF", "TEMPLATE", "LINE", "UNPACK", "UNPACKO", "JLT", "JLE", "JGT", "JGE", "JSEQ", "JSNE", "ADDI", "SUBI", "MULI", "MODI", "ADDL", "FOROFL", "POW", "IN", "JNIL", "APPEND", "SPREADA", "OBJSPREAD", "OBJSET", "CALLV", "CALLMV", "TOARR", "OBJCHK", "RESTA", "RESTO", "JNUNDEF", "GETPS", "GETLPS", "GETES"];

export const OP_SIZE: Record<number, number> = {};
const sizes: [number, number][] = [
  [CONST, 2], [INT, 2], [LOAD, 2], [STORE, 2], [SET, 2], [LOADB, 2], [STOREB, 2], [SETB, 2],
  [NEWBOX, 2], [WRAPBOX, 2], [COPYBOX, 2], [LOADU, 2], [STOREU, 2], [SETU, 2], [LOADG, 2],
  [STOREG, 2], [SETG, 2], [DEFG, 2], [UNDEFREF, 2], [LOADBI, 2], [GETP, 2], [GETLP, 3], [SETP, 2],
  [INCL, 3], [JMP, 2], [JF, 2], [JT, 2], [JFK, 2], [JTK, 2], [JNNK, 2], [CALL, 2], [CALLM, 3],
  [CALLN, 3], [ARR, 2], [OBJ, 3], [CLOSURE, 2], [FOROF, 3], [TEMPLATE, 2], [LINE, 2], [UNPACK, 2], [UNPACKO, 3],
  [JLT, 2], [JLE, 2], [JGT, 2], [JGE, 2], [JSEQ, 2], [JSNE, 2], [ADDI, 2], [SUBI, 2], [MULI, 2], [MODI, 2], [ADDL, 2], [FOROFL, 4],
  [JNIL, 3], [OBJSET, 2], [CALLV, 2], [CALLMV, 3], [RESTA, 2], [RESTO, 2], [JNUNDEF, 2], [GETPS, 2], [GETLPS, 3],
];
for (const [op, n] of sizes) OP_SIZE[op] = n;
export const opSize = (op: number): number => OP_SIZE[op] ?? 1;
