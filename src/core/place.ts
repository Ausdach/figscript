import type { Pos, Pt } from './scene.js';

export interface Box { x: number; y: number; w: number; h: number }
export const DIRS: Record<Exclude<Pos, 'c'>, Pt> = { n: [0, -1], ne: [0.75, -0.75], e: [1, 0], se: [0.75, 0.75], s: [0, 1], sw: [-0.75, 0.75], w: [-1, 0], nw: [-0.75, -0.75] };
const CELL = 24;

/** Chooses label positions that avoid lines, markers and labels drawn before. */
export class Placer {
  private readonly boxes: Box[] = [];
  private readonly cells = new Map<string, Pt[]>();
  constructor(private readonly bounds: Box) {}

  addBox(b: Box): void { this.boxes.push(b); }

  addLine(pts: Pt[]): void {
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]!, q = pts[i + 1] ?? p;
      const n = Math.min(400, Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 4)));
      for (let k = 0; k < n; k++) {
        const x = p[0] + ((q[0] - p[0]) * k) / n, y = p[1] + ((q[1] - p[1]) * k) / n;
        const key = `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;
        const cell = this.cells.get(key);
        if (!cell) this.cells.set(key, [[x, y]]);
        else if (cell.length < 60) cell.push([x, y]);
      }
    }
  }

  /** Overlap cost of a box: 0 means it is completely free. */
  cost(b: Box): number {
    let s = 0;
    const B = this.bounds;
    const out = Math.max(0, B.x - b.x) + Math.max(0, b.x + b.w - B.x - B.w) + Math.max(0, B.y - b.y) + Math.max(0, b.y + b.h - B.y - B.h);
    if (out > 0) s += 200 + out * 10;
    for (const o of this.boxes) {
      const ox = Math.min(b.x + b.w, o.x + o.w) - Math.max(b.x, o.x), oy = Math.min(b.y + b.h, o.y + o.h) - Math.max(b.y, o.y);
      if (ox > 0 && oy > 0) s += 60 + ox * oy;
    }
    for (let cx = Math.floor((b.x - 3) / CELL); cx <= Math.floor((b.x + b.w + 3) / CELL); cx++) {
      for (let cy = Math.floor((b.y - 1) / CELL); cy <= Math.floor((b.y + b.h + 1) / CELL); cy++) {
        for (const [x, y] of this.cells.get(`${cx},${cy}`) ?? []) {
          if (x > b.x - 3 && x < b.x + b.w + 3 && y > b.y - 1 && y < b.y + b.h + 1) s += 22;
        }
      }
    }
    return s;
  }

  /** `prefer` is a direction in screen space; `pos` fixes the side completely. */
  place(at: Pt, w: number, h: number, prefer: Pt, pos?: Pos, gap = 7): { box: Box; dist: number } {
    if (pos === 'c') {
      const box = { x: at[0] - w / 2, y: at[1] - h / 2, w, h };
      this.addBox(box);
      return { box, dist: 0 };
    }
    const len = Math.hypot(...prefer) || 1;
    let best: { box: Box; dist: number } | undefined, bestS = Infinity;
    for (const [name, d] of Object.entries(DIRS)) {
      if (pos && name !== pos) continue;
      const dn = Math.hypot(...d), miss = 1 - (d[0] * prefer[0] + d[1] * prefer[1]) / (dn * len);
      for (const dist of pos ? [gap] : [gap, gap + 8, gap + 18, gap + 32, gap + 50, gap + 75]) {
        const box = {
          x: at[0] + d[0] * dist + (d[0] > 0 ? 0 : d[0] < 0 ? -w : -w / 2),
          y: at[1] + d[1] * dist + (d[1] > 0 ? 0 : d[1] < 0 ? -h : -h / 2), w, h,
        };
        const s = this.cost(box) + miss * 9 + (dist - gap) * 0.6;
        if (s < bestS) { bestS = s; best = { box, dist }; }
      }
    }
    this.addBox(best!.box);
    return best!;
  }
}
