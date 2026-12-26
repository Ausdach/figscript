import { Placer } from './place.js';
import { type Label, placeLabels, titleHeight, type View } from './render.js';
import type { Lane, Pt, Seg, TimingPanel } from './scene.js';
import { tickLabels } from './scale.js';
import { f, type Svg } from './svg.js';
import { measure } from './text.js';

const LANE = 36, WAVE = 21, ROW = { signal: LANE, section: 28, gap: 14 }, SPAN = 28;

export function timingView(p: TimingPanel, w: number): View {
  const th = titleHeight(p.title), tick = p.ticks ? 22 : 0, end = Math.max(1, p.end);
  const lanesH = p.lanes.reduce((s, l) => s + ROW[l.type], 0);
  const nameW = Math.min(w * 0.35, Math.max(0, ...p.lanes.filter((l) => l.type === 'signal').map((l) => measure(l.name, 13, false, true).w)) + 14);
  const fixed = th + tick + lanesH + p.spans.length * SPAN + 8;
  return {
    fixed, flex: 0,
    draw(svg, b) {
      const t = svg.theme, u = Math.min(96, (b.w - nameW - 12) / end), W = u * end;
      const x0 = b.x + nameW + Math.max(0, (b.w - nameW - 12 - W) / 2), X = (v: number) => x0 + Math.max(0, Math.min(end, v)) * u;
      const top = b.y + th + tick, bottom = top + lanesH;
      if (p.title) svg.text(b.x + b.w / 2, b.y + th / 2 - 2, p.title, { size: 14, bold: true });
      const cycles = Array.from({ length: Math.floor(end) + 1 }, (_, i) => i);
      if (u >= 6) for (const i of cycles) svg.tag('line', { x1: X(i), x2: X(i), y1: top, y2: bottom, stroke: t.grid, 'stroke-dasharray': '2 3' });
      if (p.ticks) {
        const vals = cycles.map((i) => i * p.period), text = tickLabels(vals).map((l) => (p.unit ? `${l} ${p.unit}` : l));
        const every = Math.max(1, Math.ceil((Math.max(...text.map((l) => measure(l, 11.5).w)) + 8) / u));
        cycles.forEach((i) => { if (i % every === 0) svg.text(X(i), top - 9, text[i]!, { size: 11.5, color: t.ink2 }); });
      }
      svg.tag('pattern', { id: `${svg.id}-x`, width: 6, height: 6, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, `<line x1="0" y1="0" x2="0" y2="6" stroke="${t.axis}" stroke-width="2"/>`);

      const placer = new Placer({ x: b.x + nameW - 4, y: top - 2, w: b.w - nameW, h: bottom - top + 4 }), mid: number[] = [], labels: Label[] = [];
      let y = top;
      for (const l of p.lanes) {
        const h = ROW[l.type], m = y + h / 2;
        mid.push(m);
        if (l.type === 'section') {
          svg.text(b.x, m + 3, l.name, { size: 12, bold: true, anchor: 'start', color: t.ink2 });
          const tw = measure(l.name, 12, true).w + 8;
          svg.tag('line', { x1: b.x + tw, x2: b.x + b.w, y1: m + 3, y2: m + 3, stroke: t.grid });
        } else if (l.type === 'signal') {
          svg.text(b.x + nameW - 10, m, fit(l.name, nameW - 12, 13), { size: 13, anchor: 'end', raw: true, title: l.name });
          drawLane(svg, placer, l, m, X, end, u);
        }
        y += h;
      }

      // Measured spans sit below the waves, each on its own row with guides up to its signals.
      p.spans.forEach((s, i) => {
        const ys = bottom + i * SPAN + 18, color = svg.color(s.style, t.ink2), w = s.style.width ?? 1.4;
        const [a, c] = [X(s.a.t), X(s.b.t)];
        for (const r of [s.a, s.b]) {
          const from = r.lane === undefined ? top : mid[r.lane]!;
          svg.tag('line', { x1: X(r.t), x2: X(r.t), y1: from, y2: ys + 5, stroke: color, 'stroke-width': 1, 'stroke-dasharray': '3 3' });
          if (r.lane !== undefined) svg.tag('circle', { cx: X(r.t), cy: from, r: 2.8, fill: color });
        }
        if (Math.abs(c - a) < 26) {
          // Too narrow for arrows inside: point at the gap from both sides.
          const [l, r] = a < c ? [a, c] : [c, a];
          svg.poly([[l - 18, ys], svg.head([l - 18, ys], [l, ys], w, color)], { width: w }, { color });
          svg.poly([[r + 18, ys], svg.head([r + 18, ys], [r, ys], w, color)], { width: w }, { color });
        } else svg.poly([svg.head([c, ys], [a, ys], w, color), svg.head([a, ys], [c, ys], w, color)], { width: w }, { color });
        if (s.label) {
          const size = s.style.size ?? 12.5, tw = measure(s.label, size).w, inside = Math.abs(c - a) > tw + 36;
          if (inside) {
            svg.tag('rect', { x: (a + c) / 2 - tw / 2 - 4, y: ys - 8, width: tw + 8, height: 16, fill: t.bg });
            svg.text((a + c) / 2, ys, s.label, { size });
          } else {
            const gap = Math.abs(c - a) < 26 ? 23 : 7, right = Math.max(a, c) + gap, fits = right + tw < b.x + b.w;
            svg.text(fits ? right : Math.min(a, c) - gap, ys, s.label, { size, anchor: fits ? 'start' : 'end', halo: true });
          }
        }
      });

      for (const e of p.edges) {
        const color = svg.color(e.style, t.series[7]), w = e.style.width ?? 1.75;
        const a: Pt = [X(e.a.t), mid[e.a.lane]!], c: Pt = [X(e.b.t), mid[e.b.lane]!];
        let pts: Pt[] = [a, c];
        if (e.curved) {
          const k = Math.max(18, Math.abs(c[0] - a[0]) * 0.55) * (c[0] < a[0] ? -1 : 1);
          pts = Array.from({ length: 33 }, (_, i): Pt => { const q = i / 32, r = 1 - q; const z = [r ** 3, 3 * r * r * q, 3 * r * q * q, q ** 3]; return [z[0]! * a[0] + z[1]! * (a[0] + k) + z[2]! * (c[0] - k) + z[3]! * c[0], z[0]! * a[1] + z[1]! * a[1] + z[2]! * c[1] + z[3]! * c[1]]; });
        }
        const body = trimHead(svg, pts, w, color);
        const both = e.both ? trimHead(svg, [...body].reverse(), w, color, pts[0]).reverse() : body;
        if (!e.both) svg.tag('circle', { cx: a[0], cy: a[1], r: 2.8, fill: color });
        svg.poly(both, { ...e.style, width: w }, { color });
        placer.addLine(pts);
        if (e.label) labels.push({ at: pts.length > 2 ? pts[16]! : [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2], prefer: [1, 0], text: e.label, style: { size: 12.5, ...clean(e.style) }, gap: 5 });
      }
      placeLabels(svg, placer, labels);
    },
  };
}

const clean = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

function trimHead(svg: Svg, pts: Pt[], w: number, color: string, tip = pts.at(-1)!): Pt[] {
  const L = 5 + w * 2.6;
  let k = pts.length - 1;
  while (k > 0 && Math.hypot(pts[k]![0] - tip[0], pts[k]![1] - tip[1]) < L) k--;
  const base = svg.head(pts[k]!, tip, w, color);
  return [...pts.slice(0, k + 1), base];
}

function fit(text: string, w: number, size: number): string {
  if (measure(text, size, false, true).w <= w) return text;
  const c = [...text];
  while (c.length && measure(`${c.join('')}…`, size, false, true).w > w) c.pop();
  return c.length ? `${c.join('')}…` : '';
}

function drawLane(svg: Svg, placer: Placer, l: Lane, m: number, X: (t: number) => number, end: number, u: number): void {
  const t = svg.theme, hi = m - WAVE / 2, lo = m + WAVE / 2, s = Math.min(6, u * 0.14), color = svg.color(l.style), w = l.style.width ?? 1.75;
  const segs = l.segs.map((g) => ({ ...g, t0: Math.max(0, g.t0), t1: Math.min(end, g.t1) })).filter((g) => g.t1 > g.t0);
  const isBlock = (g: Seg) => g.kind === 'bus' || g.kind === 'x', yOf = (g: Seg) => (g.kind === 'z' ? m : g.level ? hi : lo);
  let line: Pt[] = [];
  const flush = (weak?: boolean) => { if (line.length > 1) { svg.poly(line, { ...l.style, width: w, dash: weak ? 'dashed' : l.style.dash }, { color }); placer.addLine(line); } line = []; };
  segs.forEach((g, i) => {
    const prev = segs[i - 1], next = segs[i + 1], a = X(g.t0), b = X(g.t1);
    if (isBlock(g)) {
      const open = !prev, shut = !next, d = Math.min(s / 2 + 1, (b - a) / 2);
      const top: Pt[] = [[open ? a : a + d, hi], [shut ? b : b - d, hi]], bot: Pt[] = [[shut ? b : b - d, lo], [open ? a : a + d, lo]];
      const shape: Pt[] = [...(open ? [] : [[a, m] as Pt]), ...top, ...(shut ? [] : [[b, m] as Pt]), ...bot];
      const d1 = `M${shape.map((q) => `${f(q[0])} ${f(q[1])}`).join('L')}Z`;
      if (g.kind === 'x') svg.tag('path', { d: d1, fill: `url(#${svg.id}-x)` });
      else if (g.shade) svg.tag('path', { d: d1, fill: t.series[(g.shade - 1) % 8]!, 'fill-opacity': 0.28 });
      const left: Pt[] = open ? [top[0]!] : [[a, m], top[0]!], right: Pt[] = shut ? [top[1]!] : [top[1]!, [b, m]];
      svg.poly([...left, ...right], l.style, { width: w, color });
      svg.poly([...(open ? [bot[1]!] : [[a, m] as Pt, bot[1]!]), ...(shut ? [bot[0]!] : [bot[0]!, [b, m] as Pt])], l.style, { width: w, color });
      placer.addLine([[a, hi], [b, hi]]); placer.addLine([[a, lo], [b, lo]]);
      if (g.label) {
        let size = 12;
        while (size > 9 && measure(g.label, size).w > b - a - 8) size -= 0.5;
        const text = fit(g.label, b - a - 6, size), mw = measure(text, size);
        svg.text((a + b) / 2, m, text, { size, title: g.label });
        placer.addBox({ x: (a + b) / 2 - mw.w / 2, y: m - 7, w: mw.w, h: 14 });
      }
      return;
    }
    const y = yOf(g);
    if (!line.length) line.push(prev ? [a, isBlock(prev) ? m : yOf(prev)] : [a, y]);
    if (prev) line.push([a + s / 2, y]);
    if (!next) { line.push([b, y]); flush(g.weak); return; }
    line.push([b - s / 2, y]);
    if (isBlock(next)) { line.push([b, m]); flush(g.weak); }
    else if (Boolean(next.weak) !== Boolean(g.weak)) {
      const y2 = yOf(next), join: Pt = [b, (y + y2) / 2];
      line.push(join); flush(g.weak); line = [join];
    }
  });
  for (const [i, g] of segs.entries()) {
    const prev = segs[i - 1];
    if (!g.arrow || (prev && prev.level === g.level) || g.t0 !== l.segs.find((q) => q.t0 === g.t0)?.t0) continue;
    const x = X(g.t0), up = g.level ? -1 : 1;
    if (!prev && g.t0 === 0) svg.poly([[x, lo], [x, hi]], l.style, { width: w, color });
    svg.tag('path', { d: `M${f(x)} ${f(m + up * 5)}L${f(x - 3.8)} ${f(m - up * 4)}L${f(x + 3.8)} ${f(m - up * 4)}Z`, fill: color });
  }
  for (const k of l.breaks) {
    if (k > end || k < 0) continue;
    const x = X(k);
    svg.tag('path', { d: `M${f(x - 5)} ${f(lo + 4)}L${f(x + 1)} ${f(hi - 4)}L${f(x + 5)} ${f(hi - 4)}L${f(x - 1)} ${f(lo + 4)}Z`, fill: t.bg });
    for (const d of [0, 4]) svg.poly([[x - 5 + d, lo + 4], [x + 1 + d, hi - 4]], {}, { width: 1.25, color: t.ink2 });
  }
}
