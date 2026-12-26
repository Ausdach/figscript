import type { HoverPanel } from '../core/index.js';

const NS = 'http://www.w3.org/2000/svg';
const show = (v: number) => (Number.isFinite(v) ? String(Number(v.toPrecision(4))).replace('-', '−') : '–');
const plain = (s: string) => s.replace(/\\([_^\\])|_\{([^{}]*)\}|\^\{([^{}]*)\}/g, '$1$2$3').replace(/\n/g, ' ');

/** Adds a crosshair and a value readout to the plots of a rendered figure. */
export function attachHover(svg: SVGSVGElement, panels: HoverPanel[]): void {
  const doc = svg.ownerDocument;
  if (!panels.some((p) => p.series.length)) return;
  const el = (name: string, a: Record<string, string | number>) => { const e = doc.createElementNS(NS, name); for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v)); return e; };
  const layer = el('g', { 'pointer-events': 'none', class: 'fs-hover' });
  svg.append(layer);
  const clear = () => layer.replaceChildren();
  svg.addEventListener('pointerleave', clear);
  svg.addEventListener('pointermove', (e) => {
    clear();
    const m = svg.getScreenCTM();
    if (!m) return;
    const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    const p = panels.find(({ box: b }) => q.x >= b.x && q.x <= b.x + b.w && q.y >= b.y && q.y <= b.y + b.h);
    if (!p?.series.length) return;
    const { box: b } = p, F = (log: boolean) => (log ? Math.log10 : (v: number) => v);
    const px = (v: number) => b.x + ((F(p.x.log)(v) - F(p.x.log)(p.x.lo)) / (F(p.x.log)(p.x.hi) - F(p.x.log)(p.x.lo))) * b.w;
    const py = (v: number) => b.y + b.h - ((F(p.y.log)(v) - F(p.y.log)(p.y.lo)) / (F(p.y.log)(p.y.hi) - F(p.y.log)(p.y.lo))) * b.h;
    const hits = p.series.flatMap((s) => {
      let best: [number, number] | undefined, bd = Infinity;
      for (const r of s.pts) {
        const d = s.monotonic ? Math.abs(px(r[0]) - q.x) : Math.hypot(px(r[0]) - q.x, py(r[1]) - q.y);
        if (d < bd) { bd = d; best = r; }
      }
      return best && bd < 40 ? [{ s, r: best, d: bd }] : [];
    });
    if (!hits.length) return;
    const near = hits.reduce((a, h) => (h.d < a.d ? h : a)), x = px(near.r[0]);
    layer.append(el('line', { x1: x, x2: x, y1: b.y, y2: b.y + b.h, stroke: '#888', 'stroke-width': 1 }));
    for (const h of hits) {
      const y = py(h.r[1]);
      if (y >= b.y - 1 && y <= b.y + b.h + 1) layer.append(el('circle', { cx: px(h.r[0]), cy: y, r: 4.5, fill: h.s.color, stroke: '#fff', 'stroke-width': 1.5 }));
    }
    const rows = [`${p.x.name} = ${show(near.r[0])}`, ...hits.slice(0, 10).map((h) => `${plain(h.s.label)}: ${show(h.r[1])}`)];
    const box = el('g', {}), h = rows.length * 17 + 10;
    const texts = rows.map((t, i) => { const n = el('text', { x: i ? 22 : 10, y: 18 + i * 17, 'font-size': 12, fill: '#fff' }); n.textContent = t; return n; });
    layer.append(box);
    box.append(...texts, ...hits.slice(0, 10).map((k, i) => el('rect', { x: 10, y: 27 + i * 17, width: 8, height: 8, rx: 2, fill: k.s.color })));
    const w = Math.max(...texts.map((t, i) => (t as SVGTextElement).getComputedTextLength() + (i ? 32 : 20)));
    box.prepend(el('rect', { width: w, height: h, rx: 5, fill: '#2b2b2b', 'fill-opacity': 0.94 }));
    box.setAttribute('transform', `translate(${x + 12 + w > b.x + b.w ? x - 12 - w : x + 12} ${Math.min(Math.max(b.y + 4, q.y - h / 2), b.y + b.h - h - 4)})`);
  });
}
