import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { check, FigError, render, renderDetailed } from '../src/core/index.js';
import { type Env, Evaluator, parseExpr } from '../src/core/expr.js';
import { Cursor, tokenize } from '../src/core/lexer.js';
import { interpret } from '../src/core/interpret.js';
import { niceTicks, tickLabels } from '../src/core/scale.js';
import { parseMarkup, plain } from '../src/core/text.js';
import type { AxesPanel, DrawPanel, TimingPanel } from '../src/core/scene.js';
import { wellFormed } from './xml.js';

const ev = (s: string, vars: Record<string, number> = {}, degrees = false) => {
  const c = new Cursor(tokenize(s)), e = new Evaluator();
  e.degrees = degrees;
  const x = parseExpr(c);
  if (!c.done) c.fail('rest');
  return e.eval(x, new Map(Object.entries(vars)) as Env);
};
const axes = (s: string, i = 0) => interpret(s).panels[i] as AxesPanel;
const drawn = (s: string, i = 0) => interpret(s).panels[i] as DrawPanel;
const timing = (s: string) => interpret(s).panels[0] as TimingPanel;
const messages = (s: string) => check(s).map((i) => `${i.line}: ${i.message}${i.hint ? ` | ${i.hint}` : ''}`);
const close = (a: unknown, b: number[]) => { expect(a).toHaveLength(b.length); (a as number[]).forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 9)); };
const A = 'axes x = 0..10, y = 0..10\n', C = 'canvas x = 0..10, y = 0..10\n';

describe('expressions', () => {
  it.each([
    ['1 + 2*3', 7], ['(1 + 2)*3', 9], ['2^3^2', 512], ['-2^2', -4], ['2^-1', 0.5], ['-3*-2', 6], ['7 % 4', 3], ['10/4', 2.5], ['8/2/2', 2], ['5-2-1', 2],
    ['1e3', 1000], ['.5 + 1.', 1.5], ['1 < 2', 1], ['2 <= 1', 0], ['1 == 1 and 2 != 3', 1], ['0 or 0', 0], ['not 0', 1], ['!1', 0], ['1 && 0 || 1', 1],
    ['1 > 2 ? 10 : 20', 20], ['0 ? 1 : 0 ? 2 : 3', 3], ['+4', 4], ['5--2', 7], ['--3', 3],
  ])('%s = %d', (s, v) => expect(ev(s)).toBeCloseTo(v, 12));

  it.each([
    ['sqrt(16)', 4], ['exp(0)', 1], ['ln(e)', 1], ['log(e^3)', 3], ['log10(100)', 2], ['log2(8)', 3], ['abs(-3)', 3], ['sign(-2)', -1], ['floor(1.7)', 1], ['ceil(1.2)', 2],
    ['round(2.5)', 3], ['pow(2, 5)', 32], ['mod(-1, 4)', 3], ['hypot(3, 4)', 5], ['clamp(5, 0, 2)', 2], ['atan2(1, 1)', Math.PI / 4], ['sinh(0)', 0], ['cosh(0)', 1], ['tanh(0)', 0],
    ['square(0.2)', 1], ['square(0.7)', -1], ['square(0.7, 0.8)', 1], ['pulse(1.6)', 0], ['pulse(-0.9)', 1], ['triangle(0.25)', 1], ['triangle(0.75)', -1], ['triangle(0.5)', 0], ['sawtooth(0.5)', 0],
    ['heaviside(0)', 1], ['gauss(1, 1)', 1], ['gauss(0)', 1], ['min(3, 1, 2)', 1], ['max([3, 9], 4)', 9], ['sum([1..4])', 10], ['mean([1, 2, 6])', 3], ['len([5, 6])', 2], ['at([5, 6], 1)', 6],
    ['mag((3, 4))', 5], ['arg((0, 2))', 90], ['deg(pi)', 180], ['rad(180)', Math.PI], ['sin(pi/2)', 1], ['cos(pi)', -1], ['tan(0)', 0], ['asin(1)', Math.PI / 2], ['acos(1)', 0], ['atan(1)', Math.PI / 4],
  ])('%s', (s, v) => expect(ev(s)).toBeCloseTo(v, 9));

  it('switches to degrees', () => { expect(ev('sin(90)', {}, true)).toBeCloseTo(1); expect(ev('atan(1)', {}, true)).toBeCloseTo(45); });
  it('handles lists, ranges and points', () => {
    expect(ev('[1..4]')).toEqual([1, 2, 3, 4]);
    close(ev('[0..1 step 0.25]'), [0, 0.25, 0.5, 0.75, 1]);
    expect(ev('[3..1]')).toEqual([3, 2, 1]);
    expect(ev('[]')).toEqual([]);
    expect(ev('2*[1, 2] + [10, 20]')).toEqual([12, 24]);
    expect(ev('10 - [1, 2]')).toEqual([9, 8]);
    expect(ev('-(1, 2)')).toEqual([-1, -2]);
    close(ev('polar(2, 90)'), [0, 2]);
    close(ev('sqrt([4, 9])'), [2, 3]);
  });
  it('accepts names from any language', () => expect(ev('φ*ω_1', { φ: 3, ω_1: 2 })).toBe(6));
  it('reads "0..360" as a range, not as "0." and ".360"', () => expect(tokenize('0..360').map((t) => t.text)).toEqual(['0', '..', '360', '']));
  it.each([
    ['2x', /multiplication sign/], ['1 +', /end of the line/], ['(1', /to close the bracket/], ['[1, 2', /close the list/], ['foo', /Unknown name "foo"/], ['foo(1)', /Unknown function "foo"/], ['sin(1, 2)', /takes 1 value/],
    ['[1, 2] + [1]', /different lengths/], ['"a" + 1', /on text/], ['at([1], 5)', /outside the list/], ['1 ? 2', /Expected ":"/], ['()', /Empty/], ['[0..1 step 0]', /step other than 0/], ['[0..1e9]', /limit/], ['mag(3)', /point/],
  ])('rejects %s', (s, m) => expect(() => ev(s)).toThrow(m));
  it('stops very deep nesting', () => { expect(() => ev('('.repeat(500) + '1' + ')'.repeat(500))).toThrow(/nested/); expect(() => ev('-'.repeat(5000) + '1')).toThrow(/nested/); });
  it('does not expose JavaScript names', () => {
    for (const n of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'process', 'globalThis']) {
      expect(() => ev(n)).toThrow(/Unknown name/);
      expect(() => ev(`${n}(1)`)).toThrow(/Unknown function/);
    }
  });
});

describe('text', () => {
  const runs = (s: string) => parseMarkup(s).map((r) => (r.shift ? (r.shift < 0 ? '_' : '^') : '') + r.text);
  it('reads subscripts and superscripts', () => {
    expect(runs('x_d = 1')).toEqual(['x', '_d', ' = 1']);
    expect(runs('V_{in max}')).toEqual(['V', '_in max']);
    expect(runs('t_ack')).toEqual(['t', '_ack']);
    expect(runs('x^2 + 10^-3')).toEqual(['x', '^2', ' + 10', '^-3']);
    expect(runs('φ_{12}^{2}')).toEqual(['φ', '_12', '^2']);
  });
  it('leaves ordinary names alone', () => { expect(runs('motor_speed_rpm')).toEqual(['motor_speed_rpm']); expect(runs('a ^ b _ c')).toEqual(['a ^ b _ c']); });
  it('supports escapes', () => { expect(runs('x\\_d')).toEqual(['x_d']); expect(plain('a_{1}\nb')).toBe('a1 b'); });
  it('inserts values', () => {
    const t = (s: string) => (drawn(`let k = 3, r = 2/3\n${C}text (1, 1) "${s}"`).items[0]!).label;
    expect(t('k={k}')).toBe('k=3');
    expect(t('{r:.2} {r}')).toBe('0.67 0.666667');
    expect(t('x_{{k}}')).toBe('x_{3}');
    expect(t('\\{k\\}')).toBe('{k}');
    expect(t('a\\nb')).toBe('a\nb');
  });
});

describe('ticks', () => {
  it('chooses round steps', () => { close(niceTicks(0, 1, 5), [0, 0.2, 0.4, 0.6, 0.8, 1]); close(niceTicks(-1, 1, 4), [-1, -0.5, 0, 0.5, 1]); expect(niceTicks(0, 360, 6, 60)).toHaveLength(7); });
  it('uses equal decimals and a real minus sign', () => { expect(tickLabels([-0.5, 0, 0.5])).toEqual(['−0.5', '0.0', '0.5']); expect(tickLabels([0, 60])).toEqual(['0', '60']); });
  it('writes very large and small values with exponents', () => { expect(tickLabels([0, 2e6, 4e6])[1]).toBe('2×10^{6}'); expect(tickLabels([0, 2e-6])[1]).toBe('2×10^{−6}'); });
  it('handles decades', () => expect(tickLabels([1, 1e6], true)).toEqual(['10^{0}', '10^{6}']));
});

describe('figure, layout, loops', () => {
  it('reads size, theme and layout', () => {
    const f = interpret(`figure "T" size=640x480 theme=dark\nlayout 1x2\n${A}${A}`);
    expect(f).toMatchObject({ title: 'T', width: 640, height: 480, theme: 'dark', layout: [1, 2] });
  });
  it('uses the exact size given', () => expect(renderDetailed(`figure size=640x480\n${A}plot x`)).toMatchObject({ width: 640, height: 480 }));
  it('fits any number of panels', () => { for (const l of ['1x3', '3x1', '2x2']) expect(wellFormed(render(`layout ${l}\n${(A + 'plot x\n').repeat(3)}`))).toBe(true); });
  it('runs nested loops, steps and lists', () => {
    expect(drawn(`${C}for i = 0..2\nfor j in [1, 5]\nmarker (i, j)\nend\nend`).items).toHaveLength(6);
    expect(drawn(`${C}for i = 0..8 step 4\nmarker (i, i)\nend`).items).toHaveLength(3);
    expect(drawn(`${C}for i = 3..1\nmarker (i, i) "{i}"\nend`).items.map((i) => i.label)).toEqual(['3', '2', '1']);
  });
  it('lets a loop change outer values and restores the loop name', () => {
    expect(drawn(`${C}let s = 0, k = 7\nfor k = 1..4\nlet s = s + k\nend\ntext (1,1) "{s} {k}"`).items[0]!.label).toBe('10 7');
  });
  it('defines functions with several parameters', () => expect(drawn(`${C}let g(a, b) = a*10 + b\ntext (1,1) "{g(2, 3)}"`).items[0]!.label).toBe('23'));
  it('keeps the values a function was defined with', () => expect(drawn(`${C}let a = 1\nlet g(x) = a*x\nlet a = 5\ntext (1,1) "{g(2)}"`).items[0]!.label).toBe('2'));
  it('allows recursion that ends', () => expect(drawn(`${C}let fac(n) = n <= 1 ? 1 : n*fac(n-1)\ntext (1,1) "{fac(5)}"`).items[0]!.label).toBe('120'));
  it('ignores comments, blank lines, Windows line ends and a byte order mark', () => expect(check(`\uFEFF# hi\r\n\r\n${A}plot x // note\r\nplot x color=#ff0000 # red\r\n`)).toEqual([]));
  it('gives the same picture for the same text', () => { const s = `${A}scatter [rand(), rand()]`; expect(render(s)).toBe(render(s)); });
});

describe('axes', () => {
  const curve = (s: string, i = 0) => { const c = axes(s).items[i]!; if (c.type !== 'curve') throw new Error(c.type); return c; };
  it('samples formulas over the axis range', () => {
    const p = curve('axes t = 0..4\nplot t^2 "sq" samples=4').runs[0]!;
    expect(p).toEqual([[0, 0], [1, 1], [2, 4], [3, 9], [4, 16]]);
  });
  it('limits a formula with "for"', () => { const p = curve(`${A}plot x for 2..3`).runs[0]!; expect([p[0]![0], p.at(-1)![0]]).toEqual([2, 3]); });
  it('draws constants, parametric curves and data', () => {
    expect(new Set(curve(`${A}plot 5`).runs[0]!.map((p) => p[1]))).toEqual(new Set([5]));
    close(curve(`${A}plot (cos(t), sin(t)) for t = 0..pi samples=2`).runs[0]![1], [0, 1]);
    expect(curve('axes x, y\nplot [1, 2], [3, 4]').runs[0]).toEqual([[1, 3], [2, 4]]);
    expect(curve('axes x, y\nplot [3, 4, 5]').runs[0]).toEqual([[0, 3], [1, 4], [2, 5]]);
    expect(curve('axes x, y\nplot [(0, 1), (2, 3)] dots')).toMatchObject({ dots: true, runs: [[[0, 1], [2, 3]]] });
  });
  it('splits curves where values are not finite', () => expect(curve('axes x = -1..1\nplot 1/x samples=10').runs).toHaveLength(2));
  it('reuses named curves', () => {
    const s = 'angles deg\naxes p = 0..360\nplot a = sin(p)\nplot b = 2*a + 1\nmarker (xmax(b), ymax(b)) "{a(90)} {xmin(a)} {ymin(b)}"';
    const m = axes(s).items[2]!;
    expect(m.type === 'marker' && m.at[0]).toBeCloseTo(90, 4);
    expect(m.type === 'marker' && m.at[1]).toBeCloseTo(3, 8);
    expect(m.label).toBe('1 270 -1');
  });
  it('gives series their own colors in order', () => expect(axes(`${A}plot x\nplot 1 color=red\nplot 2`).items.map((i) => [i.style.slot, i.style.color])).toEqual([[0, undefined], [undefined, 'red'], [1, undefined]]));
  it('cuts filled areas by the condition', () => {
    const a = axes('angles deg\naxes x = 0..720\nfill sin(x), 0.5 where sin(x) > 0.5').items[0]!;
    expect(a.type === 'area' && a.runs.length).toBe(2);
    if (a.type === 'area') for (const r of a.runs.flat()) expect(r.hi).toBeGreaterThan(r.lo);
  });
  it('groups bars and shares categories', () => {
    const p = axes('axes x, y\nbar ["A", "B"], [1, 2]\nbar ["B", "C"], [3, 4]');
    expect(p.x.categories).toEqual(['A', 'B', 'C']);
    expect(p.items.map((i) => i.type === 'bars' && i.pts)).toEqual([[[0, 1], [1, 2]], [[1, 3], [2, 4]]]);
  });
  it('mirrors "±"', () => expect(axes(`${A}hline ±2`).items.map((i) => i.type === 'rule' && i.at)).toEqual([2, -2]));
  it('reads all axis options', () => {
    expect(axes('axes "T" f = 1..1000 "Hz" log, g = -3..3 step 1 "dB" equal nogrid height=200')).toMatchObject({
      title: 'T', x: { name: 'f', range: [1, 1000], log: true, label: 'Hz' }, y: { name: 'g', step: 1, label: 'dB' }, equal: true, grid: false, height: 200,
    });
  });
  it('fits automatic ranges around the data', () => {
    const h = renderDetailed('axes x, y\nscatter [2, 8], [-5, 40]').hover[0]!;
    expect(h.x).toMatchObject({ lo: 2, hi: 8 });
    expect(h.y.lo).toBeLessThan(-5); expect(h.y.hi).toBeGreaterThan(40);
    expect(renderDetailed('axes x, y\nbar [3, 5]').hover[0]!.y.lo).toBe(0);
  });
  it('supports reversed ranges, single values and empty panels', () => { for (const s of ['axes x = 10..0\nplot x', 'axes x, y\nscatter [(3, 3)]', 'axes x = 0..1', 'axes', 'axes x, y\nbar [-2, 3]', 'axes x, y\nplot [5, 5, 5]']) expect(render(s)).not.toMatch(/NaN|Infinity/); });
  it.each(['none', 'top', 'top left', 'top-right', 'bottom-left', 'bottom-right'])('legend %s', (w) => { const s = render(`${A}plot x "LL"\nlegend ${w}`); expect(s.includes('>LL<')).toBe(w !== 'none'); });
  it('draws every command', () => {
    const s = render(`${A}plot x "p"\nstep [1,2,3] "s"\nscatter [1,2] "c"\nbar [1,2] "b"\nfill x "f"\nhline 1 "h"\nvline 2 "v"\nband x = 1..2 "bx"\nband y = 3..4 "by"\nspan 1 -> 4 at 5 "sp"\nspan (1,1) -> (1,5) "sv"\nline (0,0) -> (1,1) "l"\narrow (0,0) <-> (3,1) "ar"\npath [(0,0),(1,2),(2,1)] "pa"\npolygon [(5,5),(6,7),(7,5)] fill=green "po"\ncircle (5,5) r=1 "ci"\narc (5,5) r=2 from=10 to=80 arrow "ac"\nrect (7,7) w=1 h=2 "re"\ntext (8,2) "te" boxed\nmarker (9,9) "ma"\nnote "no"`);
    for (const l of ['p', 's', 'c', 'b', 'f', 'h', 'v', 'bx', 'by', 'sp', 'sv', 'l', 'ar', 'pa', 'po', 'ci', 'ac', 're', 'te', 'ma', 'no']) expect(s, l).toContain(`>${l}<`);
    expect(wellFormed(s)).toBe(true);
  });
});

describe('phasor', () => {
  const tip = (s: string) => { const l = drawn(s).items.filter((i) => i.type === 'line').at(-1)!; return l.type === 'line' ? l.pts.at(-1)! : []; };
  it('computes frame vectors, polar vectors and sums', () => {
    close(tip('phasor\nframe d, q at 90\nvector x = (0.5, 0.25) in d, q'), [-0.25, 0.5]);
    close(tip('phasor\nvector x = 2 at 60'), [1, Math.sqrt(3)]);
    close(tip('phasor\nvector a = 1 at 0\nvector b = 1 at 90\nvector c = a + b'), [1, 1]);
    close(tip('phasor\nvector a = 1 at 0\nvector b = 1 at 90 from a'), [1, 1]);
  });
  it('projects at a right angle', () => {
    const m = drawn('phasor\naxis a at 30\nvector x = (0.2, 0.9)\nproject x onto a "p"').items.at(-1)!;
    const u = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)];
    if (m.type !== 'marker') throw new Error();
    expect((0.2 - m.at[0]) * u[0]! + (0.9 - m.at[1]) * u[1]!).toBeCloseTo(0, 12);
  });
  it('matches the dq values of the three-phase formula', () => {
    // x_1 = x_d cos φ - x_q sin φ is the projection on axis 1.
    const m = drawn('phasor zero=up\naxis a at 0\nframe d, q at 40\nvector x = (0.8, 0.4) in d, q\nproject x onto a').items.at(-1)!;
    const p = (40 * Math.PI) / 180;
    expect(m.type === 'marker' && m.at[0]).toBeCloseTo(0.8 * Math.cos(p) - 0.4 * Math.sin(p), 12);
  });
  it('adds component lines', () => expect(drawn('phasor\nvector x = (1, 1) components').items.filter((i) => i.type === 'line')).toHaveLength(3));
  it('accepts vectors as angle ends', () => { const a = drawn('phasor\nvector u = 1 at 20\nvector v = 1 at 80\nangle u -> v').items.at(-1)!; expect(a.type === 'arc' && [Math.round(a.a), Math.round(a.b)]).toEqual([20, 80]); });
  it('turns the picture with zero=up', () => {
    const head = (z: string) => /<path d="M([\d.]+) ([\d.]+)L/.exec(render(`phasor zero=${z} nocircle\naxis a at 0`))!.slice(1).map(Number);
    const [rx, ry] = head('right') as [number, number], [ux, uy] = head('up') as [number, number];
    expect(rx).toBeGreaterThan(ux); expect(uy).toBeLessThan(ry);
  });
});

describe('timing', () => {
  it('reads waves', () => {
    const s = timing('timing\nsignal a "01.0"\nsignal c "p."\nsignal d "x=.z" ["A"]').lanes.map((l) => l.segs);
    expect(s[0]!.map((g) => [g.t0, g.t1, g.level])).toEqual([[0, 1, 0], [1, 3, 1], [3, 4, 0]]);
    expect(s[1]!.map((g) => [g.t0, g.t1, g.level])).toEqual([[0, 0.5, 1], [0.5, 1, 0], [1, 1.5, 1], [1.5, 2, 0]]);
    expect(s[2]!.map((g) => [g.kind, g.t0, g.t1, g.label])).toEqual([['x', 0, 1, undefined], ['bus', 1, 3, 'A'], ['z', 3, 4, undefined]]);
  });
  it('starts a new data block for each "="', () => expect(timing('timing\nsignal d "==34"').lanes[0]!.segs).toHaveLength(4));
  it('reads events at any time', () => {
    const p = timing('timing\nsignal i 0:0 1.3:1 3.7:"D" 4.5:z');
    expect(p.lanes[0]!.segs.map((g) => [g.t0, g.kind])).toEqual([[0, 'level'], [1.3, 'level'], [3.7, 'bus'], [4.5, 'z']]);
    expect(p.end).toBe(5);
  });
  it('resolves nodes, signal times and phase', () => {
    const p = timing('timing\nsignal a "01.0" nodes ".a.b" phase=0.25\nsignal i 0:0 2.6:1\nedge a <~> i@2.6 "e"\nspan b -> 5 "s"');
    expect(p.edges[0]).toMatchObject({ a: { t: 1.25, lane: 0 }, b: { t: 2.6, lane: 1 }, curved: true, both: true });
    expect(p.spans[0]).toMatchObject({ a: { t: 3.25 }, b: { t: 5 } });
  });
  it('draws every wave character, sections, gaps and all arrows', () => {
    const s = render('timing "T" period=2.5 unit=us\nsection "Sec"\nsignal a "pPnN01lhLHudxz=23456789.|" nodes "a.........b"\ngap\nsignal "long name" "0" color=red\nsignal b "0.1" nodes "..c"\nedge a -> c "e1"\nedge a ~> c "e2"\nedge a <-> c "e3"\nedge c <~> a "e4"\nspan a -> b "s1"\nspan 1 -> 1.1 "narrow"\nspan 3 -> 2 "back"');
    for (const l of ['Sec', 'e1', 'e2', 'e3', 'e4', 's1', 'narrow', 'back', '0.0 us']) expect(s).toContain(`>${l}<`);
    expect(wellFormed(s)).toBe(true);
    expect(s).not.toMatch(/NaN|undefined/);
  });
  it('copes with one cycle and with 2000 cycles', () => { for (const n of [1, 2000]) expect(render(`timing ticks\nsignal c "p${'.'.repeat(n - 1)}"`)).not.toContain('NaN'); });
});

describe('mistakes', () => {
  it.each([
    ['', '1: There is nothing to draw'], ['plot x', 'No panel is open yet'], ['plto x', 'did you mean "plot"'], [`${A}plot sin(x`, '2: Expected ")"'], [`${A}plot x colour=red`, 'did you mean "color"'], [`${A}plot x color=bleu`, 'did you mean "blue"'],
    [`${A}plot x "a" "b"`, 'Only 1 label'], [`${A}plot x color`, 'needs a value'], ['axes x\nplot sin(x)', 'no range'], [`${A}signal a "01"`, 'does not work in a "axes" panel'], ['timing\nplot x', 'it belongs in: axes'], [`${A}end`, 'without a matching "for"'],
    [`${A}for i = 1..3\nplot i`, 'no matching "end"'], [`${A}text (1,1)`, 'something to show'], [`${A}plot "x`, 'no closing quote'], [`${A}plot 'x'`, 'double quotes'], ['axes x = 5..5', 'must differ'], ['axes x = 0..10 log', 'above 0'], ['axes x = 0..1000 step 1', 'more than 200 ticks'],
    ['timing\nsignal a ".1"', 'cannot start with'], ['timing\nsignal a "01q"', 'Unknown wave character "q"'], ['timing\nsignal a "0="  ["A", "B"]', '2 data labels but only 1'], ['timing\nsignal a "01"\nedge a -> b', 'Unknown node "a"'], ['timing\nsignal i 0:0 2:1 1:0', 'must increase'],
    ['timing\nsignal req "01"\nedge rq@1 -> req@0', 'did you mean "req"'], ['x = 5', 'let x = ...'], [`${A}let g = 2*x`, 'let g(x) = ...'], [`${A}bar ["A"], [1, 2]`, 'different lengths'], [`${A}marker (1, 1/0)`, 'not a finite number'], [`${A}circle (1,1) r=0`, 'greater than 0'], [`${A}plot x width=99`, 'between 0 and 50'],
    ['figure size=5x5', 'between 200x100'], [`${A}figure "late"`, 'before the first panel'], [`${A}plot sqrt(-1-x)`, 'no finite values'], [`${A}marker (ymax(q), 1)`, 'needs a curve drawn earlier'], [`${A}line (0,0)`, 'at least two points'], ['canvas x = 0..1\n', 'between the two ranges'], ['phasor\nvector x = 1', 'and an angle'],
    [`${A}text (1,1) "{1 +}"`, 'In {1 +}'], [`${A}text (1,1) "{a"`, 'Missing "}"'], [`${A}plot x pos=up`, 'Unknown pos'], [`${A}band z = 1..2`, 'not an axis'], [`${A}plot a b`, 'Unknown name "a"'], ['layout 2', 'rows and columns'], ['angles turns', 'use deg or rad'],
  ])('%j', (s, m) => expect(messages(s).join('\n')).toContain(m));

  it('reports all lines at once, in order, with columns', () => {
    const i = check(`${A}plto x\nplot sin(x)\nplot foo\nhline`);
    expect(i.map((x) => x.line)).toEqual([2, 4, 5].map((n) => n === 2 ? 2 : n));
    expect(i[1]!.column).toBe(6);
  });
  it('does not repeat a mistake that follows from an earlier one', () => {
    expect(check(`${A}let g = 1 +\nplot g*x\nplot g`)).toHaveLength(1);
    expect(check('phasor\nframe d q at 1\nvector x = d + q')).toHaveLength(1);
    expect(check(`${A}for i = 1..100\nplot foo\nend`)).toHaveLength(1);
  });
  it('throws a FigError with a readable message', () => { try { render('nope'); expect.unreachable(); } catch (e) { expect(e).toBeInstanceOf(FigError); expect((e as Error).message).toMatch(/^Line 1:1: Unknown command/); } });
});

describe('safety', () => {
  it('escapes everything taken from the text', () => {
    const bad = '<script>alert(1)</script><img src=x onerror=1>&\\"\'';
    const s = render(`figure "${bad}"\naxes "${bad}" x = 0..1 "${bad}", y "${bad}"\nplot x "${bad}"\ntext (0,0) "${bad}"\nnote "${bad}"\ntiming "${bad}"\nsection "${bad}"\nsignal "${bad}" "=" ["${bad}"]`);
    expect(s).not.toMatch(/<(script|img)/);
    expect(wellFormed(s)).toBe(true);
  });
  it('accepts only plain colors', () => {
    expect(check(`${A}plot x color="red;x:url(http://a)"`)).not.toEqual([]);
    expect(render(`${A}plot x`, { background: '"><script>' })).not.toContain('<script');
    expect(render(`${A}plot x`, { id: '"><script>' })).not.toContain('<script');
  });
  it('removes characters that XML forbids', () => expect(wellFormed(render(`${A}text (1,1) "a\u0000\u0008b"`))).toBe(true));
  it.each([
    ['recursion', `${A}let f(x) = f(x)\nplot f(x)`],
    ['exponential calls', `${A}let f0(x) = x\n${Array.from({ length: 60 }, (_, i) => `let f${i + 1}(x) = f${i}(x) + f${i}(x)`).join('\n')}\nplot f60(x)`],
    ['huge loops', `${A}for i = 1..20000\nfor j = 1..20000\nlet a = i\nend\nend`],
    ['empty nested loops', `${A}for i = 1..20000\nfor j = 1..20000\nend\nend`],
    ['big lists', `${A}let l = [1..20000]\nfor i = 1..19000\nlet l = l + 1\nend`],
    ['many samples', `${A}for i = 1..5000\nplot x samples=20000\nend`],
    ['long text', `${A}${'#'.repeat(200_001)}`],
  ])('stops %s quickly', (_, s) => { const t = Date.now(); expect(check(s)).not.toEqual([]); expect(Date.now() - t).toBeLessThan(6000); });
  it('never writes invalid numbers', () => { for (const e of ['exp(x*100)', 'tan(x)', '1/x', 'x^400', '1e308*x*10', 'ln(x)', '-1e300']) expect(render(`axes x = 0..10\nplot ${e}`), e).not.toMatch(/NaN|Infinity|e\+/); });
  it('survives random edits of real figures', () => {
    const files = readdirSync('examples').map((f) => readFileSync(`examples/${f}`, 'utf8'));
    let seed = 7;
    const r = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    for (let i = 0; i < 1500; i++) {
      let s = files[r(files.length)]!;
      for (let k = 0; k <= r(4); k++) { const a = r(s.length), del = r(6); s = s.slice(0, a) + ['', '"', '(', ')', '..', ',', '-', '{', '=', '\n', '9', 'x', '->', '#'][r(14)] + s.slice(a + del); }
      try { const out = render(s); expect(out).not.toMatch(/NaN|undefined|Infinity/); expect(wellFormed(out)).toBe(true); } catch (e) { if (!(e instanceof FigError)) throw new Error(`${e}\n---\n${s}`); }
    }
  }, 60_000);
});

describe('output', () => {
  it('has a title for screen readers and a scalable size', () => { const s = render(`figure "Phase x_d"\n${A}plot x`); expect(s).toContain('role="img" aria-label="Phase xd"'); expect(s).toContain('viewBox="0 0 800 '); });
  it('uses the theme and background', () => {
    expect(render(A, { theme: 'dark' })).toContain('fill="#191919"');
    expect(render(`figure theme=light\n${A}`, { theme: 'dark' })).toContain('fill="#ffffff"');
    expect(render(A, { background: 'transparent' })).not.toMatch(/<rect width="800"/);
    expect(render(A, { background: '#123456' })).toContain('fill="#123456"');
  });
  it('uses different ids for different figures', () => { const id = (s: string) => /id="(\w+)-c/.exec(render(s))![1]; expect(id(`${A}plot x`)).not.toBe(id(`${A}plot 2*x`)); });
  it('keeps automatic labels apart', () => {
    const s = render(`${A}${[1, 2, 3, 4, 5].map((k) => `marker (5, ${5 + k * 0.1}) "label number ${k}"`).join('\n')}`);
    const at = [...s.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*>label number/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
    expect(at).toHaveLength(5);
    at.forEach((a, i) => at.slice(i + 1).forEach((b) => expect(Math.abs(a[0] - b[0]) > 80 || Math.abs(a[1] - b[1]) > 12).toBe(true)));
  });
});

describe('documentation and examples', () => {
  const guide = readFileSync('docs/syntax.md', 'utf8'), readme = readFileSync('README.md', 'utf8');
  const blocks = [guide, readme].flatMap((t) => [...t.matchAll(/```figscript\r?\n([\s\S]*?)```/g)].map((m) => m[1]!));
  it('has examples to check', () => expect(blocks.length).toBeGreaterThan(5));
  it.each(blocks)('documentation block %#', (b) => expect(check(b)).toEqual([]));
  it.each(readdirSync('examples'))('example %s', (f) => { const s = readFileSync(`examples/${f}`, 'utf8'); expect(check(s)).toEqual([]); for (const theme of ['light', 'dark'] as const) expect(wellFormed(render(s, { theme }))).toBe(true); });
  it('the description given to Copilot is correct', () => {
    // Every paragraph that starts a panel must be drawable as written.
    const lines = readFileSync('src/app/quick.md', 'utf8').split('\n'), cmd = /^(figure|angles|let|axes|plot|hline|marker|span|fill|timing|signal|edge|phasor|axis|frame|vector|project|angle|canvas|rect|arrow|circle|for|end|\s)/;
    const figs: string[] = []; let cur: string[] = [];
    for (const l of [...lines, 'X']) { if (l && cmd.test(l)) cur.push(l); else if (cur.length) { figs.push(cur.join('\n')); cur = []; } }
    expect(figs.length).toBe(5);
    for (const f of figs) expect(check(f.startsWith('for') ? `axes x = 0..6\n${f}` : f)).toEqual([]);
  });
  it('the guide names every command', () => {
    const all = /(?<=private readonly commands[\s\S]*)^ {4}(\w+): \(/gm;
    const names = [...readFileSync('src/core/interpret.ts', 'utf8').matchAll(all)].map((m) => m[1]!);
    expect(names.length).toBeGreaterThan(30);
    for (const n of names) expect(guide, n).toMatch(new RegExp(`\\b${n}\\b`));
  });
});
