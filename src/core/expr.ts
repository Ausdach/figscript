import { StatementError, suggest } from './errors.js';
import { Cursor, describe, tokenize } from './lexer.js';

/** Points are 2-tuples; lists are arrays with `list` semantics. Both are plain arrays. */
export type Value = number | string | Value[] | Func;
export interface Func {
  kind: 'func';
  name: string;
  params: string[];
  body: Expr;
  env: Env;
  /** Set for curves created by `plot name = ...`; the sampled range, used by xmax() etc. */
  range?: [number, number];
}
export type Env = Map<string, Value>;

export type Expr =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string; col: number }
  | { t: 'name'; v: string; col: number }
  | { t: 'un'; op: string; a: Expr }
  | { t: 'bin'; op: string; a: Expr; b: Expr }
  | { t: 'cond'; c: Expr; a: Expr; b: Expr }
  | { t: 'call'; f: string; args: Expr[]; col: number }
  | { t: 'list'; items: Expr[] }
  | { t: 'range'; a: Expr; b: Expr; step?: Expr };

const PREC: Record<string, number> = {
  '||': 1, or: 1, '&&': 2, and: 2, '==': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4,
  '+': 5, '-': 5, '*': 6, '/': 6, '%': 6, '^': 8,
};
const MAX_DEPTH = 60;

export function parseExpr(c: Cursor, depth = 0): Expr {
  const cond = parseBin(c, 1, depth);
  if (c.accept('?')) {
    const a = parseExpr(c, depth + 1);
    c.expect(':', 'in "condition ? a : b"');
    return { t: 'cond', c: cond, a, b: parseExpr(c, depth + 1) };
  }
  return cond;
}

function parseBin(c: Cursor, min: number, depth: number): Expr {
  if (depth > MAX_DEPTH) c.fail('This expression is nested too deeply');
  let left = parseUnary(c, depth + 1);
  for (;;) {
    const t = c.cur;
    const p = t.kind === 'op' || t.kind === 'id' ? PREC[t.text] : undefined;
    if (!Object.hasOwn(PREC, t.text) || p === undefined || p < min) return left;
    c.next();
    // "^" is right associative.
    left = { t: 'bin', op: t.text, a: left, b: parseBin(c, t.text === '^' ? p : p + 1, depth + 1) };
  }
}

function parseUnary(c: Cursor, depth: number): Expr {
  if (depth > MAX_DEPTH) c.fail('This expression is nested too deeply');
  if (c.accept('-')) return { t: 'un', op: '-', a: parseBin(c, 7, depth + 1) };
  if (c.accept('+')) return parseBin(c, 7, depth + 1);
  if (c.accept('!') || c.accept('not')) return { t: 'un', op: '!', a: parseBin(c, 7, depth + 1) };
  return parseAtom(c, depth + 1);
}

function parseAtom(c: Cursor, depth: number): Expr {
  const t = c.cur;
  if (t.kind === 'num') {
    c.next();
    const n = c.cur;
    if (n.kind === 'id' && n.start === t.end) {
      throw new StatementError(`"${t.text}${n.text}" needs a multiplication sign`, t.col, `write ${t.text}*${n.text}`);
    }
    return { t: 'num', v: t.num };
  }
  if (t.kind === 'str') { c.next(); return { t: 'str', v: t.text, col: t.col }; }
  if (t.kind === 'id') {
    c.next();
    if (c.cur.text === '(' && c.cur.kind === 'op' && c.cur.start === t.end) {
      c.next();
      return { t: 'call', f: t.text, args: parseItems(c, ')', depth), col: t.col };
    }
    return { t: 'name', v: t.text, col: t.col };
  }
  if (c.accept('(')) {
    const items = parseItems(c, ')', depth);
    if (!items.length) c.fail('Empty parentheses');
    return items.length === 1 ? items[0]! : { t: 'list', items };
  }
  if (c.accept('[')) {
    if (c.accept(']')) return { t: 'list', items: [] };
    const first = parseExpr(c, depth);
    if (c.accept('..')) {
      const b = parseExpr(c, depth);
      const step = c.accept('step') ? parseExpr(c, depth) : undefined;
      c.expect(']', 'to close the range');
      return { t: 'range', a: first, b, step };
    }
    const items = [first];
    while (c.accept(',')) items.push(parseExpr(c, depth));
    c.expect(']', 'to close the list');
    return { t: 'list', items };
  }
  return c.fail(`Expected a value, found ${describe(t)}`);
}

function parseItems(c: Cursor, close: string, depth: number): Expr[] {
  const items: Expr[] = [];
  if (c.accept(close)) return items;
  do items.push(parseExpr(c, depth)); while (c.accept(','));
  c.expect(close, 'to close the bracket');
  return items;
}

const num1 = (f: (x: number) => number) => ({ n: 1, f });
const num2 = (f: (x: number, y: number) => number) => ({ n: 2, f });
/** Triangle wave, period 1, starting at 0 and rising, amplitude 1. */
const tri = (x: number) => { const p = x - Math.floor(x); return p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4; };

/** Plain numeric functions. They apply element by element to lists. */
const NUMERIC: Record<string, { n: number; f: (...a: number[]) => number }> = {
  sqrt: num1(Math.sqrt), exp: num1(Math.exp), ln: num1(Math.log), log: num1(Math.log), log10: num1(Math.log10),
  log2: num1(Math.log2), abs: num1(Math.abs), sign: num1(Math.sign), floor: num1(Math.floor), ceil: num1(Math.ceil),
  round: num1(Math.round), sinh: num1(Math.sinh), cosh: num1(Math.cosh), tanh: num1(Math.tanh),
  atan2: num2(Math.atan2), hypot: num2(Math.hypot), mod: num2((a, b) => a - b * Math.floor(a / b)),
  pow: num2((a, b) => a ** b),
  clamp: { n: 3, f: (x, a, b) => Math.min(Math.max(x, a), b) },
  square: { n: 1, f: (x, duty = 0.5) => (x - Math.floor(x) < duty ? 1 : -1) },
  pulse: { n: 1, f: (x, duty = 0.5) => (x - Math.floor(x) < duty ? 1 : 0) },
  sawtooth: num1((x) => 2 * (x - Math.floor(x)) - 1),
  triangle: num1(tri),
  heaviside: num1((x) => (x >= 0 ? 1 : 0)),
  gauss: { n: 1, f: (x, mu = 0, s = 1) => Math.exp(-0.5 * ((x - mu) / s) ** 2) },
};
const OPTIONAL_ARGS: Record<string, number> = { square: 2, pulse: 2, gauss: 3 };
const TRIG = new Set(['sin', 'cos', 'tan']);
const ATRIG = new Set(['asin', 'acos', 'atan']);
const SPECIAL = new Set(['min', 'max', 'sum', 'len', 'mean', 'xmax', 'xmin', 'ymax', 'ymin', 'polar', 'mag', 'arg', 'at', 'rand', 'deg', 'rad']);
export const FUNCTION_NAMES = [...Object.keys(NUMERIC), ...TRIG, ...ATRIG, ...SPECIAL].sort();
export const CONSTANTS: Record<string, number> = { pi: Math.PI, π: Math.PI, tau: 2 * Math.PI, e: Math.E, inf: Infinity, nan: NaN, true: 1, false: 0 };

/** Work budget shared by a whole render, so a hostile figure ends in an error instead of a hang. */
export class Evaluator {
  ops = 0;
  degrees = false;
  private depth = 0;
  private seed = 1;
  constructor(readonly maxOps = 20_000_000) {}

  eval(e: Expr, env: Env): Value {
    if (++this.ops > this.maxOps) throw new StatementError('This figure needs too much computation', 0, 'use fewer samples, loops or nested functions');
    switch (e.t) {
      case 'num': return e.v;
      case 'str': return this.interpolate(e.v, env, e.col);
      case 'name': {
        const v = env.get(e.v) ?? (Object.hasOwn(CONSTANTS, e.v) ? CONSTANTS[e.v] : undefined);
        if (v === undefined) throw this.unknown(e.v, env, e.col);
        // A bare curve name inside a formula means "its value here".
        if (isFunc(v) && v.params.length === 1 && env.has(v.params[0]!)) return this.call(v, [env.get(v.params[0]!)!], e.col);
        return v;
      }
      case 'un': return map1(this.eval(e.a, env), e.op === '-' ? (x) => -x : (x) => (x ? 0 : 1));
      case 'cond': return truthy(this.eval(e.c, env)) ? this.eval(e.a, env) : this.eval(e.b, env);
      case 'list': return e.items.map((x) => this.eval(x, env));
      case 'range': {
        const a = this.num(e.a, env), b = this.num(e.b, env);
        return rangeValues(a, b, e.step ? this.num(e.step, env) : a <= b ? 1 : -1);
      }
      case 'bin': return this.charge(this.binary(e, env));
      case 'call': return this.charge(this.callNamed(e, env));
    }
  }

  /** Work on a list costs one unit per element. */
  private charge(v: Value): Value { if (Array.isArray(v)) this.ops += v.length; return v; }

  num(e: Expr, env: Env, what = 'a number'): number {
    const v = this.eval(e, env);
    if (typeof v !== 'number') throw new StatementError(`Expected ${what}, got ${typeName(v)}`, colOf(e));
    return v;
  }

  call(f: Func, args: Value[], col = 0): Value {
    if (args.length !== f.params.length) {
      throw new StatementError(`${f.name}() takes ${f.params.length} value${f.params.length === 1 ? '' : 's'}, got ${args.length}`, col);
    }
    if (this.depth > 80) throw new StatementError(`${f.name}() calls itself without end`, col);
    const env = new Map(f.env);
    env.set(f.name, f);
    f.params.forEach((p, i) => env.set(p, args[i]!));
    this.depth++;
    try { return this.eval(f.body, env); } finally { this.depth--; }
  }

  private unknown(name: string, env: Env, col: number): StatementError {
    const near = suggest(name, [...env.keys(), ...Object.keys(CONSTANTS), ...FUNCTION_NAMES]);
    return new StatementError(`Unknown name "${name}"`, col, near ? `did you mean "${near}"?` : `define it first with: let ${name} = ...`);
  }

  private binary(e: Extract<Expr, { t: 'bin' }>, env: Env): Value {
    const { op } = e;
    if (op === '&&' || op === 'and') return truthy(this.eval(e.a, env)) && truthy(this.eval(e.b, env)) ? 1 : 0;
    if (op === '||' || op === 'or') return truthy(this.eval(e.a, env)) || truthy(this.eval(e.b, env)) ? 1 : 0;
    const a = this.eval(e.a, env), b = this.eval(e.b, env);
    if (typeof a === 'string' || typeof b === 'string') {
      if (op === '==') return a === b ? 1 : 0;
      if (op === '!=') return a !== b ? 1 : 0;
      throw new StatementError(`Cannot use "${op}" on text`, colOf(e.a), op === '+' ? 'put values into text with {name}' : undefined);
    }
    return map2(a, b, BIN[op]!, colOf(e.a));
  }

  private callNamed(e: Extract<Expr, { t: 'call' }>, env: Env): Value {
    const { f, col } = e;
    const user = env.get(f);
    if (user !== undefined) {
      if (!isFunc(user)) throw new StatementError(`"${f}" is ${typeName(user)}, not a function`, col, `for multiplication write ${f}*(...)`);
      return this.call(user, e.args.map((a) => this.eval(a, env)), col);
    }
    const count = (lo: number, hi = lo) => {
      if (e.args.length < lo || e.args.length > hi) {
        throw new StatementError(`${f}() takes ${lo === hi ? lo : `${lo} to ${hi}`} value${hi === 1 ? '' : 's'}, got ${e.args.length}`, col);
      }
    };
    if (f === 'xmax' || f === 'xmin' || f === 'ymax' || f === 'ymin') { count(1); return this.extremum(f, e, env); }
    if (Object.hasOwn(NUMERIC, f)) {
      const d = NUMERIC[f]!;
      count(d.n, OPTIONAL_ARGS[f] ?? d.n);
      return mapN(e.args.map((a) => this.eval(a, env)), d.f, col);
    }
    const args = () => e.args.map((a) => this.eval(a, env));
    if (TRIG.has(f)) {
      count(1);
      const g = Math[f as 'sin'], k = this.degrees ? Math.PI / 180 : 1;
      return mapN(args(), (x) => g(x! * k), col);
    }
    if (ATRIG.has(f)) {
      count(1);
      const g = Math[f as 'asin'], k = this.degrees ? 180 / Math.PI : 1;
      return mapN(args(), (x) => g(x!) * k, col);
    }
    if (!SPECIAL.has(f)) {
      const near = suggest(f, [...FUNCTION_NAMES, ...[...env].filter(([, v]) => isFunc(v)).map(([k]) => k)]);
      throw new StatementError(`Unknown function "${f}"`, col, near ? `did you mean "${near}"?` : `define it with: let ${f}(x) = ...`);
    }
    const flat = () => args().flatMap((v) => (Array.isArray(v) ? v : [v])).map((v) => asNum(v, col));
    switch (f) {
      case 'min': return flat().reduce((a, b) => Math.min(a, b), Infinity);
      case 'max': return flat().reduce((a, b) => Math.max(a, b), -Infinity);
      case 'sum': return flat().reduce((a, b) => a + b, 0);
      case 'mean': { const v = flat(); return v.reduce((a, b) => a + b, 0) / v.length; }
      case 'len': { count(1); const v = args()[0]!; return Array.isArray(v) || typeof v === 'string' ? v.length : 1; }
      case 'deg': count(1); return mapN(args(), (x) => (x! * 180) / Math.PI, col);
      case 'rad': count(1); return mapN(args(), (x) => (x! * Math.PI) / 180, col);
      case 'polar': {
        count(2);
        const [r, a] = args().map((v) => asNum(v, col)) as [number, number];
        return [r * Math.cos((a * Math.PI) / 180), r * Math.sin((a * Math.PI) / 180)];
      }
      case 'mag': { count(1); const p = asPoint(args()[0]!, col); return Math.hypot(p[0], p[1]); }
      case 'arg': { count(1); const p = asPoint(args()[0]!, col); return (Math.atan2(p[1], p[0]) * 180) / Math.PI; }
      case 'at': {
        count(2);
        const [l, i] = args();
        if (!Array.isArray(l)) throw new StatementError('at(list, index) needs a list', col);
        const v = l[asNum(i!, col)];
        if (v === undefined) throw new StatementError(`Index ${String(i)} is outside the list (0 to ${l.length - 1})`, col);
        return v;
      }
      default: { // rand: repeatable, so the same text always gives the same picture
        count(0);
        this.seed = (this.seed * 48271) % 2147483647;
        return this.seed / 2147483647;
      }
    }
  }

  private extremum(f: string, e: Extract<Expr, { t: 'call' }>, env: Env): number {
    const a = e.args[0]!;
    const curve = a.t === 'name' ? env.get(a.v) : undefined;
    if (!isFunc(curve) || !curve.range) {
      throw new StatementError(`${f}() needs a curve drawn earlier`, e.col, 'name it first, for example: plot y1 = sin(x)');
    }
    const [lo, hi] = curve.range, n = 720, want = f.endsWith('max') ? 1 : -1;
    const g = (x: number) => { const v = this.call(curve, [x], e.col); return typeof v === 'number' && Number.isFinite(v) ? v * want : -Infinity; };
    let bi = 0, bv = -Infinity;
    for (let i = 0; i <= n; i++) { const v = g(lo + ((hi - lo) * i) / n); if (v > bv + 1e-12) { bv = v; bi = i; } }
    // Refine with a golden-section style search between the neighbours.
    let l = lo + ((hi - lo) * Math.max(0, bi - 1)) / n, r = lo + ((hi - lo) * Math.min(n, bi + 1)) / n;
    let bx = lo + ((hi - lo) * bi) / n;
    for (let i = 0; i < 40; i++) {
      const m1 = l + (r - l) / 3, m2 = r - (r - l) / 3;
      if (g(m1) < g(m2)) l = m1; else r = m2;
    }
    const m = (l + r) / 2;
    if (g(m) > bv + 1e-12) { bx = m; bv = g(m); }
    return f[0] === 'x' ? bx : bv * want;
  }

  /** Replaces {expr} and {expr:.2} in text. A backslash keeps the next character as it is. */
  interpolate(s: string, env: Env, col = 0): string {
    let out = '';
    for (let i = 0; i < s.length; i++) {
      const c = s[i]!;
      if (c === '\\') {
        const n = s[++i] ?? '';
        out += n === 'n' ? '\n' : n === '_' || n === '^' || n === '\\' ? `\\${n}` : n;
      } else if ((c === '_' || c === '^') && s[i + 1] === '{') {
        // Subscript group: its text is literal, but {{expr}} inside is still replaced.
        let depth = 1, j = i + 2;
        while (j < s.length && depth) { if (s[j] === '{') depth++; else if (s[j] === '}') depth--; j++; }
        if (depth) throw new StatementError(`Missing "}" in text`, col);
        out += `${c}{${this.interpolate(s.slice(i + 2, j - 1), env, col)}}`;
        i = j - 1;
      } else if (c === '{') {
        const j = s.indexOf('}', i);
        if (j < 0) throw new StatementError('Missing "}" in text', col, 'write \\{ for a plain brace');
        const m = /^(.*?)(?::\.(\d+))?$/.exec(s.slice(i + 1, j))!;
        let v: Value;
        try {
          const cur = new Cursor(tokenize(m[1]!));
          const e = parseExpr(cur);
          if (!cur.done) cur.fail(`Unexpected ${describe(cur.cur)}`);
          v = this.eval(e, env);
        } catch (err) {
          if (err instanceof StatementError) throw new StatementError(`In {${m[1]}}: ${err.message}`, col, err.hint);
          throw err;
        }
        out += m[2] !== undefined && typeof v === 'number' ? v.toFixed(Math.min(12, Number(m[2]))) : showValue(v);
        i = j;
      } else out += c;
    }
    return out;
  }
}

const BIN: Record<string, (a: number, b: number) => number> = {
  '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b, '%': (a, b) => a % b, '^': (a, b) => a ** b,
  '==': (a, b) => +(a === b), '!=': (a, b) => +(a !== b), '<': (a, b) => +(a < b), '>': (a, b) => +(a > b), '<=': (a, b) => +(a <= b), '>=': (a, b) => +(a >= b),
};

export const isFunc = (v: unknown): v is Func => typeof v === 'object' && v !== null && !Array.isArray(v) && (v as Func).kind === 'func';
const truthy = (v: Value) => (Array.isArray(v) ? v.length > 0 : isFunc(v) || Boolean(v));

export function rangeValues(a: number, b: number, step: number): number[] {
  if (![a, b, step].every(Number.isFinite) || step === 0) throw new StatementError('A range needs finite ends and a step other than 0');
  const n = Math.floor((b - a) / step + 1e-9);
  if (n < 0) return [];
  if (n > 20_000) throw new StatementError(`This range has ${n + 1} values; the limit is 20001`);
  return Array.from({ length: n + 1 }, (_, i) => a + i * step);
}

export function typeName(v: Value): string {
  if (typeof v === 'number') return 'a number';
  if (typeof v === 'string') return 'text';
  return isFunc(v) ? `the function ${v.name}()` : v.length === 2 ? 'a point or list' : 'a list';
}
export function showValue(v: Value): string {
  if (typeof v === 'number') return Number.isFinite(v) ? String(Number(v.toPrecision(6))) : v > 0 ? '∞' : v < 0 ? '-∞' : 'NaN';
  if (typeof v === 'string') return v;
  if (isFunc(v)) return `${v.name}()`;
  return `(${v.map(showValue).join(', ')})`;
}
export function asNum(v: Value, col = 0): number {
  if (typeof v !== 'number') throw new StatementError(`Expected a number, got ${typeName(v)}`, col);
  return v;
}
export function asPoint(v: Value, col = 0): [number, number] {
  if (!Array.isArray(v) || v.length !== 2 || typeof v[0] !== 'number' || typeof v[1] !== 'number') {
    throw new StatementError(`Expected a point like (1, 2), got ${typeName(v)}`, col);
  }
  return [v[0], v[1]];
}
export function colOf(e: Expr): number {
  if ('col' in e) return e.col;
  if (e.t === 'bin' || e.t === 'un') return colOf(e.a);
  if (e.t === 'cond') return colOf(e.c);
  if (e.t === 'list' && e.items[0]) return colOf(e.items[0]);
  return 0;
}

function map1(v: Value, f: (x: number) => number): Value {
  return Array.isArray(v) ? v.map((x) => map1(x, f)) : f(asNum(v));
}
function map2(a: Value, b: Value, f: (x: number, y: number) => number, col: number): Value {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) throw new StatementError(`Lists have different lengths (${a.length} and ${b.length})`, col);
    return a.map((x, i) => map2(x, b[i]!, f, col));
  }
  if (Array.isArray(a)) return a.map((x) => map2(x, b, f, col));
  if (Array.isArray(b)) return b.map((y) => map2(a, y, f, col));
  return f(asNum(a, col), asNum(b, col));
}
function mapN(args: Value[], f: (...a: number[]) => number, col: number): Value {
  const list = args.find(Array.isArray) as Value[] | undefined;
  if (!list) return f(...args.map((a) => asNum(a, col)));
  return list.map((_, i) => mapN(args.map((a) => {
    if (!Array.isArray(a)) return a;
    if (a.length !== list.length) throw new StatementError(`Lists have different lengths (${list.length} and ${a.length})`, col);
    return a[i]!;
  }), f, col));
}
