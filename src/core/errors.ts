export interface Issue {
  line: number;
  column: number;
  message: string;
  hint?: string;
}

/** Raised while reading one statement. Collected into a FigError at the end. */
export class StatementError extends Error {
  constructor(message: string, readonly column = 0, readonly hint?: string) {
    super(message);
  }
}

export function formatIssue(i: Issue): string {
  return `Line ${i.line}${i.column ? `:${i.column}` : ''}: ${i.message}${i.hint ? ` (${i.hint})` : ''}`;
}

/** Thrown by render(); `issues` lists every problem found, not only the first. */
export class FigError extends Error {
  constructor(readonly issues: Issue[]) {
    super(issues.map(formatIssue).join('\n'));
    this.name = 'FigError';
  }
}

/** Closest candidate by edit distance, or undefined when nothing is near. */
export function suggest(word: string, candidates: Iterable<string>): string | undefined {
  if (word.length < 2) return undefined;
  let best: string | undefined;
  let bestD = (word.length < 4 ? 1 : word.length < 9 ? 2 : 3) + 1;
  for (const c of candidates) {
    const d = distance(word.toLowerCase(), c.toLowerCase());
    if (d < bestD) { bestD = d; best = c; }
  }
  return best;
}

function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 4) return 99;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length]!;
}
