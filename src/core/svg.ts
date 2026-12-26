import type { Style, Pt } from './scene.js';
import { measure, SUB_SCALE } from './text.js';
import { resolveColor, type Theme } from './theme.js';

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
  // Control characters are not allowed in XML.
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');
export const f = (n: number) => String(Math.round(n * 100) / 100 || 0);
type Attrs = Record<string, string | number | undefined>;

export interface TextOpts { size?: number; color?: string; anchor?: 'start' | 'middle' | 'end'; bold?: boolean; halo?: boolean; raw?: boolean; rotate?: number; title?: string }

/** Collects SVG markup. */
export class Svg {
  readonly out: string[] = [];
  constructor(readonly theme: Theme, readonly id: string) {}

  tag(name: string, a: Attrs, body?: string): void {
    const attrs = Object.entries(a).filter(([, v]) => v !== undefined).map(([k, v]) => ` ${k}="${typeof v === 'number' ? f(v) : esc(v!)}"`).join('');
    this.out.push(body === undefined ? `<${name}${attrs}/>` : `<${name}${attrs}>${body}</${name}>`);
  }
  open(a: Attrs): void { this.out.push(`<g${Object.entries(a).map(([k, v]) => ` ${k}="${esc(String(v))}"`).join('')}>`); }
  close(): void { this.out.push('</g>'); }

  color(s: Style, fallback?: string): string {
    if (s.color) return resolveColor(s.color, this.theme);
    if (s.slot !== undefined) return this.theme.series[s.slot % 8]!;
    return fallback ?? this.theme.ink;
  }
  dash(s: Style, w: number): string | undefined {
    const d = s.dash ?? (s.slot !== undefined && s.slot >= 8 ? 'dashed' : undefined);
    return d === 'dashed' ? `${f(3 + w * 2)} ${f(2 + w * 1.5)}` : d === 'dotted' ? `0.1 ${f(w * 2.2 + 1)}` : undefined;
  }

  poly(pts: Pt[], s: Style, o: { width?: number; color?: string; closed?: boolean; fill?: string; fillOpacity?: number } = {}): void {
    if (!pts.length) return;
    const w = s.width ?? o.width ?? 2;
    let d = '', lx = NaN, ly = NaN;
    pts.forEach(([x, y], i) => {
      if (i && i < pts.length - 1 && Math.abs(x - lx) < 0.25 && Math.abs(y - ly) < 0.25) return;
      d += `${i ? 'L' : 'M'}${f(x)} ${f(y)}`;
      lx = x; ly = y;
    });
    this.tag('path', {
      d: d + (o.closed ? 'Z' : ''), fill: o.fill ?? 'none', 'fill-opacity': o.fillOpacity,
      stroke: o.color ?? this.color(s), 'stroke-width': w, 'stroke-dasharray': this.dash(s, w), 'stroke-opacity': o.closed ? undefined : s.opacity,
      'stroke-linejoin': 'round', 'stroke-linecap': s.dash === 'dotted' ? 'round' : undefined,
    });
  }

  /** Draws an arrowhead with its point at `tip`; returns the point where the line should stop. */
  head(from: Pt, tip: Pt, w: number, color: string, opacity?: number): Pt {
    const dx = tip[0] - from[0], dy = tip[1] - from[1], len = Math.hypot(dx, dy);
    if (len < 0.5) return tip;
    const L = Math.min(5 + w * 2.6, len * 0.7), H = L * 0.42, ux = dx / len, uy = dy / len;
    const b: Pt = [tip[0] - ux * L, tip[1] - uy * L];
    this.tag('path', { d: `M${f(tip[0])} ${f(tip[1])}L${f(b[0] - uy * H)} ${f(b[1] + ux * H)}L${f(b[0] + uy * H)} ${f(b[1] - ux * H)}Z`, fill: color, 'fill-opacity': opacity });
    return [tip[0] - ux * L * 0.9, tip[1] - uy * L * 0.9];
  }

  /** `y` is the vertical middle of the whole text block. */
  text(x: number, y: number, text: string, o: TextOpts = {}): void {
    const size = o.size ?? 13, m = measure(text, size, o.bold, o.raw), lh = size * 1.25;
    const y0 = y - ((m.lines.length - 1) * lh) / 2 + size * 0.35;
    const body = m.lines.map((runs, i) => {
      let shift = 0;
      const line = runs.map((r) => {
        const want = r.shift === 0 ? 0 : r.shift < 0 ? size * 0.22 : -size * 0.36, dy = want - shift;
        shift = want;
        // Spaces at the edge of a run can be dropped by some viewers.
        const t = esc(r.text).replace(/^ | $/g, '\u00a0');
        return dy || r.shift ? `<tspan${dy ? ` dy="${f(dy)}"` : ''}${r.shift ? ` font-size="${f(size * SUB_SCALE)}"` : ''}>${t}</tspan>` : t;
      }).join('');
      return m.lines.length > 1 ? `<tspan x="${f(x)}" y="${f(y0 + i * lh)}">${line}</tspan>` : line;
    }).join('');
    this.tag('text', {
      x, y: y0, 'font-size': size, fill: o.color ?? this.theme.ink, 'text-anchor': o.anchor === 'start' ? undefined : o.anchor ?? 'middle',
      'font-weight': o.bold ? 'bold' : undefined, transform: o.rotate ? `rotate(${o.rotate} ${f(x)} ${f(y)})` : undefined,
      ...(o.halo ? { stroke: this.theme.bg, 'stroke-width': 3.5, 'stroke-linejoin': 'round', 'paint-order': 'stroke' } : {}),
    }, (o.title ? `<title>${esc(o.title)}</title>` : '') + body);
  }
}
