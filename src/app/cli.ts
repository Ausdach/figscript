import { readFileSync, watchFile, writeFileSync } from 'node:fs';
import { FigError, formatIssue, render, type RenderOptions } from '../core/index.js';
import { startServer } from './server.js';

declare const VERSION: string;
const HELP = `figscript ${VERSION}: text to SVG figures

Usage:
  figscript <input.fig> [-o out.svg]   Draw a figure ("-" reads standard input)
  figscript check <file...>            List mistakes without drawing
  figscript serve [--port 8375]        Start the HTTP server with a live editor

Options:
  -o, --output <file>   Output file ("-" writes to standard output)
  -t, --theme <name>    light or dark
  -b, --background <c>  Hex color, or transparent
  -w, --watch           Draw again whenever the input changes
  --port <n>            Port for serve
  --host <name>         Address for serve (default 127.0.0.1, this computer only)
  -h, --help            Show this help
  -v, --version         Show the version`;

class Usage extends Error {}

function parse(argv: string[]) {
  const pos: string[] = [], o: Record<string, string | true> = {};
  const names: Record<string, string> = { '-o': 'output', '-t': 'theme', '-b': 'background', '-w': 'watch', '-h': 'help', '-v': 'version' };
  const withValue = new Set(['output', 'theme', 'background', 'port', 'host']), known = new Set([...withValue, 'watch', 'help', 'version']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '-' || !a.startsWith('-')) { pos.push(a); continue; }
    const [flag, inline] = a.split(/=(.*)/s) as [string, string?];
    const key = names[flag] ?? (flag.startsWith('--') ? flag.slice(2) : '');
    if (!known.has(key)) throw new Usage(`Unknown option ${flag}`);
    if (!withValue.has(key)) { o[key] = true; continue; }
    const v = inline ?? argv[++i];
    if (v === undefined) throw new Usage(`${flag} needs a value`);
    o[key] = v;
  }
  return { pos, o };
}

const read = (f: string) => readFileSync(f === '-' ? 0 : f, 'utf8');
const report = (f: string, e: FigError) => e.issues.forEach((i) => console.error(`${f === '-' ? 'stdin' : f}: ${formatIssue(i)}`));

export async function main(argv: string[]): Promise<number> {
  const { pos, o } = parse(argv);
  if (o.version) { console.log(VERSION); return 0; }
  if (o.help || !pos.length) { (o.help ? console.log : console.error)(HELP); return o.help ? 0 : 2; }
  if (pos[0] === 'serve') {
    const port = Number(o.port ?? 8375);
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Usage(`"${o.port}" is not a valid port`);
    const { url } = await startServer({ port, host: o.host as string | undefined });
    console.log(`figscript is running at ${url}`);
    return -1;
  }
  if (pos[0] === 'check') {
    if (pos.length < 2) throw new Usage('check needs at least one file');
    let bad = 0;
    for (const f of pos.slice(1)) {
      try { render(read(f)); console.log(`${f}: OK`); } catch (e) { if (!(e instanceof FigError)) throw e; report(f, e); bad++; }
    }
    return bad ? 1 : 0;
  }
  if (pos.length > 1) throw new Usage('Give one input file');
  const input = pos[0]!, out = (o.output as string | undefined) ?? (input === '-' ? '-' : `${input.replace(/\.[^./\\]+$/, '')}.svg`);
  if (out === input && out !== '-') throw new Usage('The output would overwrite the input');
  if (o.theme && o.theme !== 'light' && o.theme !== 'dark') throw new Usage('--theme is light or dark');
  if (o.background && !/^(transparent|#[0-9a-f]{3,8})$/i.test(String(o.background))) throw new Usage('--background is a hex color or transparent');
  const opts: RenderOptions = { theme: o.theme as 'light' | undefined, background: o.background as string | undefined };
  const once = (): number => {
    try {
      const svg = render(read(input), opts);
      if (out === '-') process.stdout.write(`${svg}\n`);
      else { writeFileSync(out, `${svg}\n`); console.error(`Wrote ${out}`); }
      return 0;
    } catch (e) { if (!(e instanceof FigError)) throw e; report(input, e); return 1; }
  };
  const code = once();
  if (!o.watch || input === '-') return code;
  watchFile(input, { interval: 300 }, () => { try { once(); } catch (e) { console.error(String(e)); } });
  return -1;
}

main(process.argv.slice(2)).then((c) => { if (c >= 0) process.exitCode = c; }, (e: NodeJS.ErrnoException) => {
  if (e instanceof Usage) console.error(`${e.message}\nRun "figscript --help" for the options.`);
  else if (e.code === 'ENOENT') console.error(`File not found: ${e.path}`);
  else console.error(e.message);
  process.exitCode = 2;
});
