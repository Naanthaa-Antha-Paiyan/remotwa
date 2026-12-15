// Tiny expression language for the display: numbers, strings, variables, + - * /, comparisons, && || !, a ? b : c,
// and min max abs pad len clamp. No loops, no assignments, no user functions: every expression terminates.
import { LIMITS, Op, OP_ARITY, VARS, VAR_INDEX } from './ops';

export class ExprError extends Error { constructor(message: string, public col = 0) { super(message); } }
export type Val = number | string;
export type VarValues = Record<string, Val>;

// ---------- tokenizer ----------
type Tok = { k: 'num' | 'str' | 'id' | 'op' | 'eof'; v: string; col: number };
function tokenize(src: string): Tok[] {
  const out: Tok[] = []; let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\t') { i++; continue; }
    if (c >= '0' && c <= '9') { let j = i; while (j < src.length && src[j] >= '0' && src[j] <= '9') j++; out.push({ k: 'num', v: src.slice(i, j), col: i }); i = j; continue; }
    if (c === "'" || c === '"') {
      let j = i + 1; while (j < src.length && src[j] !== c) j++;
      if (j >= src.length) throw new ExprError('text in quotes is not closed', i);
      out.push({ k: 'str', v: src.slice(i + 1, j), col: i }); i = j + 1; continue;
    }
    if (/[A-Za-z_]/.test(c)) { let j = i; while (j < src.length && /[A-Za-z0-9_.]/.test(src[j])) j++; out.push({ k: 'id', v: src.slice(i, j), col: i }); i = j; continue; }
    const two = src.slice(i, i + 2);
    if (['==', '!=', '<=', '>=', '&&', '||'].includes(two)) { out.push({ k: 'op', v: two, col: i }); i += 2; continue; }
    if ('+-*/<>!?:(),'.includes(c)) { out.push({ k: 'op', v: c, col: i }); i++; continue; }
    throw new ExprError(`unexpected character "${c}"`, i);
  }
  out.push({ k: 'eof', v: '', col: src.length });
  return out;
}

// ---------- parser (precedence climbing) -> AST ----------
type Ast =
  | { n: 'int'; v: number } | { n: 'str'; v: string } | { n: 'var'; id: number }
  | { n: 'un'; op: number; a: Ast } | { n: 'bin'; op: number; a: Ast; b: Ast }
  | { n: 'sel'; c: Ast; a: Ast; b: Ast } | { n: 'fn'; op: number; args: Ast[] };

const FUNCS: Record<string, { op: number; argc: number }> = {
  min: { op: Op.Min, argc: 2 }, max: { op: Op.Max, argc: 2 }, abs: { op: Op.Abs, argc: 1 },
  pad: { op: Op.Pad, argc: 2 }, len: { op: Op.Len, argc: 1 }, clamp: { op: Op.Clamp, argc: 3 },
};
const BIN_LEVELS: Array<Record<string, number>> = [
  { '||': Op.Or }, { '&&': Op.And }, { '==': Op.Eq, '!=': Op.Ne },
  { '<': Op.Lt, '<=': Op.Le, '>': Op.Gt, '>=': Op.Ge }, { '+': Op.Add, '-': Op.Sub }, { '*': Op.Mul, '/': Op.Div },
];

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
function unknownName(name: string, col: number): ExprError {
  const best = [...VARS.map((v) => v.name), ...Object.keys(FUNCS)].map((n) => [n, editDistance(name, n)] as const).sort((x, y) => x[1] - y[1])[0];
  return new ExprError(`unknown name "${name}"${best && best[1] <= 3 ? ` (did you mean "${best[0]}"?)` : ''}`, col);
}

class Parser {
  i = 0;
  constructor(private t: Tok[]) {}
  private peek() { return this.t[this.i]; }
  private eat(v?: string): Tok { const tk = this.t[this.i]; if (v !== undefined && tk.v !== v) throw new ExprError(`expected "${v}"${tk.k === 'eof' ? ' but the expression ended' : ` but found "${tk.v}"`}`, tk.col); this.i++; return tk; }
  parse(): Ast { const a = this.ternary(); if (this.peek().k !== 'eof') throw new ExprError(`unexpected "${this.peek().v}"`, this.peek().col); return a; }
  private ternary(): Ast {
    const c = this.level(0);
    if (this.peek().k === 'op' && this.peek().v === '?') { this.eat('?'); const a = this.ternary(); this.eat(':'); const b = this.ternary(); return { n: 'sel', c, a, b }; }
    return c;
  }
  private level(l: number): Ast {
    if (l >= BIN_LEVELS.length) return this.unary();
    let a = this.level(l + 1);
    for (;;) {
      const tk = this.peek();
      if (tk.k !== 'op' || !(tk.v in BIN_LEVELS[l])) return a;
      this.i++; a = { n: 'bin', op: BIN_LEVELS[l][tk.v], a, b: this.level(l + 1) };
    }
  }
  private unary(): Ast {
    const tk = this.peek();
    if (tk.k === 'op' && tk.v === '!') { this.i++; return { n: 'un', op: Op.Not, a: this.unary() }; }
    if (tk.k === 'op' && tk.v === '-') { this.i++; const a = this.unary(); return a.n === 'int' ? { n: 'int', v: -a.v } : { n: 'un', op: Op.Neg, a }; }
    return this.primary();
  }
  private primary(): Ast {
    const tk = this.eat();
    if (tk.k === 'num') { const v = Number(tk.v); if (v > 32767) throw new ExprError('numbers above 32767 are not supported', tk.col); return { n: 'int', v }; }
    if (tk.k === 'str') return { n: 'str', v: tk.v };
    if (tk.k === 'op' && tk.v === '(') { const a = this.ternary(); this.eat(')'); return a; }
    if (tk.k === 'id') {
      if (this.peek().v === '(' && this.peek().k === 'op') {
        const f = FUNCS[tk.v]; if (!f) throw unknownName(tk.v, tk.col);
        this.eat('('); const args: Ast[] = [];
        if (!(this.peek().k === 'op' && this.peek().v === ')')) { do { args.push(this.ternary()); } while (this.peek().k === 'op' && this.peek().v === ',' && this.eat(',')); }
        this.eat(')');
        if (args.length !== f.argc) throw new ExprError(`${tk.v}() needs ${f.argc} value${f.argc > 1 ? 's' : ''}, got ${args.length}`, tk.col);
        return { n: 'fn', op: f.op, args };
      }
      if (tk.v in VAR_INDEX) return { n: 'var', id: VAR_INDEX[tk.v] };
      throw unknownName(tk.v, tk.col);
    }
    throw new ExprError(tk.k === 'eof' ? 'the expression ended too early' : `unexpected "${tk.v}"`, tk.col);
  }
}

// ---------- compiler ----------
export interface StringPool { add(s: string): number }
export function makePool(): StringPool & { items: string[] } {
  const items: string[] = [];
  return { items, add(s) { let i = items.indexOf(s); if (i < 0) { i = items.length; items.push(s); } return i; } };
}

function emit(a: Ast, out: number[], pool: StringPool): void {
  switch (a.n) {
    case 'int': { const v = a.v & 0xffff; out.push(Op.PushI16, v & 0xff, v >> 8); break; }
    case 'str': out.push(Op.PushStr, pool.add(a.v)); break;
    case 'var': out.push(Op.Var, a.id); break;
    case 'un': emit(a.a, out, pool); out.push(a.op); break;
    case 'bin': emit(a.a, out, pool); emit(a.b, out, pool); out.push(a.op); break;
    case 'sel': emit(a.c, out, pool); emit(a.a, out, pool); emit(a.b, out, pool); out.push(Op.Select); break;
    case 'fn': a.args.forEach((x) => emit(x, out, pool)); out.push(a.op); break;
  }
}

/** Maximum stack depth of a bytecode sequence; throws if it is unbalanced (also used by the firmware-side validator logic). */
export function stackDepth(code: ArrayLike<number>): number {
  let d = 0, max = 0;
  for (let i = 0; i < code.length;) {
    const op = code[i];
    if (op === Op.PushI16) { i += 3; d++; }
    else if (op === Op.PushStr || op === Op.Var) { i += 2; d++; }
    else if (op in OP_ARITY) { const n = OP_ARITY[op]; if (d < n) throw new ExprError('bad expression program (stack underflow)'); d -= n - 1; i++; }
    else throw new ExprError(`bad expression program (opcode ${op})`);
    if (d > max) max = d;
  }
  if (d !== 1) throw new ExprError('bad expression program (does not leave one value)');
  return max;
}

export function compileExpr(src: string, pool: StringPool): number[] {
  const toks = tokenize(src);
  if (toks.length - 1 > LIMITS.exprTokens) throw new ExprError(`expression is too long (${toks.length - 1} parts, max ${LIMITS.exprTokens})`);
  const ast = new Parser(toks).parse();
  const code: number[] = []; emit(ast, code, pool);
  if (stackDepth(code) > LIMITS.stack) throw new ExprError('expression is too deeply nested');
  if (code.length > 255) throw new ExprError('expression is too long');
  return code;
}

// ---------- reference virtual machine (the firmware implements exactly this) ----------
const clip = (s: string) => (s.length > LIMITS.valueLen ? s.slice(0, LIMITS.valueLen) : s);
const str = (v: Val) => (typeof v === 'string' ? v : String(v));
const toNum = (v: Val): number => { if (typeof v === 'number') return v; const m = /^-?\d+/.exec(v); return m ? Number(m[0]) | 0 : 0; };
const truthy = (v: Val) => (typeof v === 'number' ? v !== 0 : v.length > 0);
const i32 = (n: number) => n | 0;

export function runBytecode(code: ArrayLike<number>, strings: string[], vars: VarValues): Val {
  const st: Val[] = [];
  const get = (id: number): Val => { const name = VARS[id]?.name; const v = name === undefined ? undefined : vars[name]; return v === undefined ? (VARS[id]?.type === 'str' ? '' : 0) : v; };
  for (let i = 0; i < code.length;) {
    const op = code[i++];
    if (op === Op.PushI16) { let v = code[i] | (code[i + 1] << 8); i += 2; if (v >= 0x8000) v -= 0x10000; st.push(v); continue; }
    if (op === Op.PushStr) { st.push(strings[code[i++]] ?? ''); continue; }
    if (op === Op.Var) { st.push(get(code[i++])); continue; }
    const n = OP_ARITY[op];
    if (n === undefined || st.length < n) return 0;
    const a = st.splice(st.length - n, n);
    let r: Val;
    switch (op) {
      case Op.Add: r = (typeof a[0] === 'string' || typeof a[1] === 'string') ? clip(str(a[0]) + str(a[1])) : i32(toNum(a[0]) + toNum(a[1])); break;
      case Op.Sub: r = i32(toNum(a[0]) - toNum(a[1])); break;
      case Op.Mul: r = i32(Math.imul(toNum(a[0]), toNum(a[1]))); break;
      case Op.Div: { const d = toNum(a[1]); r = d === 0 ? 0 : i32(Math.trunc(toNum(a[0]) / d)); break; }
      case Op.Neg: r = i32(-toNum(a[0])); break;
      case Op.Not: r = truthy(a[0]) ? 0 : 1; break;
      case Op.Eq: r = ((typeof a[0] === 'string' || typeof a[1] === 'string') ? str(a[0]) === str(a[1]) : a[0] === a[1]) ? 1 : 0; break;
      case Op.Ne: r = ((typeof a[0] === 'string' || typeof a[1] === 'string') ? str(a[0]) !== str(a[1]) : a[0] !== a[1]) ? 1 : 0; break;
      case Op.Lt: r = toNum(a[0]) < toNum(a[1]) ? 1 : 0; break;
      case Op.Le: r = toNum(a[0]) <= toNum(a[1]) ? 1 : 0; break;
      case Op.Gt: r = toNum(a[0]) > toNum(a[1]) ? 1 : 0; break;
      case Op.Ge: r = toNum(a[0]) >= toNum(a[1]) ? 1 : 0; break;
      case Op.And: r = truthy(a[0]) && truthy(a[1]) ? 1 : 0; break;
      case Op.Or: r = truthy(a[0]) || truthy(a[1]) ? 1 : 0; break;
      case Op.Select: r = truthy(a[0]) ? a[1] : a[2]; break;
      case Op.Min: r = Math.min(toNum(a[0]), toNum(a[1])); break;
      case Op.Max: r = Math.max(toNum(a[0]), toNum(a[1])); break;
      case Op.Abs: r = i32(Math.abs(toNum(a[0]))); break;
      case Op.Pad: { const w = Math.max(0, Math.min(LIMITS.valueLen, toNum(a[1]))); r = str(a[0]).padStart(w, ' '); break; }
      case Op.Len: r = str(a[0]).length; break;
      case Op.Clamp: { const lo = toNum(a[1]), hi = toNum(a[2]); r = Math.max(lo, Math.min(hi, toNum(a[0]))); break; }
      default: return 0;
    }
    st.push(r);
  }
  return st.length === 1 ? st[0] : 0;
}

/** Convenience for the editor/tests: compile and run an expression source with the given variable values. */
export function evalExpr(src: string, vars: VarValues): Val {
  const pool = makePool(); const code = compileExpr(src, pool);
  return runBytecode(code, pool.items, vars);
}
export const asText = (v: Val): string => clip(str(v));
export const isTruthy = truthy;
export const asNumber = toNum;
