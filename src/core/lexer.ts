import { StatementError } from './errors.js';

export type TokenKind = 'num' | 'str' | 'id' | 'op' | 'color' | 'eof';
export interface Token {
  kind: TokenKind;
  text: string;
  num: number;
  /** 1-based column of the first character. */
  col: number;
  /** Offsets into the source line. */
  start: number;
  end: number;
}

const OPS = ['<->', '<~>', '->', '~>', '..', '==', '!=', '<=', '>=', '&&', '||',
  '+', '-', '*', '/', '%', '^', '(', ')', '[', ']', ',', '=', '<', '>', '?', ':', '!', '@', '±'];

const ID = /[\p{L}_][\p{L}\p{N}_]*/uy;
const NUM = /(?:\d+(?:\.(?!\.)\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
const COLOR = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\p{L}\p{N}_])/uy;

export function tokenize(line: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  const push = (kind: TokenKind, text: string, start: number, end: number, num = NaN) =>
    out.push({ kind, text, num, col: start + 1, start, end });
  const match = (re: RegExp) => { re.lastIndex = i; return re.exec(line)?.[0]; };

  while (i < line.length) {
    const c = line[i]!;
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && line[i + 1] === '/') break;
    if (c === '#') {
      // A color such as #ff8800, unless it opens the line; anything else is a comment.
      const m = out.length ? match(COLOR) : undefined;
      if (!m) break;
      push('color', m, i, i + m.length);
      i += m.length;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      while (j < line.length && line[j] !== '"') j += line[j] === '\\' ? 2 : 1;
      if (j >= line.length) throw new StatementError('This text has no closing quote', i + 1);
      push('str', line.slice(i + 1, j), i, j + 1);
      i = j + 1;
      continue;
    }
    const n = match(NUM);
    if (n) {
      push('num', n, i, i + n.length, Number(n));
      i += n.length;
      continue;
    }
    const id = match(ID);
    if (id) { push('id', id, i, i + id.length); i += id.length; continue; }
    const op = OPS.find((o) => line.startsWith(o, i));
    if (!op) throw new StatementError(`Unexpected character "${c}"`, i + 1, c === "'" ? 'use double quotes for text' : undefined);
    push('op', op, i, i + op.length);
    i += op.length;
  }
  push('eof', '', line.length, line.length);
  return out;
}

/** Reads tokens of one statement. */
export class Cursor {
  pos = 0;
  constructor(readonly tokens: Token[]) {}
  get cur(): Token { return this.tokens[this.pos]!; }
  peek(n = 1): Token { return this.tokens[Math.min(this.pos + n, this.tokens.length - 1)]!; }
  get done(): boolean { return this.cur.kind === 'eof'; }
  next(): Token { const t = this.cur; if (t.kind !== 'eof') this.pos++; return t; }
  is(text: string): boolean { return this.cur.text === text && (this.cur.kind === 'op' || this.cur.kind === 'id'); }
  accept(text: string): boolean { if (this.is(text)) { this.pos++; return true; } return false; }
  expect(text: string, why = ''): void {
    if (!this.accept(text)) this.fail(`Expected "${text}"${why ? ` ${why}` : ''}, found ${describe(this.cur)}`);
  }
  ident(what: string): string {
    if (this.cur.kind !== 'id') this.fail(`Expected ${what}, found ${describe(this.cur)}`);
    return this.next().text;
  }
  fail(message: string, hint?: string): never { throw new StatementError(message, this.cur.col, hint); }
}

export function describe(t: Token): string {
  if (t.kind === 'eof') return 'the end of the line';
  if (t.kind === 'str') return `the text "${t.text}"`;
  return `"${t.text}"`;
}
