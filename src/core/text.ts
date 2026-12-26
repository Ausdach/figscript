/** Arial widths (1/1000 em) for ASCII 32..126, so labels can be measured without a browser. */
const W = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015,
  667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333,
  556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];

function charWidth(ch: string): number {
  const c = ch.codePointAt(0)!;
  if (c >= 32 && c < 127) return W[c - 32]!;
  if (c >= 0x300 && c < 0x370) return 0;
  if (c >= 0x1100 && (c <= 0x11ff || (c >= 0x2e80 && c <= 0xd7ff) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xff00 && c <= 0xff60) || c >= 0x1f000)) return 1000;
  return 600;
}

export interface Run { text: string; shift: -1 | 0 | 1 }
export const SUB_SCALE = 0.72;

/** Splits one line into normal, subscript (-1) and superscript (1) runs. */
export function parseMarkup(line: string, raw = false): Run[] {
  if (raw) return [{ text: line, shift: 0 }];
  const runs: Run[] = [];
  let buf = '';
  const flush = () => { if (buf) runs.push({ text: buf, shift: 0 }); buf = ''; };
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === '\\' && '_^\\'.includes(line[i + 1] ?? ' ')) { buf += line[++i]; continue; }
    if (c === '_' || c === '^') {
      const shift = c === '_' ? -1 : 1, rest = line.slice(i + 1);
      const group = /^\{([^{}]*)\}/.exec(rest);
      // Without braces: x_d and t_ack are subscripts, motor_speed is a plain name.
      const before = /[\p{L}\p{N}]+$/u.exec(buf)?.[0] ?? '';
      const bare = shift < 0
        ? ([...before].length === 1 && /\p{L}/u.test(before) ? /^[\p{L}\p{N}]+/u.exec(rest) : null)
        : (/[\p{L}\p{N})\]]$/u.test(buf) ? /^[-+−]?(?:\p{N}+|\p{L})/u.exec(rest) : null);
      const m = group ?? bare;
      if (m) {
        flush();
        runs.push({ text: group ? group[1]! : m[0], shift });
        i += m[0].length;
        continue;
      }
    }
    buf += c;
  }
  flush();
  return runs;
}

export function measure(text: string, size: number, bold = false, raw = false): { w: number; h: number; lines: Run[][] } {
  const lines = text.split('\n').map((l) => parseMarkup(l, raw));
  let w = 0;
  for (const l of lines) {
    let lw = 0;
    for (const r of l) for (const ch of r.text) lw += (charWidth(ch) / 1000) * size * (r.shift ? SUB_SCALE : 1);
    w = Math.max(w, lw);
  }
  return { w: w * (bold ? 1.07 : 1), h: lines.length * size * 1.25, lines };
}

/** Plain text without markup, for titles read by screen readers. */
export const plain = (text: string) => text.split('\n').map((l) => parseMarkup(l).map((r) => r.text).join('')).join(' ');
