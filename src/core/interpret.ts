import { FigError, type Issue, StatementError, suggest } from './errors.js';
import { asNum, asPoint, type Env, Evaluator, type Expr, isFunc, parseExpr, rangeValues, typeName, type Value } from './expr.js';
import { Cursor, describe, tokenize } from './lexer.js';
import type { AxesPanel, AxisSpec, DrawPanel, Figure, Item, Lane, Panel, Pos, Pt, Seg, Style, TimeRef, TimingPanel } from './scene.js';

const COLOR_KEYS = new Set(['color', 'fill']);
const NUM_KEYS = new Set(['width', 'opacity', 'size', 'r', 'w', 'h', 'dx', 'dy', 'height', 'samples', 'from', 'to', 'length', 'radius', 'phase', 'period']);
const WORD_KEYS = new Set(['pos', 'zero', 'unit']);
const STYLE_FLAGS = ['dashed', 'dotted', 'solid', 'bold', 'boxed'];
const STYLE_KEYS = ['color', 'fill', 'width', 'opacity', 'size', 'pos', 'dx', 'dy'];
const POSITIONS = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw', 'c'];
const MAX_STATEMENTS = 20_000;
const MAX_POINTS = 400_000;

interface Opts { labels: string[]; flags: Set<string>; kv: Map<string, number | string>; style: Style }
type PanelOf<K> = K extends 'axes' ? AxesPanel : K extends 'timing' ? TimingPanel : DrawPanel;
type Handler = (c: Cursor, col: number) => void;

export function interpret(source: string): Figure {
  return new Interpreter(source).run();
}

class Interpreter {
  private readonly fig: Figure = { width: 800, panels: [] };
  private readonly env: Env = new Map();
  private readonly ev = new Evaluator();
  private readonly issues: Issue[] = [];
  private readonly failedNames = new Set<string>();
  private readonly lines: string[];
  private statements = 0;
  private points = 0;
  private lineNo = 0;
  /** Timing nodes of the current panel. */
  private nodes = new Map<string, Required<TimeRef>>();

  constructor(source: string) {
    if (source.length > 200_000) throw new FigError([{ line: 1, column: 0, message: 'The figure text is longer than 200,000 characters' }]);
    this.lines = source.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  }

  run(): Figure {
    this.block(0, this.lines.length);
    if (!this.issues.length && !this.fig.panels.length) {
      this.issues.push({ line: 1, column: 0, message: 'There is nothing to draw', hint: 'start a panel with axes, canvas, phasor or timing' });
    }
    if (this.issues.length) throw new FigError(this.issues.sort((a, b) => a.line - b.line).slice(0, 20));
    return this.fig;
  }

  /** Runs lines [from, to). Returns false when a statement failed. */
  private block(from: number, to: number): boolean {
    let ok = true;
    for (let i = from; i < to; i++) {
      this.lineNo = i + 1;
      let jump: number | undefined;
      const good = this.guard(() => {
        const c = new Cursor(tokenize(this.lines[i]!));
        if (c.done) return;
        if (++this.statements > MAX_STATEMENTS) throw new StatementError(`This figure runs more than ${MAX_STATEMENTS} statements`);
        if (c.is('for')) {
          jump = this.matchingEnd(i, to);
          this.forLoop(c, i, jump);
          return;
        }
        if (c.is('end')) c.fail('"end" without a matching "for"');
        this.statement(c);
      }, i);
      if (!good) ok = false;
      if (jump !== undefined) i = jump;
      if (this.statements > MAX_STATEMENTS || this.issues.length > 50) return false;
    }
    return ok;
  }

  private guard(f: () => void, index: number): boolean {
    try { f(); return true; } catch (e) {
      if (!(e instanceof StatementError)) throw e;
      const missing = /^Unknown (?:name|function) "(.+?)"/.exec(e.message)?.[1];
      // Its definition already failed, so a second message would only be noise.
      if (missing && this.failedNames.has(missing)) return false;
      const issue = { line: index + 1, column: e.column, message: e.message, hint: e.hint };
      if (!this.issues.some((x) => x.line === issue.line && x.message === issue.message)) this.issues.push(issue);
      const def = /^\s*(?:let|plot|step|vector)\s+([\p{L}_][\p{L}\p{N}_]*)\s*(?:\([^)]*\)\s*)?=/u.exec(this.lines[index]!)?.[1];
      if (def) this.failedNames.add(def);
      const dirs = /^\s*(?:frame|axis)\s+([\p{L}_][\p{L}\p{N}_]*)(?:\s*,\s*([\p{L}_][\p{L}\p{N}_]*))?/u.exec(this.lines[index]!);
      dirs?.slice(1).forEach((n) => n && this.failedNames.add(n));
      return false;
    }
  }

  private matchingEnd(i: number, to: number): number {
    let depth = 0;
    for (let j = i; j < to; j++) {
      const w = /^\s*(for|end)\b/.exec(this.lines[j]!)?.[1];
      if (w === 'for') depth++;
      if (w === 'end' && --depth === 0) return j;
    }
    throw new StatementError('This "for" has no matching "end"');
  }

  private forLoop(c: Cursor, start: number, end: number): void {
    c.next();
    const name = c.ident('a loop variable');
    let values: Value[];
    if (c.accept('=')) {
      const a = this.num(c); c.expect('..', 'in "for k = 0..5"'); const b = this.num(c);
      const step = c.accept('step') ? this.num(c) : a <= b ? 1 : -1;
      values = rangeValues(a, b, step);
    } else {
      c.expect('in', 'or "=" after the loop variable');
      const v = this.value(c);
      if (!Array.isArray(v)) c.fail(`"for ... in" needs a list, got ${typeName(v)}`);
      values = v;
    }
    this.finish(c);
    const old = this.env.get(name);
    for (const v of values) {
      // An empty loop also costs time, so each round counts.
      if (++this.statements > MAX_STATEMENTS) throw new StatementError(`This figure runs more than ${MAX_STATEMENTS} statements`);
      this.env.set(name, v);
      if (!this.block(start + 1, end)) break;
    }
    if (old === undefined) this.env.delete(name); else this.env.set(name, old);
  }

  // ---- reading helpers ----
  private value(c: Cursor): Value { return this.ev.eval(parseExpr(c), this.env); }
  private num(c: Cursor): number { const col = c.cur.col; return finite(asNum(this.value(c), col), col); }
  private point(c: Cursor): Pt {
    const col = c.cur.col, p = asPoint(this.value(c), col);
    finite(p[0], col); finite(p[1], col);
    return p;
  }
  private text(c: Cursor): string { const t = c.next(); return this.ev.interpolate(t.text, this.env, t.col); }
  private finish(c: Cursor): void { if (!c.done) c.fail(`Unexpected ${describe(c.cur)}`); }

  /** Reads the trailing label, flags and key=value options, in any order. */
  private opts(c: Cursor, keys: string[] = [], flags: string[] = [], maxLabels = 1): Opts {
    const okKeys = [...STYLE_KEYS, ...keys], okFlags = [...STYLE_FLAGS, ...flags];
    const o: Opts = { labels: [], flags: new Set(), kv: new Map(), style: {} };
    while (!c.done) {
      const t = c.cur;
      if (t.kind === 'str') {
        if (o.labels.length >= maxLabels) c.fail(maxLabels ? `Only ${maxLabels} label${maxLabels > 1 ? 's' : ''} allowed here` : 'No label allowed here');
        o.labels.push(this.text(c));
        if (c.is(',') && c.peek().kind === 'str') c.next();
        continue;
      }
      if (t.kind !== 'id') c.fail(`Unexpected ${describe(t)}`, t.kind === 'op' ? 'check the formula before it' : undefined);
      c.next();
      if (c.accept('=')) {
        if (!okKeys.includes(t.text)) throw this.unknownOption(t.text, t.col, okKeys);
        o.kv.set(t.text, this.optValue(c, t.text));
      } else {
        if (okKeys.includes(t.text)) throw new StatementError(`Option "${t.text}" needs a value`, t.col, `write ${t.text}=...`);
        if (!okFlags.includes(t.text)) throw this.unknownOption(t.text, t.col, [...okFlags, ...okKeys]);
        o.flags.add(t.text);
      }
    }
    const s = o.style, n = (k: string) => o.kv.get(k) as number | undefined;
    s.color = o.kv.get('color') as string | undefined;
    s.fill = o.kv.get('fill') as string | undefined;
    s.width = n('width'); s.opacity = n('opacity'); s.size = n('size'); s.dx = n('dx'); s.dy = n('dy');
    if (s.width !== undefined && (s.width < 0 || s.width > 50)) c.fail('width must be between 0 and 50');
    if (s.size !== undefined && (s.size <= 0 || s.size > 200)) c.fail('size must be between 0 and 200');
    if (s.opacity !== undefined && (s.opacity < 0 || s.opacity > 1)) c.fail('opacity must be between 0 and 1');
    s.pos = o.kv.get('pos') as Pos | undefined;
    if (s.pos && !POSITIONS.includes(s.pos)) c.fail(`Unknown pos "${s.pos}"`, `use one of ${POSITIONS.join(', ')}`);
    for (const d of ['dashed', 'dotted', 'solid'] as const) if (o.flags.has(d)) s.dash = d;
    s.bold = o.flags.has('bold') || undefined;
    s.boxed = o.flags.has('boxed') || undefined;
    return o;
  }

  private unknownOption(name: string, col: number, ok: string[]): StatementError {
    const near = suggest(name, ok);
    return new StatementError(`Unknown option "${name}"`, col, near ? `did you mean "${near}"?` : `available: ${[...new Set(ok)].join(', ')}`);
  }

  private optValue(c: Cursor, key: string): number | string {
    if (COLOR_KEYS.has(key)) {
      const t = c.cur;
      if (t.kind === 'color') { c.next(); return t.text; }
      if (t.kind === 'num') { // color=3 picks a palette slot, handy in loops
        const n = this.num(c);
        if (!Number.isInteger(n) || n < 1 || n > 8) c.fail('A palette color is a whole number from 1 to 8');
        return `@${n - 1}`;
      }
      if (t.kind === 'str') { const s = this.text(c); if (!/^(#[0-9a-f]{3,8}|[a-z]+)$/i.test(s)) c.fail(`"${s}" is not a color`); return s; }
      const id = c.ident('a color');
      const v = this.env.get(id);
      if (typeof v === 'number' && Number.isInteger(v)) return `@${(((v - 1) % 8) + 8) % 8}`;
      if (typeof v === 'string' && /^(#[0-9a-f]{3,8}|[a-z]+)$/i.test(v)) return v;
      if (!COLOR_NAMES.has(id.toLowerCase())) {
        const near = suggest(id, COLOR_NAMES);
        throw new StatementError(`Unknown color "${id}"`, t.col, near ? `did you mean "${near}"?` : 'use a name such as blue, or a hex value such as #3366cc');
      }
      return id;
    }
    if (WORD_KEYS.has(key)) return c.cur.kind === 'str' ? this.text(c) : c.ident('a word');
    if (NUM_KEYS.has(key)) return this.num(c);
    return c.fail(`Option "${key}" cannot be read`);
  }

  // ---- panels ----
  private panel<K extends Panel['kind']>(...kinds: K[]): PanelOf<K> {
    const p = this.fig.panels.at(-1);
    if (!p) throw new StatementError('No panel is open yet', 0, `add a line starting with "${kinds[0]}" above this one`);
    if (!(kinds as string[]).includes(p.kind)) throw new StatementError(`This command does not work in a "${p.kind}" panel`, 0, `it belongs in: ${kinds.join(', ')}`);
    return p as PanelOf<K>;
  }
  private drawable() { return this.panel('axes', 'canvas', 'phasor'); }
  private add(item: Item): void {
    if (this.points > MAX_POINTS) throw new StatementError(`This figure has more than ${MAX_POINTS} points`);
    (this.drawable() as AxesPanel | DrawPanel).items.push(item);
  }
  private open(p: Panel): void { this.fig.panels.push(p); this.nodes = new Map(); }

  private statement(c: Cursor): void {
    const t = c.cur;
    if (t.kind !== 'id') c.fail(`A line starts with a command, found ${describe(t)}`);
    const h = Object.hasOwn(this.commands, t.text) ? this.commands[t.text] : undefined;
    if (!h) {
      const near = suggest(t.text, Object.keys(this.commands));
      c.fail(`Unknown command "${t.text}"`, near ? `did you mean "${near}"?` : c.peek().text === '=' ? `to define a value write: let ${t.text} = ...` : undefined);
    }
    c.next();
    h(c, t.col);
    this.finish(c);
  }

  private readonly commands: Record<string, Handler> = {
    figure: (c: Cursor) => {
      if (this.fig.panels.length) c.fail('"figure" must come before the first panel');
      while (!c.done) {
        if (c.cur.kind === 'str') this.fig.title = this.text(c);
        else if (c.accept('size')) {
          c.accept('=');
          const [w, h] = this.pair(c, 'a size such as 900x600');
          if (w < 200 || w > 4000 || h < 100 || h > 6000) c.fail('The size must be between 200x100 and 4000x6000');
          this.fig.width = w; this.fig.height = h;
        } else if (c.accept('width')) {
          c.expect('=');
          const w = this.num(c);
          if (w < 200 || w > 4000) c.fail('The width must be between 200 and 4000');
          this.fig.width = w;
        } else if (c.accept('theme')) {
          c.accept('=');
          const v: string = c.ident('light or dark');
          if (v !== 'light' && v !== 'dark') c.fail(`Unknown theme "${v}"`, 'use light or dark');
          this.fig.theme = v;
        } else c.fail(`Unexpected ${describe(c.cur)}`, 'figure takes a title, size=WxH, width= and theme=');
      }
    },
    layout: (c: Cursor) => {
      const [r, k] = this.pair(c, 'rows and columns such as 2x1');
      if (r < 1 || k < 1 || r > 20 || k > 6) c.fail('The layout can have up to 20 rows and 6 columns');
      this.fig.layout = [r, k];
    },
    angles: (c: Cursor) => {
      const u = c.ident('deg or rad');
      if (u !== 'deg' && u !== 'rad') c.fail(`Unknown angle unit "${u}"`, 'use deg or rad');
      this.ev.degrees = u === 'deg';
    },
    let: (c: Cursor) => {
      do {
        const col = c.cur.col, name = c.ident('a name');
        if (c.is('(')) {
          c.next();
          const params: string[] = [];
          do params.push(c.ident('a parameter name')); while (c.accept(','));
          c.expect(')'); c.expect('=', 'after the function name');
          this.env.set(name, { kind: 'func', name, params, body: parseExpr(c), env: new Map(this.env) });
        } else {
          c.expect('=', `after "${name}"`);
          const e = parseExpr(c);
          try { this.env.set(name, this.ev.eval(e, this.env)); } catch (err) {
            const p = this.fig.panels.at(-1), v = p?.kind === 'axes' ? p.x.name : 'x';
            if (err instanceof StatementError && err.message === `Unknown name "${v}"`) {
              throw new StatementError(err.message, err.column || col, `for a function of ${v} write: let ${name}(${v}) = ...`);
            }
            throw err;
          }
        }
      } while (c.accept(','));
    },
    note: (c: Cursor) => {
      const p = this.fig.panels.at(-1);
      if (!p) c.fail('No panel is open yet', 'put the note after the panel it belongs to');
      if (c.cur.kind !== 'str') c.fail('note needs a text in double quotes');
      p.notes.push(this.text(c));
    },

    axes: (c: Cursor) => {
      const p: AxesPanel = { kind: 'axes', x: { name: 'x' }, y: { name: 'y' }, items: [], grid: true, equal: false, notes: [], line: this.lineNo };
      this.open(p);
      if (c.cur.kind === 'str') p.title = this.text(c);
      c.accept(',');
      if (this.atAxis(c)) {
        p.x = this.axisSpec(c);
        if (c.accept(',') || this.atAxis(c)) p.y = this.axisSpec(c);
      }
      if (p.x.name === p.y.name) c.fail('Both axes have the same name');
      const o = this.opts(c, ['height'], ['nogrid', 'equal'], 0);
      p.grid = !o.flags.has('nogrid'); p.equal = o.flags.has('equal');
      p.height = this.height(o);
    },
    canvas: (c: Cursor) => {
      const p: DrawPanel = { kind: 'canvas', items: [], radius: 0, rotate: false, notes: [], line: this.lineNo };
      this.open(p);
      if (c.cur.kind === 'str') p.title = this.text(c);
      if (this.atAxis(c)) {
        const x = this.axisSpec(c); c.expect(',', 'between the two ranges'); const y = this.axisSpec(c);
        if (!x.range || !y.range) c.fail('canvas needs two ranges', 'for example: canvas x = 0..10, y = 0..6');
        p.bounds = [[x.range[0], y.range[0]], [x.range[1], y.range[1]]];
      }
      p.height = this.height(this.opts(c, ['height'], [], 0));
    },
    phasor: (c: Cursor) => {
      const o = this.opts(c, ['height', 'radius', 'zero'], ['nocircle']);
      const zero = o.kv.get('zero') ?? 'right';
      if (zero !== 'up' && zero !== 'right') c.fail(`Unknown zero direction "${zero}"`, 'use up or right');
      const radius = (o.kv.get('radius') as number | undefined) ?? 1;
      if (radius <= 0) c.fail('radius must be greater than 0');
      this.open({ kind: 'phasor', title: o.labels[0], items: [], radius, rotate: zero === 'up', height: this.height(o), notes: [], line: this.lineNo });
      if (!o.flags.has('nocircle')) this.add({ type: 'circle', c: [0, 0], r: radius, guide: true, style: { dash: 'dashed' } });
    },
    timing: (c: Cursor) => {
      const o = this.opts(c, ['height', 'period', 'unit'], ['ticks']);
      const period = (o.kv.get('period') as number | undefined) ?? 1;
      if (period <= 0) c.fail('period must be greater than 0');
      this.open({
        kind: 'timing', title: o.labels[0], lanes: [], edges: [], spans: [], end: 0, notes: [], line: this.lineNo, height: this.height(o),
        ticks: o.flags.has('ticks') || o.kv.has('period') || o.kv.has('unit'), period, unit: String(o.kv.get('unit') ?? ''),
      });
    },

    plot: (c: Cursor) => this.curve(c, false),
    step: (c: Cursor) => this.curve(c, true),
    scatter: (c: Cursor) => {
      const p = this.panel('axes');
      const pts = this.data(c, p).filter(ok);
      const o = this.opts(c);
      this.points += pts.length;
      this.add({ type: 'points', pts, label: o.labels[0], style: this.series(o.style) });
    },
    bar: (c: Cursor) => {
      const p = this.panel('axes');
      const pts = this.data(c, p);
      const o = this.opts(c, ['w']);
      const w = (o.kv.get('w') as number | undefined) ?? 0.7;
      if (w <= 0) c.fail('w must be greater than 0');
      this.points += pts.length;
      const series = p.items.filter((i) => i.type === 'bars').length;
      this.add({ type: 'bars', pts: pts.filter(ok), w, series, label: o.labels[0], style: this.series(o.style) });
    },
    fill: (c: Cursor) => {
      const p = this.panel('axes');
      const hi = parseExpr(c), lo = c.accept(',') ? parseExpr(c) : ({ t: 'num', v: 0 } as Expr);
      const { v, range } = this.domain(c, p);
      const where = c.accept('where') ? parseExpr(c) : undefined;
      const o = this.opts(c, ['samples']);
      const env = new Map(this.env), runs: { x: number; lo: number; hi: number }[][] = [];
      let run: { x: number; lo: number; hi: number }[] = [];
      for (const x of this.grid(range, p.x.log, o)) {
        env.set(v, x);
        const a = this.ev.num(hi, env), b = this.ev.num(lo, env);
        const on = Number.isFinite(a) && Number.isFinite(b) && (!where || this.ev.num(where, env, 'a condition'));
        if (on) run.push({ x, lo: b, hi: a });
        else if (run.length) { runs.push(run); run = []; }
      }
      if (run.length) runs.push(run);
      this.add({ type: 'area', runs, label: o.labels[0], style: this.series(o.style) });
    },
    hline: (c: Cursor) => this.rules(c, 'y'),
    vline: (c: Cursor) => this.rules(c, 'x'),
    band: (c: Cursor) => {
      const p = this.panel('axes');
      const name = c.ident('an axis name');
      if (name !== p.x.name && name !== p.y.name) c.fail(`"${name}" is not an axis here`, `use ${p.x.name} or ${p.y.name}`);
      c.expect('=', 'in "band x = 1..2"');
      const a = this.num(c); c.expect('..'); const b = this.num(c);
      const o = this.opts(c);
      this.add({ type: 'band', axis: name === p.x.name ? 'x' : 'y', a, b, label: o.labels[0], style: o.style });
    },
    legend: (c: Cursor) => {
      const p = this.panel('axes');
      const words = [c.ident('a legend position')];
      while (!c.done) { c.accept('-'); words.push(c.ident('a legend position')); }
      const w = words.join('-');
      const all = ['none', 'top', 'top-left', 'top-right', 'bottom-left', 'bottom-right'];
      if (!all.includes(w)) c.fail(`Unknown legend position "${w}"`, `use ${all.join(', ')}`);
      p.legend = w;
    },

    line: (c: Cursor) => this.segment(c, false),
    arrow: (c: Cursor) => this.segment(c, true),
    path: (c: Cursor) => this.poly(c, false),
    polygon: (c: Cursor) => this.poly(c, true),
    circle: (c: Cursor) => {
      this.drawable();
      const at = this.point(c), o = this.opts(c, ['r']), r = this.positive(o, 'r', 1);
      this.add({ type: 'circle', c: at, r, label: o.labels[0], style: o.style });
    },
    arc: (c: Cursor) => {
      this.drawable();
      const at = this.point(c), o = this.opts(c, ['r', 'from', 'to'], ['arrow']);
      this.add({
        type: 'arc', c: at, r: this.positive(o, 'r', 1), a: (o.kv.get('from') as number) ?? 0, b: (o.kv.get('to') as number) ?? 90,
        endArrow: o.flags.has('arrow'), label: o.labels[0], style: o.style,
      });
    },
    rect: (c: Cursor) => {
      this.drawable();
      const a = this.point(c), b = c.accept('->') ? this.point(c) : undefined;
      const o = this.opts(c, b ? [] : ['w', 'h']);
      const q: Pt = b ?? [a[0] + this.positive(o, 'w', 1), a[1] + this.positive(o, 'h', 1)];
      const style = { ...o.style };
      this.add({ type: 'line', closed: true, pts: [a, [q[0], a[1]], q, [a[0], q[1]]], style });
      if (o.labels[0]) this.add({ type: 'text', at: [(a[0] + q[0]) / 2, (a[1] + q[1]) / 2], label: o.labels[0], style: { size: style.size, bold: style.bold, pos: 'c', dx: style.dx, dy: style.dy } });
    },
    text: (c: Cursor) => {
      this.drawable();
      const at = this.point(c), o = this.opts(c);
      if (!o.labels[0]) c.fail('text needs something to show', 'for example: text (1, 2) "hello"');
      this.add({ type: 'text', at, label: o.labels[0], style: { ...o.style, pos: o.style.pos ?? 'c' } });
    },
    marker: (c: Cursor) => {
      this.drawable();
      const at = this.point(c), o = this.opts(c);
      this.add({ type: 'marker', at, label: o.labels[0], style: o.style });
    },
    span: (c: Cursor) => {
      const p = this.panel('axes', 'timing', 'canvas');
      if (p.kind === 'timing') {
        const a = this.timeRef(c, p); if (!c.accept('<->')) c.expect('->', 'between the two ends'); const b = this.timeRef(c, p);
        const o = this.opts(c);
        p.spans.push({ a, b, label: o.labels[0], style: o.style });
        return;
      }
      const col = c.cur.col, a = this.value(c);
      if (!c.accept('<->')) c.expect('->', 'between the two ends');
      const b = this.value(c);
      if (Array.isArray(a) || Array.isArray(b)) {
        const o = this.opts(c);
        this.add({ type: 'line', pts: [asPoint(a, col), asPoint(b, col)], startArrow: true, endArrow: true, labelAt: 'mid', label: o.labels[0], style: o.style });
        return;
      }
      if (p.kind === 'canvas') c.fail('In a canvas, span needs two points', 'for example: span (0, 1) -> (4, 1) "4 m"');
      const at = c.accept('at') ? this.num(c) : undefined;
      const o = this.opts(c);
      this.add({ type: 'span', a: finite(asNum(a, col), col), b: finite(asNum(b, col), col), at, label: o.labels[0], style: o.style });
    },

    axis: (c: Cursor) => {
      const p = this.panel('phasor');
      const name = c.cur.kind === 'id' && !c.is('at') ? c.next().text : undefined;
      let label = c.cur.kind === 'str' ? this.text(c) : undefined;
      c.expect('at', 'and an angle');
      const deg = this.num(c), o = this.opts(c, ['length']);
      label ??= o.labels[0] ?? name;
      const dir = polar(1, deg);
      if (name) this.env.set(name, dir);
      const len = this.positive(o, 'length', p.radius * 1.12);
      this.add({ type: 'line', pts: [[0, 0], scale(dir, len)], endArrow: true, labelAt: 'tip', label, style: this.series(o.style) });
    },
    frame: (c: Cursor) => {
      const p = this.panel('phasor');
      const a = c.ident('a name for the first axis'); c.expect(',', 'between the two axis names'); const b = c.ident('a name for the second axis');
      c.expect('at', 'and an angle');
      const deg = this.num(c), o = this.opts(c, ['length'], [], 2), len = this.positive(o, 'length', p.radius * 1.12);
      [a, b].forEach((n, i) => {
        const dir = polar(1, deg + 90 * i);
        this.env.set(n, dir);
        this.add({ type: 'line', pts: [[0, 0], scale(dir, len)], endArrow: true, labelAt: 'tip', label: o.labels[i] ?? n, style: this.series({ ...o.style }) });
      });
    },
    vector: (c: Cursor) => {
      this.panel('phasor');
      const name = c.cur.kind === 'id' && c.peek().text === '=' ? c.next().text : undefined;
      if (name) c.next();
      const col = c.cur.col, v = this.value(c);
      let vec: Pt, basis: [Pt, Pt, Pt] | undefined;
      if (typeof v === 'number') {
        c.expect('at', 'and an angle, because the length is a single number');
        vec = polar(finite(v, col), this.num(c));
      } else {
        vec = asPoint(v, col);
        if (c.accept('in')) {
          const d = this.point(c); c.expect(',', 'between the two axis names'); const q = this.point(c);
          basis = [d, q, vec];
          vec = [vec[0] * d[0] + vec[1] * q[0], vec[0] * d[1] + vec[1] * q[1]];
        }
      }
      finite(vec[0], col); finite(vec[1], col);
      const early = c.cur.kind === 'str' ? this.text(c) : undefined; // the label may stand before "from"
      const from: Pt = c.accept('from') ? this.point(c) : [0, 0];
      const o = this.opts(c, [], ['components'], early === undefined ? 1 : 0);
      if (early !== undefined) o.labels.push(early);
      const style = this.series(o.style), tip: Pt = [from[0] + vec[0], from[1] + vec[1]];
      if (o.flags.has('components')) {
        const corner: Pt = basis ? [from[0] + basis[0][0] * basis[2][0], from[1] + basis[0][1] * basis[2][0]] : [tip[0], from[1]];
        const other: Pt = [from[0] + tip[0] - corner[0], from[1] + tip[1] - corner[1]];
        for (const k of [corner, other]) this.add({ type: 'line', pts: [tip, k], guide: true, style: { ...style, width: 1.5, dash: 'dashed' } });
      }
      if (name) this.env.set(name, vec);
      this.add({ type: 'line', pts: [from, tip], endArrow: true, labelAt: 'tip', label: o.labels[0] ?? name, style: { ...style, width: style.width ?? 3.5 } });
    },
    project: (c: Cursor) => {
      this.panel('phasor');
      const v = this.point(c); c.expect('onto', 'and an axis name');
      const d = this.point(c), o = this.opts(c), len = Math.hypot(...d);
      if (!len) c.fail('Cannot project onto a zero-length direction');
      const k = (v[0] * d[0] + v[1] * d[1]) / (len * len), foot = scale(d, k);
      this.add({ type: 'line', pts: [v, foot], guide: true, style: { ...o.style, width: 1.5, dash: o.style.dash ?? 'dotted' } });
      this.add({ type: 'marker', at: foot, label: o.labels[0], style: o.style });
    },
    angle: (c: Cursor) => {
      const p = this.panel('phasor');
      const read = () => { const col = c.cur.col, v = this.value(c); if (typeof v === 'number') return finite(v, col); const q = asPoint(v, col); return (Math.atan2(q[1], q[0]) * 180) / Math.PI; };
      const a = read(); c.expect('->', 'between the two angles'); const b = read();
      const o = this.opts(c, ['r']);
      this.add({ type: 'arc', c: [0, 0], r: this.positive(o, 'r', p.radius * 0.35), a, b, endArrow: true, label: o.labels[0], style: o.style });
    },

    signal: (c: Cursor) => this.signal(c),
    section: (c: Cursor) => {
      const p = this.panel('timing');
      if (c.cur.kind !== 'str') c.fail('section needs a name in double quotes');
      p.lanes.push({ type: 'section', name: this.text(c), segs: [], breaks: [], style: {} });
    },
    gap: () => { this.panel('timing').lanes.push({ type: 'gap', name: '', segs: [], breaks: [], style: {} }); },
    edge: (c: Cursor) => {
      const p = this.panel('timing');
      const a = this.timeRef(c, p, true), op = c.cur.text;
      if (!['->', '~>', '<->', '<~>'].includes(op)) c.fail(`Expected an arrow, found ${describe(c.cur)}`, 'use ->, ~>, <-> or <~>');
      c.next();
      const b = this.timeRef(c, p, true), o = this.opts(c);
      p.edges.push({ a: a as Required<TimeRef>, b: b as Required<TimeRef>, curved: op.includes('~'), both: op.startsWith('<'), label: o.labels[0], style: o.style });
    },
  };

  // ---- shared pieces ----
  private pair(c: Cursor, what: string): [number, number] {
    const a = c.cur, b = c.peek();
    const m = /^x(\d+)$/.exec(b.text);
    if (a.kind !== 'num' || !m) c.fail(`Expected ${what}, found ${describe(a)}`);
    c.next(); c.next();
    return [a.num, Number(m[1])];
  }
  private height(o: Opts): number | undefined {
    const h = o.kv.get('height') as number | undefined;
    if (h !== undefined && (h < 60 || h > 4000)) throw new StatementError('height must be between 60 and 4000');
    return h;
  }
  private positive(o: Opts, key: string, fallback: number): number {
    const v = (o.kv.get(key) as number | undefined) ?? fallback;
    if (!(v > 0)) throw new StatementError(`${key} must be greater than 0`);
    return v;
  }
  /** Gives a data series the next palette slot, unless it has its own color. */
  private series(s: Style): Style {
    const p = this.fig.panels.at(-1);
    if (s.color || !p || p.kind === 'timing') return s;
    return { ...s, slot: p.items.filter((i) => i.style.slot !== undefined).length };
  }

  private atAxis(c: Cursor): boolean {
    const t = c.cur, n = c.peek();
    return t.kind === 'id' && !['nogrid', 'equal'].includes(t.text) && (n.text === ',' || n.kind === 'str' || n.kind === 'eof' || n.text === 'log' || (n.text === '=' && t.text !== 'height'));
  }
  private axisSpec(c: Cursor): AxisSpec {
    const a: AxisSpec = { name: c.ident('an axis name') };
    if (c.accept('=') && !c.accept('auto')) {
      const lo = this.num(c); c.expect('..', 'between the two ends of the range'); const hi = this.num(c);
      if (lo === hi) c.fail('The two ends of a range must differ');
      a.range = [lo, hi];
    }
    for (;;) {
      if (c.cur.kind === 'str') { if (a.label !== undefined) c.fail('This axis already has a label'); a.label = this.text(c); }
      else if (c.accept('step')) {
        c.accept('=');
        a.step = this.num(c);
        if (a.step <= 0) c.fail('step must be greater than 0');
        if (a.range && Math.abs(a.range[1] - a.range[0]) / a.step > 200) c.fail('This step gives more than 200 ticks');
      } else if (c.accept('ticks')) {
        c.accept('=');
        const v = this.value(c);
        if (!Array.isArray(v) || v.length > 200) c.fail('ticks needs a list such as [0, 1, 5]');
        a.ticks = v.map((n) => asNum(n));
      } else if (c.accept('log')) a.log = true;
      else break;
    }
    if (a.log && a.range && Math.min(...a.range) <= 0) c.fail('A log axis needs a range above 0');
    return a;
  }

  /** Reads "for a..b" or "for t = a..b"; falls back to the x axis range. */
  private domain(c: Cursor, p: AxesPanel): { v: string; range: [number, number]; explicit: boolean } {
    let v = p.x.name, range = p.x.range;
    const explicit = c.accept('for');
    if (explicit) {
      if (c.cur.kind === 'id' && c.peek().text === '=') { v = c.next().text; c.next(); }
      const a = this.num(c); c.expect('..', 'in "for a..b"'); range = [a, this.num(c)];
    }
    if (!range) c.fail('The x axis has no range, so a formula cannot be drawn', `write for example: axes ${v} = 0..10`);
    return { v, range, explicit };
  }
  private grid([a, b]: [number, number], log: boolean | undefined, o: Opts): number[] {
    const n = (o.kv.get('samples') as number | undefined) ?? 800;
    if (!Number.isInteger(n) || n < 2 || n > 20_000) throw new StatementError('samples must be a whole number from 2 to 20000');
    this.points += n;
    if (log && a > 0 && b > 0) return Array.from({ length: n + 1 }, (_, i) => (i === n ? b : a * (b / a) ** (i / n)));
    return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
  }

  /** True when the formula changes along the axis variable. */
  private depends(e: Expr, v: string): boolean {
    switch (e.t) {
      case 'num': case 'str': return false;
      case 'name': { const f = this.env.get(e.v); return e.v === v || (isFunc(f) && f.params.length === 1 && f.params[0] === v); }
      case 'un': return this.depends(e.a, v);
      case 'bin': return this.depends(e.a, v) || this.depends(e.b, v);
      case 'cond': return this.depends(e.c, v) || this.depends(e.a, v) || this.depends(e.b, v);
      case 'call': return !/^[xy](min|max)$/.test(e.f) && e.args.some((a) => this.depends(a, v));
      case 'list': return e.items.some((a) => this.depends(a, v));
      case 'range': return this.depends(e.a, v) || this.depends(e.b, v);
    }
  }

  private curve(c: Cursor, step: boolean): void {
    const p = this.panel('axes');
    const name = c.cur.kind === 'id' && c.peek().text === '=' ? c.next().text : undefined;
    if (name) c.next();
    const col = c.cur.col, save = c.pos, e = parseExpr(c);
    const isFormula = !c.is(',') && (c.is('for') || this.depends(e, p.x.name) || typeof this.ev.eval(e, this.env) === 'number');
    if (!isFormula) {
      if (name) c.fail('Only a formula can be named', 'use "let" for lists');
      c.pos = save;
      const pts = this.data(c, p), o = this.opts(c, [], ['dots']);
      this.points += pts.length;
      this.add({ type: 'curve', runs: splitRuns(pts), step, dots: o.flags.has('dots'), label: o.labels[0], style: this.series(o.style) });
      return;
    }
    const { v, range, explicit } = this.domain(c, p);
    const env = new Map(this.env);
    // Known before its own label is read, so the label can say {ymax(name)}.
    if (name) this.env.set(name, { kind: 'func', name, params: [v], body: e, env: new Map(this.env), range });
    const o = this.opts(c, ['samples']);
    const pts = this.grid(range, p.x.log, o).map((x): Pt => {
      env.set(v, x);
      const y = this.ev.eval(e, env);
      if (typeof y === 'number') return [x, y];
      if (explicit) return asPoint(y, col);
      throw new StatementError(`Expected a number, got ${typeName(y)}`, col, 'for a parametric curve add a range: for t = 0..1');
    });
    if (!pts.some(ok)) throw new StatementError('This curve has no finite values in the range', col);
    this.add({ type: 'curve', runs: splitRuns(pts), step, smooth: true, label: o.labels[0] ?? name, style: this.series(o.style) });
  }

  /** Reads "ys", "xs, ys", "names, ys" or a list of points. */
  private data(c: Cursor, p: AxesPanel): Pt[] {
    const col = c.cur.col, a = this.value(c);
    if (!Array.isArray(a)) c.fail(`Expected a list of values, got ${typeName(a)}`, 'for example: [1, 4, 9]');
    if (c.accept(',')) {
      const b = this.value(c);
      if (!Array.isArray(b)) throw new StatementError(`Expected a list of y values, got ${typeName(b)}`, col);
      if (a.length !== b.length) throw new StatementError(`The lists have different lengths (${a.length} and ${b.length})`, col);
      if (a.length && a.every((v) => typeof v === 'string')) {
        const cats = (p.x.categories ??= []);
        return a.map((n, i) => { let k = cats.indexOf(n as string); if (k < 0) k = cats.push(n as string) - 1; return [k, asNum(b[i]!, col)]; });
      }
      return a.map((x, i) => [asNum(x, col), asNum(b[i]!, col)]);
    }
    if (a.length === 2 && a.every((v) => typeof v === 'number') && this.lines[this.lineNo - 1]!.slice(col - 1).startsWith('(')) return [asPoint(a, col)];
    return a.every((v) => typeof v === 'number') ? a.map((y, i) => [i, y as number]) : a.map((v) => asPoint(v, col));
  }

  private rules(c: Cursor, axis: 'x' | 'y'): void {
    this.panel('axes');
    const both = c.accept('±'), at = this.num(c), o = this.opts(c);
    const style: Style = { ...o.style, dash: o.style.dash ?? 'dashed' };
    this.add({ type: 'rule', axis, at, label: o.labels[0], style });
    if (both) this.add({ type: 'rule', axis, at: -at, style });
  }

  private segment(c: Cursor, arrow: boolean): void {
    this.drawable();
    const pts = [this.point(c)];
    let both = false;
    while (['->', '<->'].includes(c.cur.text)) { if (c.next().text === '<->') both = true; pts.push(this.point(c)); }
    if (pts.length < 2) c.fail('This needs at least two points', `for example: ${arrow ? 'arrow' : 'line'} (0, 0) -> (1, 1)`);
    const o = this.opts(c);
    this.add({ type: 'line', pts, startArrow: both, endArrow: arrow || both, labelAt: 'mid', label: o.labels[0], style: o.style });
  }
  private poly(c: Cursor, closed: boolean): void {
    this.drawable();
    const v = this.value(c);
    if (!Array.isArray(v)) c.fail('This needs a list of points', 'for example: [(0, 0), (1, 2), (2, 0)]');
    const pts = v.map((q) => asPoint(q)).filter(ok);
    if (pts.length < 2) c.fail('This needs at least two points');
    const o = this.opts(c);
    this.points += pts.length;
    this.add({ type: 'line', pts, closed, labelAt: 'mid', label: o.labels[0], style: o.style });
  }

  // ---- timing ----
  private timeRef(c: Cursor, p: TimingPanel, needLane = false): TimeRef {
    const t = c.cur;
    if (t.kind === 'num' && !needLane) return { t: this.num(c) };
    if (t.kind !== 'id' && t.kind !== 'str') return c.fail(`Expected a node, found ${describe(t)}`, 'use a node letter, or signal@time');
    c.next();
    if (c.accept('@')) {
      const lane = p.lanes.findIndex((l) => l.type === 'signal' && l.name === t.text);
      if (lane < 0) throw new StatementError(`Unknown signal "${t.text}"`, t.col, this.near(t.text, p.lanes.filter((l) => l.type === 'signal').map((l) => l.name)));
      return { t: this.num(c), lane };
    }
    const n = this.nodes.get(t.text);
    if (!n) throw new StatementError(`Unknown node "${t.text}"`, t.col, this.near(t.text, this.nodes.keys()) ?? 'define it with nodes "..a.." on a signal, or use signal@time');
    return n;
  }
  private near(w: string, all: Iterable<string>): string | undefined {
    const s = suggest(w, all);
    return s && `did you mean "${s}"?`;
  }

  private signal(c: Cursor): void {
    const p = this.panel('timing');
    if (c.cur.kind !== 'id' && c.cur.kind !== 'str') c.fail(`Expected a signal name, found ${describe(c.cur)}`);
    const name = c.cur.kind === 'str' ? this.text(c) : c.next().text;
    const lane: Lane = { type: 'signal', name, segs: [], breaks: [], style: {} };
    let nodes = undefined as { text: string; col: number } | undefined, labels: string[] = [], end = 0;
    if (c.cur.kind === 'str') {
      const t = c.next();
      const read = () => {
        for (;;) {
          if (c.accept('nodes')) { c.accept('='); if (c.cur.kind !== 'str') c.fail('nodes needs a text such as ".a..b"'); nodes = { text: c.cur.text, col: c.cur.col }; c.next(); }
          else if (c.is('[') || c.is('data')) {
            c.accept('data'); c.accept('=');
            const v = this.value(c);
            if (!Array.isArray(v)) c.fail('data needs a list such as ["A", "B"]');
            labels = v.map((x) => (typeof x === 'string' ? x : String(asNum(x))));
          } else break;
        }
      };
      read();
      const o = this.opts(c, ['phase'], [], 0);
      lane.style = o.style;
      const phase = (o.kv.get('phase') as number | undefined) ?? 0;
      if (Math.abs(phase) > 10) c.fail('phase must be between -10 and 10');
      end = t.text.length;
      if (end > 2000) c.fail('A wave can have up to 2000 cycles');
      this.wave(lane, t.text, t.col, labels, phase);
    } else {
      // Events at any time: signal irq 0:0 1.3:1 3.7:0
      const ev: { t: number; v: string | number }[] = [];
      while (c.peek(0).kind === 'num') {
        const tk = c.next(), t = tk.num;
        c.expect(':', 'in "time:value"');
        const v = c.peek(0);
        if (ev.length && t <= ev.at(-1)!.t) throw new StatementError('Times must increase from left to right', tk.col);
        if (v.kind === 'str') ev.push({ t, v: `=${this.text(c)}` });
        else if (c.is('x') || c.is('z')) ev.push({ t, v: c.next().text });
        else if (v.kind === 'num' && (v.num === 0 || v.num === 1)) { c.next(); ev.push({ t, v: v.num as 0 | 1 }); }
        else c.fail(`Expected 0, 1, x, z or a text, found ${describe(v)}`);
        end = Math.max(end, Math.ceil(t + 1e-9));
      }
      if (!ev.length) c.fail(`Expected a wave, found ${describe(c.cur)}`, 'for example: signal clk "p...." or signal irq 0:0 1.5:1');
      lane.style = this.opts(c, [], [], 0).style;
      ev.forEach((e, i) => {
        const t1 = ev[i + 1]?.t ?? Infinity;
        if (e.v === 0 || e.v === 1) lane.segs.push({ t0: e.t, t1, kind: 'level', level: e.v });
        else if (e.v === 'x' || e.v === 'z') lane.segs.push({ t0: e.t, t1, kind: e.v });
        else lane.segs.push({ t0: e.t, t1, kind: 'bus', shade: 0, label: String(e.v).slice(1) });
      });
    }
    p.lanes.push(lane);
    p.end = Math.max(p.end, end);
    if (nodes) {
      const phase = lane.segs[0]?.t0 ?? 0;
      [...nodes.text].forEach((ch, i) => { if (ch !== '.' && ch !== ' ') this.nodes.set(ch, { t: i + phase, lane: p.lanes.length - 1 }); });
    }
  }

  /** WaveDrom-style wave text: p n P N 0 1 l h L H x z = 2..9 u d . | */
  private wave(lane: Lane, text: string, col: number, labels: string[], phase: number): void {
    let last = '', k = 0;
    const segs = lane.segs;
    const push = (s: Seg) => {
      const prev = segs.at(-1);
      if (prev && prev.kind === s.kind && s.kind !== 'bus' && prev.level === s.level && prev.weak === s.weak) prev.t1 = s.t1;
      else segs.push(s);
    };
    [...text].forEach((ch, i) => {
      const t0 = i + phase, t1 = t0 + 1;
      if (ch === '|') lane.breaks.push(t0 + 0.5);
      const cont = ch === '.' || ch === '|';
      if (cont && !last) throw new StatementError(`A wave cannot start with "${ch}"`, col + 1 + i);
      const s = cont ? last : ch;
      last = s;
      if ('pPnN'.includes(s)) {
        const first: 0 | 1 = s.toLowerCase() === 'p' ? 1 : 0;
        push({ t0, t1: t0 + 0.5, kind: 'level', level: first, arrow: s === 'P' || s === 'N' });
        push({ t0: t0 + 0.5, t1, kind: 'level', level: first ? 0 : 1 });
      } else if ('01lhLHud'.includes(s)) {
        push({ t0, t1, kind: 'level', level: '1hHu'.includes(s) ? 1 : 0, weak: 'ud'.includes(s), arrow: 'LH'.includes(s) && !cont });
      } else if (s === 'x' || s === 'z') push({ t0, t1, kind: s });
      else if (/[=2-9]/.test(s)) {
        if (cont) segs.at(-1)!.t1 = t1;
        else segs.push({ t0, t1, kind: 'bus', shade: s === '=' || s === '2' ? 0 : Number(s) - 2, label: labels[k++] });
      } else throw new StatementError(`Unknown wave character "${ch}"`, col + 1 + i, 'use p n 0 1 x z = 2-9 u d . |');
    });
    if (k < labels.length) throw new StatementError(`There are ${labels.length} data labels but only ${k} data blocks`, col);
  }
}

const ok = (p: Pt) => Number.isFinite(p[0]) && Number.isFinite(p[1]);
const scale = (p: Pt, k: number): Pt => [p[0] * k, p[1] * k];
const polar = (r: number, deg: number): Pt => [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)];
function finite(v: number, col: number): number {
  if (!Number.isFinite(v)) throw new StatementError(`This value is ${v}, not a finite number`, col);
  return v;
}
function splitRuns(pts: Pt[]): Pt[][] {
  const runs: Pt[][] = [];
  let run: Pt[] = [];
  for (const p of pts) {
    if (ok(p)) run.push(p);
    else if (run.length) { runs.push(run); run = []; }
  }
  if (run.length) runs.push(run);
  return runs;
}

export const COLOR_NAMES = new Set(('blue orange aqua teal yellow magenta pink green violet purple red gray grey ink black white none '
  + 'brown navy olive maroon lime cyan coral crimson gold indigo salmon skyblue slateblue steelblue tomato turquoise orchid khaki tan silver darkblue darkgreen darkred darkorange lightblue lightgreen lightgray lightgrey darkgray darkgrey').split(' '));
