export interface Scale { lo: number; hi: number; log: boolean; px: (v: number) => number }

export function makeScale(lo: number, hi: number, p0: number, p1: number, log = false): Scale {
  const f = log ? Math.log10 : (x: number) => x;
  const a = f(lo), k = (p1 - p0) / (f(hi) - a);
  return {
    lo, hi, log,
    // Far-away values are limited so the SVG never contains huge or invalid numbers.
    px: (v) => { const q = log && v <= 0 ? (k > 0 ? -1e5 : 1e5) : p0 + (f(v) - a) * k; return Math.max(-1e5, Math.min(1e5, q)); },
  };
}

export function niceTicks(lo: number, hi: number, target: number, step?: number): number[] {
  const [a, b] = lo < hi ? [lo, hi] : [hi, lo];
  let s = step;
  if (!s) {
    const raw = (b - a) / Math.max(1, target), m = 10 ** Math.floor(Math.log10(raw)), r = raw / m;
    s = (r < 1.5 ? 1 : r < 3.5 ? 2 : r < 7.5 ? 5 : 10) * m;
  }
  const out: number[] = [];
  const first = Math.ceil(a / s - 1e-9);
  for (let i = first; i * s <= b + s * 1e-9 && out.length < 500; i++) out.push(i === 0 ? 0 : i * s);
  return out;
}

export function logTicks(lo: number, hi: number): number[] {
  const [a, b] = lo < hi ? [lo, hi] : [hi, lo];
  const e0 = Math.ceil(Math.log10(a) - 1e-9), e1 = Math.floor(Math.log10(b) + 1e-9), skip = Math.max(1, Math.ceil((e1 - e0) / 10));
  const out: number[] = [];
  for (let e = e0; e <= e1; e += skip) out.push(10 ** e);
  return out.length >= 2 ? out : niceTicks(a, b, 5).filter((t) => t > 0);
}

/** Labels for a tick set, all with the same number of decimals. */
export function tickLabels(t: number[], log = false): string[] {
  const max = Math.max(...t.map(Math.abs), 0), nz = t.filter((v) => v !== 0).map(Math.abs), min = nz.length ? Math.min(...nz) : 1;
  const minus = (s: string) => s.replace('-', '−');
  if (log && (max >= 1e5 || min < 1e-3) && t.every((v) => Math.abs(Math.log10(v) % 1) < 1e-9)) return t.map((v) => minus(`10^{${Math.round(Math.log10(v))}}`));
  const gap = t.length > 1 ? Math.min(...t.slice(1).map((v, i) => Math.abs(v - t[i]!))) : max || 1;
  if (!log && (max >= 1e6 || (max > 0 && max < 1e-3))) {
    const e = Math.floor(Math.log10(max)), d = decimals(gap / 10 ** e);
    return t.map((v) => (v === 0 ? '0' : minus(`${(v / 10 ** e).toFixed(d)}×10^{${e}}`)));
  }
  if (log) return t.map((v) => minus(String(Number(v.toPrecision(6)))));
  const d = decimals(gap, t);
  return t.map((v) => minus((Math.abs(v) < 1e-12 ? 0 : v).toFixed(d)));
}
function decimals(gap: number, t: number[] = [gap]): number {
  for (let d = 0; d < 8; d++) if ([gap, ...t].every((v) => Math.abs(v * 10 ** d - Math.round(v * 10 ** d)) < 1e-6 * Math.max(1, Math.abs(v * 10 ** d)))) return d;
  return 8;
}
