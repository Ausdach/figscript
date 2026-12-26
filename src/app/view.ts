/** Runs inside the chat: draws the figure from the tool input. No network access needed. */
import { App, PostMessageTransport } from '@modelcontextprotocol/ext-apps';
import { FigError, render, renderDetailed } from '../core/index.js';
import { attachHover } from './hover.js';

declare const VERSION: string;
const $ = (id: string) => document.getElementById(id)!;
const app = new App({ name: 'figscript', version: VERSION });
let source = '', final = false, surface: string | undefined;
let theme: 'light' | 'dark' = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';

function draw(): void {
  if (!source.trim()) return;
  try {
    const r = renderDetailed(source, { theme, background: 'transparent', surface });
    $('fig').innerHTML = r.svg;
    attachHover($('fig').querySelector('svg')!, r.hover);
    $('issues').textContent = '';
    $('bar').hidden = !final;
  } catch (e) {
    if (!final) return; // The text is still arriving; keep what is on screen.
    $('fig').replaceChildren();
    $('bar').hidden = true;
    $('issues').textContent = e instanceof FigError ? `This figure has mistakes:\n${e.message}` : String(e);
  }
}
const read = (args: Record<string, unknown> | undefined) => (typeof args?.figure === 'string' ? args.figure : '');

function context(c: ReturnType<App['getHostContext']>): void {
  if (c?.theme) theme = c.theme;
  const bg = (c?.styles?.variables as Record<string, string | undefined> | undefined)?.['--color-background-primary'];
  if (bg) surface = bg;
  document.documentElement.dataset.theme = theme;
  draw();
}

app.ontoolinputpartial = (p) => {
  const text = read(p.arguments);
  source = text.slice(0, text.lastIndexOf('\n') + 1); // complete lines only
  draw();
};
app.ontoolinput = (p) => { source = read(p.arguments); final = true; draw(); };
app.onhostcontextchanged = context;
app.onteardown = async () => ({});

function status(text: string): void { $('status').textContent = text; setTimeout(() => { $('status').textContent = ''; }, 2000); }
async function copy(text: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); } catch {
    const t = document.createElement('textarea');
    t.value = text; document.body.append(t); t.select();
    const ok = document.execCommand('copy');
    t.remove();
    if (!ok) { status('Copying is blocked here'); return; }
  }
  status('Copied');
}
$('svg').addEventListener('click', () => void copy(render(source, { theme })));
$('text').addEventListener('click', () => void copy(source));
$('save').addEventListener('click', async () => {
  try {
    const r = await app.downloadFile({ contents: [{ type: 'resource', resource: { uri: 'file:///figure.svg', mimeType: 'image/svg+xml', text: render(source, { theme }) } }] });
    if (r.isError) status('Not saved');
  } catch { status('Saving is not supported here'); }
});

await app.connect(new PostMessageTransport(window.parent, window.parent));
$('save').hidden = !app.getHostCapabilities()?.downloadFile;
context(app.getHostContext());
