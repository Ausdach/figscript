// Renders every example to out/*.svg and out/*.png (PNG needs rsvg-convert).
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { render } from '../dist/figscript.mjs';
const theme = process.argv[2] ?? 'light';
mkdirSync('out', { recursive: true });
for (const f of readdirSync('examples').filter((f) => f.endsWith('.fig'))) {
  const n = `out/${f.slice(0, -4)}-${theme}`;
  try { writeFileSync(`${n}.svg`, render(readFileSync(`examples/${f}`, 'utf8'), { theme })); } catch (e) { console.log(f, '\n' + e.message); continue; }
  execFileSync('rsvg-convert', ['-o', `${n}.png`, `${n}.svg`]);
}
