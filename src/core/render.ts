import type { AxesPanel, AxisSpec, DrawPanel, Figure, Item, Panel, Pos, Pt, Style } from './scene.js';
import { type Box, Placer } from './place.js';
import { logTicks, makeScale, niceTicks, type Scale, tickLabels } from './scale.js';
import { f, Svg } from './svg.js';
import { measure, plain } from './text.js';
import { resolveColor, type Theme, THEMES } from './theme.js';
import { timingView } from './timing.js';

export interface RenderOptions {
  /** Used when the figure itself does not set a theme. Default: light. */
  theme?: 'light' | 'dark';
  /** A hex color, or "transparent". Default: the theme background. */
  background?: string;
  /** Background behind a transparent figure; used for label outlines. */
  surface?: string;
  /** Prefix for element ids. Default: derived from the figure text. */
  id?: string;
}
/** What a page needs to add a hover readout. Coordinates are SVG units. */
export interface HoverPanel {
  box: Box;
  x: { lo: number; hi: number; log: boolean; name: string };
  y: { lo: number; hi: number; log: boolean; name: string };
  series: { label: string; color: string; pts: Pt[]; monotonic: boolean }[];
}
export interface Rendered { svg: string; width: number; height: number; hover: HoverPanel[] }

/** One panel, measured. `fixed` is what titles, ticks and notes need; `flex` can be scaled. */
export interface View { fixed: number; flex: number; left?: number; draw(svg: Svg, b: Box, left: number): void }

const PAD = 14, NOTE_SIZE = 12.5;

export function draw(fig: Figure, id: string, o: RenderOptions = {}): Rendered {
  const base = THEMES[fig.theme ?? o.theme ?? 'light'];
  const hex = /^#[0-9a-f]{3,8}$/i, bg = o.background ?? base.bg;
  const theme: Theme = { ...base, bg: hex.test(bg) ? bg : hex.test(o.surface ?? '') ? o.surface! : base.bg };
  const svg = new Svg(theme, id), hover: HoverPanel[] = [];
  const n = fig.panels.length, cols = fig.layout?.[1] ?? 1, rows = Math.max(fig.layout?.[0] ?? 1, Math.ceil(n / cols));
  const W = fig.width, colW = (W - 2 * PAD - (cols - 1) * 18) / cols;
  const titleSize = 17, titleH = fig.title ? measure(fig.title, titleSize, true).h + 10 : 0;
  const views = fig.panels.map((p) => view(p, colW, hover));

  const heights: number[] = [];
  const natural = Array.from({ length: rows }, (_, r) => {
    const vs = views.slice(r * cols, (r + 1) * cols);
    return { fixed: Math.max(0, ...vs.map((v) => v.fixed)), flex: Math.max(0, ...vs.map((v) => v.fixed + v.flex)) - Math.max(0, ...vs.map((v) => v.fixed)) };
  });
  const gaps = (rows - 1) * 16;
  let k = 1;
  if (fig.height) {
    const fixed = natural.reduce((s, r) => s + r.fixed, 0), flex = natural.reduce((s, r) => s + r.flex, 0);
    if (flex) k = Math.max(0.25, (fig.height - 2 * PAD - titleH - gaps - fixed) / flex);
  }
  for (const r of natural) heights.push(r.fixed + r.flex * k);
  const H = Math.max(Math.ceil(2 * PAD + titleH + gaps + heights.reduce((a, b) => a + b, 0)), k === 1 && fig.height ? fig.height : 0);

  if (bg !== 'transparent') svg.tag('rect', { width: W, height: H, fill: theme.bg });
  if (fig.title) svg.text(W / 2, PAD + titleH / 2 - 3, fig.title, { size: titleSize, bold: true });
  // Panels in one column share the left margin, so their x axes line up.
  const lefts = Array.from({ length: cols }, (_, c) => Math.max(0, ...views.filter((_, i) => i % cols === c).map((v) => v.left ?? 0)));
  let y = PAD + titleH;
  heights.forEach((h, r) => {
    for (let c = 0; c < cols; c++) {
      const v = views[r * cols + c], p = fig.panels[r * cols + c];
      if (!v || !p) continue;
      const x = PAD + c * (colW + 18);
      const nh = notesHeight(p);
      svg.open({ class: `fs-panel fs-${p.kind}` });
      v.draw(svg, { x, y, w: colW, h: h - nh }, lefts[c]!);
      drawNotes(svg, p, x + colW / 2, y + h - nh);
      svg.close();
    }
    y += h + 16;
  });

  const name = fig.title ?? fig.panels.map((p) => p.title).filter(Boolean).join('; ');
  const label = plain(name || `Figure with ${n} ${n === 1 ? 'panel' : 'panels'}`);
  const root = new Svg(theme, id);
  root.tag('svg', {
    xmlns: 'http://www.w3.org/2000/svg', viewBox: `0 0 ${f(W)} ${f(H)}`, width: W, height: H, role: 'img', 'aria-label': label,
    'font-family': "'Helvetica Neue', Helvetica, Arial, 'Liberation Sans', sans-serif", style: 'max-width:100%;height:auto',
  }, svg.out.join('\n'));
  return { svg: root.out[0]!, width: W, height: H, hover };
}

function view(p: Panel, w: number, hover: HoverPanel[]): View {
  const v = p.kind === 'axes' ? axesView(p, w, hover) : p.kind === 'timing' ? timingView(p, w) : drawView(p, w);
  const nh = notesHeight(p);
  return p.height ? { ...v, fixed: v.fixed + nh, flex: Math.max(40, p.height - v.fixed - nh) } : { ...v, fixed: v.fixed + nh };
}

const noteBox = (t: string) => { const m = measure(t, NOTE_SIZE); return { w: m.w + 24, h: m.h + 12 }; };
function notesHeight(p: Panel): number { return p.notes.reduce((s, t) => s + noteBox(t).h + 8, 0); }
function drawNotes(svg: Svg, p: Panel, cx: number, y: number): void {
  for (const t of p.notes) {
    const b = noteBox(t);
    svg.tag('rect', { x: cx - b.w / 2, y: y + 8, width: b.w, height: b.h, rx: 6, fill: svg.theme.ink, 'fill-opacity': 0.05, stroke: svg.theme.axis });
    svg.text(cx, y + 8 + b.h / 2, t, { size: NOTE_SIZE });
    y += b.h + 8;
  }
}

export const titleHeight = (t?: string) => (t ? measure(t, 14, true).h + 8 : 0);

// ---- axes ----
interface LegendEntry { label: string; item: Item }
const inLegend = (i: Item) => i.label && ['curve', 'points', 'bars', 'area'].includes(i.type);

function axesView(p: AxesPanel, w: number, hover: HoverPanel[]): View {
  const legend: LegendEntry[] = p.items.filter(inLegend).map((item) => ({ label: item.label!, item }));
  const where = p.legend ?? 'top', rows = where === 'top' ? legendRows(legend, w - 80) : [];
  const [x0, x1] = domainOf(p, 'x'), [y0, y1] = domainOf(p, 'y', [x0, x1]);
  const xl = p.x.label, yl = p.y.label;
  const top = titleHeight(p.title) + rows.length * 20 + 8;
  const bottom = 24 + (xl ? measure(xl, 13).h + 4 : 0);
  const yt = ticksOf(p.y, y0, y1, 6);
  const left = Math.max(...yt.labels.map((l) => measure(l, 12).w), 8) + 12 + (yl ? measure(yl, 13).h + 6 : 0);
  return {
    fixed: top + bottom, flex: 270, left,
    draw(svg, b, L) {
      const t = svg.theme, plot: Box = { x: b.x + L, y: b.y + top, w: b.w - L - 14, h: b.h - top - bottom };
      let [ax, bx, ay, by] = [x0, x1, y0, y1];
      if (p.equal && !p.x.log && !p.y.log) {
        const u = Math.max(Math.abs(bx - ax) / plot.w, Math.abs(by - ay) / plot.h);
        const grow = (lo: number, hi: number, px: number): Pt => { const m = (lo + hi) / 2, half = (u * px) / 2 * Math.sign(hi - lo); return [m - half, m + half]; };
        [ax, bx] = grow(ax, bx, plot.w); [ay, by] = grow(ay, by, plot.h);
      }
      const sx = makeScale(ax, bx, plot.x, plot.x + plot.w, p.x.log), sy = makeScale(ay, by, plot.y + plot.h, plot.y, p.y.log);
      const cx = plot.x + plot.w / 2;
      if (p.title) svg.text(cx, b.y + titleHeight(p.title) / 2 - 2, p.title, { size: 14, bold: true });
      rows.forEach((r, i) => drawLegendRow(svg, r, cx, b.y + titleHeight(p.title) + 10 + i * 20));

      // Grid and ticks
      const xt = ticksOf(p.x, ax, bx, Math.max(2, Math.min(10, plot.w / 75))), y2 = p.equal ? ticksOf(p.y, ay, by, 6) : yt;
      const inside = (v: number, lo: number, hi: number) => v >= Math.min(lo, hi) - Math.abs(hi - lo) * 1e-9 && v <= Math.max(lo, hi) + Math.abs(hi - lo) * 1e-9;
      let lastEnd = -Infinity;
      const order = ax < bx ? 1 : -1;
      xt.at.map((v, i) => ({ v, l: xt.labels[i]! })).filter(({ v }) => inside(v, ax, bx)).sort((q, r) => (q.v - r.v) * order).forEach(({ v, l }) => {
        const x = sx.px(v), lw = measure(l, 12).w;
        if (p.grid && !p.x.categories) svg.tag('line', { x1: x, x2: x, y1: plot.y, y2: plot.y + plot.h, stroke: t.grid });
        svg.tag('line', { x1: x, x2: x, y1: plot.y + plot.h, y2: plot.y + plot.h + 5, stroke: t.axis });
        if (x - lw / 2 < lastEnd + 5) return; // no room: keep the tick, skip its label
        svg.text(x, plot.y + plot.h + 14, l, { size: 12, color: t.ink2 });
        lastEnd = x + lw / 2;
      });
      y2.at.forEach((v, i) => {
        if (!inside(v, ay, by)) return;
        const y = sy.px(v);
        if (p.grid) svg.tag('line', { x1: plot.x, x2: plot.x + plot.w, y1: y, y2: y, stroke: t.grid });
        svg.tag('line', { x1: plot.x - 5, x2: plot.x, y1: y, y2: y, stroke: t.axis });
        svg.text(plot.x - 8, y, y2.labels[i]!, { size: 12, color: t.ink2, anchor: 'end' });
      });
      if (xl) svg.text(cx, plot.y + plot.h + 24 + measure(xl, 13).h / 2, xl);
      if (yl) svg.text(b.x + measure(yl, 13).h / 2 + (L - left), plot.y + plot.h / 2, yl, { rotate: -90 });

      const placer = new Placer(plot), clip = `${svg.id}-c${svg.out.length}`;
      svg.tag('clipPath', { id: clip }, `<rect x="${f(plot.x)}" y="${f(plot.y - 1.5)}" width="${f(plot.w)}" height="${f(plot.h + 3)}"/>`);
      const pt = ([x, y]: Pt): Pt => [sx.px(x), sy.px(y)];
      const h: HoverPanel = {
        box: plot, x: { lo: ax, hi: bx, log: !!p.x.log, name: p.x.name }, y: { lo: ay, hi: by, log: !!p.y.log, name: p.y.name }, series: [],
      };
      const labels: Label[] = [];
      const shown = (q: Pt) => q[0] >= plot.x - 4 && q[0] <= plot.x + plot.w + 4 && q[1] >= plot.y - 4 && q[1] <= plot.y + plot.h + 4;

      // Areas and bands go below lines, annotations above them.
      const layer = (i: Item) => (i.type === 'band' ? 0 : i.type === 'area' ? 1 : i.type === 'bars' ? 2 : i.type === 'rule' ? 3 : i.type === 'curve' || i.type === 'points' ? 4 : 5);
      const nBars = p.items.filter((i) => i.type === 'bars').length;
      const sorted = p.items.map((i, k) => ({ i, k })).sort((a, b) => layer(a.i) - layer(b.i) || a.k - b.k).map(({ i }) => i);
      svg.open({ 'clip-path': `url(#${clip})` });
      for (const it of sorted.filter((i) => layer(i) < 5)) {
        const s = it.style, color = svg.color(s);
        if (it.type === 'band') {
          const [q, r] = it.axis === 'x' ? [sx.px(it.a), sx.px(it.b)] : [sy.px(it.a), sy.px(it.b)];
          const lo = Math.max(Math.min(q, r), it.axis === 'x' ? plot.x : plot.y), hi = Math.min(Math.max(q, r), it.axis === 'x' ? plot.x + plot.w : plot.y + plot.h);
          const box = it.axis === 'x' ? { x: lo, y: plot.y, width: Math.max(0, hi - lo), height: plot.h } : { x: plot.x, y: lo, width: plot.w, height: Math.max(0, hi - lo) };
          svg.tag('rect', { ...box, fill: s.fill ? resolveColor(s.fill, t) : svg.color(s, t.ink2), 'fill-opacity': s.opacity ?? 0.14 });
          if (it.label) labels.push({ at: it.axis === 'x' ? [(lo + hi) / 2, plot.y] : [plot.x + 4, (lo + hi) / 2], prefer: it.axis === 'x' ? [0, 1] : [1, 0], text: it.label, style: s });
        } else if (it.type === 'area') {
          for (const run of it.runs) {
            if (run.length < 2) continue;
            const pts = [...run.map((r) => pt([r.x, r.hi])), ...run.map((r) => pt([r.x, r.lo])).reverse()];
            svg.tag('path', { d: `M${pts.map((q) => `${f(q[0])} ${f(q[1])}`).join('L')}Z`, fill: s.fill ? resolveColor(s.fill, t) : color, 'fill-opacity': s.opacity ?? 0.22 });
          }
        } else if (it.type === 'bars') {
          const slotW = Math.abs(sx.px(ax + 1) - sx.px(ax)) * (p.x.log ? 0.3 : 1), bw = Math.max(1, (slotW * it.w) / nBars);
          const zero = sy.px(p.y.log ? Math.min(ay, by) : clampTo(0, ay, by));
          for (const q of it.pts) {
            const x = sx.px(q[0]) + (it.series - (nBars - 1) / 2) * bw - bw / 2 + 1, y = sy.px(q[1]), wBar = Math.max(1, bw - 2), hBar = Math.abs(y - zero);
            const r = Math.min(4, wBar / 3, hBar), s1 = y <= zero ? 1 : -1;
            svg.tag('path', { d: `M${f(x)} ${f(zero)}V${f(y + s1 * r)}Q${f(x)} ${f(y)} ${f(x + r)} ${f(y)}H${f(x + wBar - r)}Q${f(x + wBar)} ${f(y)} ${f(x + wBar)} ${f(y + s1 * r)}V${f(zero)}Z`, fill: s.fill ? resolveColor(s.fill, t) : color, 'fill-opacity': s.opacity });
            placer.addBox({ x, y: Math.min(y, zero), w: wBar, h: hBar });
          }
          h.series.push({ label: it.label ?? p.y.name, color, pts: it.pts, monotonic: true });
        } else if (it.type === 'rule') {
          const q = it.axis === 'x' ? sx.px(it.at) : sy.px(it.at);
          const line: Pt[] = it.axis === 'x' ? [[q, plot.y], [q, plot.y + plot.h]] : [[plot.x, q], [plot.x + plot.w, q]];
          svg.poly(line, s, { width: 1.5, color: svg.color(s, t.ink2) });
          placer.addLine(line);
          if (it.label && shown(line[0]!)) labels.push({ at: it.axis === 'x' ? [q, plot.y + 10] : [plot.x + plot.w - 2, q], prefer: it.axis === 'x' ? [1, 0] : [-1, -1], text: it.label, style: s, gap: 4 });
        } else if (it.type === 'curve') {
          for (const run of it.runs) {
            let pts = run.map(pt);
            if (it.step) pts = pts.flatMap((q, i): Pt[] => { const nx = pts[i + 1]; return nx ? [q, [nx[0], q[1]]] : [q]; });
            if (pts.length === 1) svg.tag('circle', { cx: pts[0]![0], cy: pts[0]![1], r: 3, fill: color });
            else svg.poly(pts, s, { width: 2.25 });
            placer.addLine(pts.filter(shown));
          }
          const all = it.runs.flat();
          if (it.dots) for (const q of all.map(pt)) svg.tag('circle', { cx: q[0], cy: q[1], r: s.size ?? 4, fill: color, stroke: t.bg, 'stroke-width': 1.5 });
          h.series.push({ label: it.label ?? p.y.name, color, pts: thin(all, 1000), monotonic: all.every((q, i) => !i || q[0] >= all[i - 1]![0]) });
        } else if (it.type === 'points') {
          for (const q of it.pts.map(pt)) {
            svg.tag('circle', { cx: q[0], cy: q[1], r: s.size ?? 4.5, fill: color, 'fill-opacity': s.opacity, stroke: t.bg, 'stroke-width': 1.5 });
            placer.addBox({ x: q[0] - 4, y: q[1] - 4, w: 8, h: 8 });
          }
          h.series.push({ label: it.label ?? p.y.name, color, pts: thin(it.pts, 1000), monotonic: false });
        }
      }
      svg.close();
      svg.tag('rect', { x: plot.x, y: plot.y, width: plot.w, height: plot.h, fill: 'none', stroke: t.axis });

      const outer = `${clip}o`;
      svg.tag('clipPath', { id: outer }, `<rect x="${f(plot.x - 8)}" y="${f(plot.y - 8)}" width="${f(plot.w + 16)}" height="${f(plot.h + 16)}"/>`);
      svg.open({ 'clip-path': `url(#${outer})` });
      for (const it of sorted.filter((i) => layer(i) === 5)) {
        if (it.type === 'span') {
          const y = it.at === undefined ? plot.y + Math.min(26, plot.h * 0.12) : sy.px(it.at), a: Pt = [sx.px(it.a), y], c: Pt = [sx.px(it.b), y];
          drawSpan(svg, placer, labels, a, c, it.style, it.label);
        } else drawShape(svg, placer, labels, it, pt, (r) => Math.abs(sx.px(ax + r) - sx.px(ax)), false, (r) => Math.abs(sy.px(ay + r) - sy.px(ay)));
      }
      svg.close();
      if (where !== 'top' && where !== 'none' && legend.length) drawLegendBox(svg, placer, legend, plot, where);
      placeLabels(svg, placer, labels.filter((l) => shown(l.at)));
      hover.push(h);
    },
  };
}

const clampTo = (v: number, a: number, b: number) => Math.max(Math.min(a, b), Math.min(Math.max(a, b), v));
const thin = (p: Pt[], n: number) => (p.length <= n ? p : Array.from({ length: n }, (_, i) => p[Math.round((i * (p.length - 1)) / (n - 1))]!));

function ticksOf(a: AxisSpec, lo: number, hi: number, target: number): { at: number[]; labels: string[] } {
  if (a.categories) return { at: a.categories.map((_, i) => i), labels: a.categories };
  const at = a.ticks ?? (a.log ? logTicks(lo, hi) : niceTicks(lo, hi, target, a.step));
  return { at, labels: tickLabels(at, a.log) };
}

function domainOf(p: AxesPanel, axis: 'x' | 'y', xr?: [number, number]): [number, number] {
  const spec = p[axis], k = axis === 'x' ? 0 : 1;
  if (axis === 'x' && spec.categories) return [-0.6, spec.categories.length - 0.4];
  if (spec.range) return spec.range;
  let lo = Infinity, hi = -Infinity, bars = false;
  const see = (v: number) => { if (Number.isFinite(v) && (!spec.log || v > 0)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } };
  const pts = (q: Pt[]) => q.forEach((r) => { if (!xr || (r[0] >= Math.min(...xr) && r[0] <= Math.max(...xr))) see(r[k]); });
  for (const i of p.items) {
    switch (i.type) {
      case 'curve': i.runs.forEach(pts); break;
      case 'points': case 'line': pts(i.pts); break;
      case 'bars': pts(i.pts); bars = true; if (k) see(0); else i.pts.forEach((q) => { see(q[0] - 0.5); see(q[0] + 0.5); }); break;
      case 'area': i.runs.forEach((r) => r.forEach((q) => { if (k) { see(q.lo); see(q.hi); } else see(q.x); })); break;
      case 'rule': if (i.axis === axis) see(i.at); break;
      case 'band': if (i.axis === axis) { see(i.a); see(i.b); } break;
      case 'marker': case 'text': pts([i.at]); break;
      case 'circle': case 'arc': see(i.c[k] - i.r); see(i.c[k] + i.r); break;
      case 'span': if (k) { if (i.at !== undefined) see(i.at); } else { see(i.a); see(i.b); } break;
    }
  }
  if (lo > hi) return spec.log ? [1, 10] : [0, 1];
  if (spec.log) return lo === hi ? [lo / 10, hi * 10] : [10 ** Math.floor(Math.log10(lo) + 1e-9), 10 ** Math.ceil(Math.log10(hi) - 1e-9)];
  if (hi - lo < 1e-9 * Math.max(1, Math.abs(hi))) { const d = Math.abs(hi) * 0.1 || 1; return [lo - d, hi + d]; }
  if (axis === 'x') return [lo, hi];
  const pad = (hi - lo) * 0.07;
  return [bars && lo === 0 ? 0 : lo - pad, bars && hi === 0 ? 0 : hi + pad];
}

function legendRows(l: LegendEntry[], w: number): LegendEntry[][] {
  const rows: LegendEntry[][] = [];
  let used = Infinity;
  for (const e of l) {
    const ew = measure(e.label, 12.5).w + 44;
    if (used + ew > w) { rows.push([]); used = 0; }
    rows.at(-1)!.push(e);
    used += ew;
  }
  return rows;
}
function swatch(svg: Svg, e: LegendEntry, x: number, y: number): void {
  const s = e.item.style, color = svg.color(s);
  if (e.item.type === 'curve') {
    svg.poly([[x, y], [x + 22, y]], s, { width: 2.25 });
    if (e.item.dots) svg.tag('circle', { cx: x + 11, cy: y, r: 3.5, fill: color });
  } else if (e.item.type === 'points') svg.tag('circle', { cx: x + 11, cy: y, r: 4.5, fill: color });
  else svg.tag('rect', { x: x + 4, y: y - 5, width: 14, height: 10, rx: 2, fill: s.fill ? resolveColor(s.fill, svg.theme) : color, 'fill-opacity': s.opacity ?? (e.item.type === 'area' ? 0.35 : 1) });
}
function drawLegendRow(svg: Svg, row: LegendEntry[], cx: number, y: number): void {
  const widths = row.map((e) => measure(e.label, 12.5).w + 44);
  let x = cx - (widths.reduce((a, b) => a + b, 0) - 16) / 2;
  row.forEach((e, i) => { swatch(svg, e, x, y); svg.text(x + 28, y, e.label, { size: 12.5, anchor: 'start' }); x += widths[i]!; });
}
function drawLegendBox(svg: Svg, placer: Placer, l: LegendEntry[], plot: Box, where: string): void {
  const w = Math.max(...l.map((e) => measure(e.label, 12.5).w)) + 46, h = l.length * 19 + 8;
  const x = where.endsWith('left') ? plot.x + 8 : plot.x + plot.w - w - 8, y = where.startsWith('top') ? plot.y + 8 : plot.y + plot.h - h - 8;
  svg.tag('rect', { x, y, width: w, height: h, rx: 4, fill: svg.theme.bg, 'fill-opacity': 0.88, stroke: svg.theme.grid });
  l.forEach((e, i) => { swatch(svg, e, x + 8, y + 13.5 + i * 19); svg.text(x + 36, y + 13.5 + i * 19, e.label, { size: 12.5, anchor: 'start' }); });
  placer.addBox({ x, y, w, h });
}

// ---- shapes, shared by axes, canvas and phasor ----
export interface Label { at: Pt; prefer: Pt; text: string; style: Style; gap?: number; pos?: Pos }

export function placeLabels(svg: Svg, placer: Placer, labels: Label[]): void {
  // Labels with a fixed side go first, so automatic ones can avoid them.
  const fixed = (l: Label) => Boolean(l.style.pos ?? l.pos);
  for (const l of [...labels.filter(fixed), ...labels.filter((q) => !fixed(q))]) {
    const s = l.style, size = s.size ?? 13, m = measure(l.text, size, s.bold), pad = s.boxed ? 5 : 0;
    const at: Pt = [l.at[0] + (s.dx ?? 0), l.at[1] + (s.dy ?? 0)];
    const { box, dist } = placer.place(at, m.w + pad * 2, m.h + pad * 2, l.prefer, s.pos ?? l.pos, l.gap);
    const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
    if (dist > 28) { // far from its point: connect the two
      const e: Pt = [Math.max(box.x, Math.min(box.x + box.w, at[0])), Math.max(box.y, Math.min(box.y + box.h, at[1]))];
      svg.poly([at, e], {}, { width: 1, color: svg.theme.axis });
    }
    if (s.boxed) svg.tag('rect', { x: box.x, y: box.y, width: box.w, height: box.h, rx: 4, fill: svg.theme.bg, stroke: s.color ? svg.color(s) : svg.theme.axis });
    svg.text(cx, cy, l.text, { size, bold: s.bold, halo: !s.boxed && (s.pos ?? l.pos) !== 'c' });
  }
}

export function drawSpan(svg: Svg, placer: Placer, labels: Label[], a: Pt, b: Pt, s: Style, label?: string): void {
  const color = svg.color(s, svg.theme.ink2), w = s.width ?? 1.5;
  const p = svg.head(b, a, w, color, s.opacity), q = svg.head(a, b, w, color, s.opacity);
  svg.poly([p, q], { ...s, width: w }, { color });
  for (const e of [a, b]) svg.tag('line', { x1: e[0], x2: e[0], y1: e[1] - 6, y2: e[1] + 6, stroke: color, 'stroke-width': 1.25 });
  placer.addLine([a, b]);
  if (label) labels.push({ at: [(a[0] + b[0]) / 2, a[1]], prefer: [0, -1], text: label, style: s, gap: 4 });
}

function drawShape(svg: Svg, placer: Placer, labels: Label[], it: Item, pt: (p: Pt) => Pt, rx: (r: number) => number, rotate: boolean, ry = rx): void {
  const s = it.style, t = svg.theme;
  const fill = s.fill ? resolveColor(s.fill, t) : 'none', fillOpacity = s.fill && s.fill !== 'none' ? s.opacity ?? 0.2 : undefined;
  if (it.type === 'line') {
    const pts = it.pts.map(pt), color = svg.color(s, it.guide ? t.ink2 : t.ink), w = s.width ?? 2;
    if (it.closed) {
      svg.poly(pts, s, { closed: true, fill, fillOpacity, width: 1.75, color });
      placer.addLine([...pts, pts[0]!]);
    } else {
      const body = [...pts], n = pts.length;
      if (it.endArrow) body[n - 1] = svg.head(pts[n - 2]!, pts[n - 1]!, w, color, s.opacity);
      if (it.startArrow) body[0] = svg.head(pts[1]!, pts[0]!, w, color, s.opacity);
      svg.poly(body, { ...s, width: w }, { color, fill, fillOpacity });
      placer.addLine(pts);
    }
    if (it.label) {
      const a = pts.at(-2)!, b = pts.at(-1)!;
      if (it.labelAt === 'tip') labels.push({ at: b, prefer: [b[0] - pts[0]![0], b[1] - pts[0]![1]], text: it.label, style: s });
      else {
        const m: Pt = pts.length === 2 ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : pts[Math.floor(pts.length / 2)]!;
        labels.push({ at: m, prefer: Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1]) ? [0, -1] : [1, 0], text: it.label, style: s, gap: 5 });
      }
    }
  } else if (it.type === 'circle') {
    const c = pt(it.c), a = rx(it.r), b = ry(it.r);
    svg.tag('ellipse', {
      cx: c[0], cy: c[1], rx: a, ry: b, fill, 'fill-opacity': fillOpacity, stroke: svg.color(s, it.guide ? t.axis : t.ink),
      'stroke-width': s.width ?? (it.guide ? 1.25 : 1.75), 'stroke-dasharray': svg.dash(s, 1.5),
    });
    const ring = Array.from({ length: 73 }, (_, i): Pt => [c[0] + a * Math.cos((i * Math.PI) / 36), c[1] + b * Math.sin((i * Math.PI) / 36)]);
    if (!it.guide) placer.addLine(ring);
    if (it.label) labels.push({ at: c, prefer: [0, -1], pos: 'c', text: it.label, style: s });
  } else if (it.type === 'arc') {
    const c = pt(it.c), a = rx(it.r), b = ry(it.r), off = rotate ? 90 : 0, n = Math.max(8, Math.min(180, Math.ceil(Math.abs(it.b - it.a) / 3)));
    const at = (deg: number): Pt => { const q = ((deg + off) * Math.PI) / 180; return [c[0] + a * Math.cos(q), c[1] - b * Math.sin(q)]; };
    const span = Math.max(-360, Math.min(360, it.b - it.a));
    const pts = Array.from({ length: n + 1 }, (_, i) => at(it.a + (span * i) / n)), color = svg.color(s), w = s.width ?? 1.75;
    const body = [...pts];
    if (it.endArrow && a > 0) {
      // Aim the head along the chord it covers, and stop the arc at its base.
      const L = 5 + w * 2.6, k = Math.max(0, body.findIndex((q) => Math.hypot(q[0] - pts[n]![0], q[1] - pts[n]![1]) < L) - 1);
      svg.head(pts[k]!, pts[n]!, w, color, s.opacity);
      body.length = Math.max(1, k + 1);
    }
    if (body.length > 1) svg.poly(body, { ...s, width: w }, { color, fill, fillOpacity });
    placer.addLine(pts);
    if (it.label) { const m = at(it.a + span / 2); labels.push({ at: m, prefer: [m[0] - c[0], m[1] - c[1]], text: it.label, style: s, gap: 5 }); }
  } else if (it.type === 'marker') {
    const c = pt(it.at), r = s.size && !it.label ? s.size : 4.5;
    svg.tag('circle', { cx: c[0], cy: c[1], r, fill: svg.color(s), stroke: t.bg, 'stroke-width': 1.5, 'fill-opacity': s.opacity });
    placer.addBox({ x: c[0] - r, y: c[1] - r, w: 2 * r, h: 2 * r });
    if (it.label) labels.push({ at: c, prefer: [1, -1], text: it.label, style: s });
  } else if (it.type === 'text') {
    labels.push({ at: pt(it.at), prefer: [0, -1], text: it.label!, style: s });
  }
}

// ---- canvas and phasor ----
function drawView(p: DrawPanel, w: number): View {
  const th = titleHeight(p.title) + 4;
  let b = p.bounds;
  if (p.kind === 'phasor') {
    let R = p.radius;
    for (const i of p.items) {
      if (i.type === 'line') for (const q of i.pts) R = Math.max(R, Math.hypot(...q));
      else if (i.type === 'circle' || i.type === 'arc') R = Math.max(R, Math.hypot(...i.c) + i.r);
      else if (i.type === 'marker' || i.type === 'text') R = Math.max(R, Math.hypot(...i.at));
    }
    b = [[-R, -R], [R, R]];
  } else if (!b) {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    const see = (x: number, y: number) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
    for (const i of p.items) {
      if (i.type === 'line') i.pts.forEach((q) => see(...q));
      else if (i.type === 'circle' || i.type === 'arc') { see(i.c[0] - i.r, i.c[1] - i.r); see(i.c[0] + i.r, i.c[1] + i.r); }
      else if (i.type === 'marker' || i.type === 'text') see(...i.at);
    }
    if (x0 > x1) [x0, y0, x1, y1] = [0, 0, 1, 1];
    const pad = Math.max(x1 - x0, y1 - y0, 1e-9) * 0.08;
    b = [[x0 - pad, y0 - pad], [x1 + pad, y1 + pad]];
  }
  const [[x0, y0], [x1, y1]] = b!, bw = Math.abs(x1 - x0), bh = Math.abs(y1 - y0), mx = p.kind === 'phasor' ? 100 : 4, my = p.kind === 'phasor' ? 26 : 4;
  const flex = p.kind === 'phasor' ? 380 : Math.max(120, Math.min(640, ((w - 2 * mx) * bh) / bw + 2 * my));
  return {
    fixed: th, flex,
    draw(svg, box) {
      const area: Box = { x: box.x, y: box.y + th, w: box.w, h: box.h - th };
      if (p.title) svg.text(box.x + box.w / 2, box.y + (th - 4) / 2 - 2, p.title, { size: 14, bold: true });
      const side = Math.min(mx, area.w * 0.2), k = Math.max(1e-9, Math.min((area.w - 2 * side) / bw, (area.h - 2 * my) / bh));
      const cx = area.x + area.w / 2, cy = area.y + area.h / 2, m: Pt = [(x0 + x1) / 2, (y0 + y1) / 2];
      const pt = ([x, y]: Pt): Pt => { const [u, v] = p.rotate ? [-y, x] : [x, y]; return [cx + (u - m[0]) * k, cy - (v - m[1]) * k]; };
      const placer = new Placer(area), labels: Label[] = [];
      for (const it of p.items) drawShape(svg, placer, labels, it, pt, (r) => r * k, p.rotate);
      if (p.kind === 'phasor') { const o = pt([0, 0]); svg.tag('circle', { cx: o[0], cy: o[1], r: 3.5, fill: svg.theme.ink }); placer.addBox({ x: o[0] - 5, y: o[1] - 5, w: 10, h: 10 }); }
      placeLabels(svg, placer, labels);
    },
  };
}
export type { Scale };
