/** Tests the built files in dist/ the way a user runs them. Run "npm run build" first. */
import { execFile, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { wellFormed } from './xml.js';

const GOOD = 'axes x = 0..3\nplot sin(x) "wave"\n', BAD = 'axes x = 0..3\nplto x\nplot foo\n';
const cliPath = resolve('dist/cli.mjs'), dir = mkdtempSync(join(tmpdir(), 'figscript-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const cli = (args: string[], input?: string) => new Promise<{ code: number; out: string; err: string }>((done) => {
  const p = execFile(process.execPath, [cliPath, ...args], { cwd: dir }, (e, out, err) => done({ code: e ? Number(e.code) : 0, out, err }));
  p.stdin!.end(input ?? '');
});

describe('library builds', () => {
  it('work as ES module and as CommonJS', async () => {
    const esm = await import(resolve('dist/figscript.mjs')) as typeof import('../src/core/index.js');
    const cjs = createRequire(import.meta.url)(resolve('dist/figscript.cjs')) as typeof import('../src/core/index.js');
    expect(esm.render(GOOD)).toBe(cjs.render(GOOD));
    expect(esm.check(BAD)).toHaveLength(2);
  });
});

describe('command line', () => {
  it('draws a file next to its source', async () => {
    writeFileSync(join(dir, 'a.fig'), GOOD);
    expect((await cli(['a.fig'])).code).toBe(0);
    expect(wellFormed(readFileSync(join(dir, 'a.svg'), 'utf8').trim())).toBe(true);
  });
  it('reads standard input and applies options', async () => {
    const r = await cli(['-', '-t', 'dark', '--background=transparent'], GOOD);
    expect(r.code).toBe(0); expect(r.out).toMatch(/^<svg/); expect(r.out).toContain('#338ced');
  });
  it('writes to -o', async () => { writeFileSync(join(dir, 'b.fig'), GOOD); await cli(['b.fig', '-o', 'out b.svg']); expect(readFileSync(join(dir, 'out b.svg'), 'utf8')).toContain('</svg>'); });
  it('reports all mistakes with file and line, and writes nothing', async () => {
    writeFileSync(join(dir, 'c.fig'), BAD);
    const r = await cli(['c.fig']);
    expect(r.code).toBe(1); expect(r.err).toMatch(/c\.fig: Line 2:1/); expect(r.err).toMatch(/c\.fig: Line 3:6/);
    expect(() => readFileSync(join(dir, 'c.svg'))).toThrow();
  });
  it('checks several files', async () => { const r = await cli(['check', 'a.fig', 'c.fig']); expect(r.code).toBe(1); expect(r.out).toContain('a.fig: OK'); });
  it.each([[['--nope'], /Unknown option/], [['missing.fig'], /File not found/], [['a.svg', '-o', 'a.svg'], /overwrite/], [['a.fig', '-t', 'blue'], /light or dark/], [['a.fig', '-b', 'x"'], /hex color/], [['a.fig', '-o'], /needs a value/], [['serve', '--port', 'x'], /valid port/], [['check'], /at least one/], [[], /Usage/]] as [string[], RegExp][])('explains wrong use: %j', async (a, m) => {
    const r = await cli(a); expect(r.code).toBe(2); expect(r.err).toMatch(m); expect(r.err).not.toMatch(/ at .*\.mjs/);
  });
  it('shows help and version', async () => { expect((await cli(['--help'])).out).toContain('Usage'); expect((await cli(['-v'])).out.trim()).toBe(JSON.parse(readFileSync('package.json', 'utf8')).version); });
  it('draws again when a watched file changes', async () => {
    writeFileSync(join(dir, 'w.fig'), GOOD);
    const p = spawn(process.execPath, [cliPath, 'w.fig', '--watch'], { cwd: dir });
    let err = ''; p.stderr.on('data', (d) => { err += d; });
    const until = async (f: () => boolean) => { for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 100)); expect(f()).toBe(true); };
    try {
      await until(() => err.includes('Wrote'));
      writeFileSync(join(dir, 'w.fig'), BAD);
      await until(() => err.includes('Line 2'));
      writeFileSync(join(dir, 'w.fig'), GOOD.replace('wave', 'second'));
      await until(() => readFileSync(join(dir, 'w.svg'), 'utf8').includes('second'));
    } finally { p.kill(); }
  }, 30_000);
});

describe('HTTP server', () => {
  let base = '', stop = () => {};
  beforeAll(async () => {
    const p = spawn(process.execPath, [cliPath, 'serve', '--port', '0']);
    stop = () => p.kill();
    base = await new Promise((r) => p.stdout.on('data', (d) => r(/http\S+/.exec(String(d))![0])));
  });
  afterAll(() => stop());
  const post = (body: string, q = '') => fetch(`${base}svg${q}`, { method: 'POST', body });
  it('draws with POST and GET', async () => {
    const r = await post(GOOD, '?theme=dark&background=transparent'), t = await r.text();
    expect(r.status).toBe(200); expect(r.headers.get('content-type')).toContain('image/svg+xml'); expect(t).toContain('#338ced'); expect(wellFormed(t)).toBe(true);
    expect(await (await fetch(`${base}svg?code=${encodeURIComponent(GOOD)}`)).text()).toBe(await (await post(GOOD)).text());
  });
  it('returns mistakes as JSON', async () => { const r = await post(BAD); expect(r.status).toBe(422); expect((await r.json()).issues).toHaveLength(2); });
  it('ignores unsafe options', async () => expect(await (await post(GOOD, `?background=${encodeURIComponent('"><script>')}&theme=x`)).text()).not.toContain('<script'));
  it('answers other addresses correctly', async () => {
    for (const [path, status] of [['', 200], ['figscript.min.js', 200], ['health', 200], ['svg', 400], ['nope', 404], ['../../etc/passwd', 404]] as const) expect((await fetch(base + path)).status, path).toBe(status);
    expect((await fetch(base, { method: 'DELETE' })).status).toBe(405);
    expect(await (await fetch(base, { method: 'HEAD' })).text()).toBe('');
  });
  it('refuses very large input and keeps running', async () => {
    const status = await new Promise((r) => { const q = request(`${base}svg`, { method: 'POST' }, (s) => { r(s.statusCode); s.resume(); }); q.on('error', () => {}); q.end('x'.repeat(300_000)); });
    expect(status).toBe(413); expect((await post(GOOD)).status).toBe(200);
  });
  it('handles many requests at once', async () => expect((await Promise.all(Array.from({ length: 40 }, () => post(GOOD)))).every((r) => r.status === 200)).toBe(true));
});

describe('Cloudflare Worker', () => {
  const call = async (path: string, init?: RequestInit) => {
    const mod = await import(resolve('dist/worker.mjs')) as { default: { fetch(r: Request): Promise<Response> } };
    return mod.default.fetch(new Request(`https://figscript.example${path}`, init));
  };
  it('serves the playground, script, health, and SVG API', async () => {
    expect((await call('/')).status).toBe(200);
    expect((await call('/figscript.min.js')).status).toBe(200);
    expect(await (await call('/health')).text()).toBe('ok');
    expect((await call('/svg', { method: 'OPTIONS' })).status).toBe(204);
    const post = await call('/svg?theme=dark&background=transparent', { method: 'POST', body: GOOD });
    expect(post.status).toBe(200);
    expect(post.headers.get('content-type')).toContain('image/svg+xml');
    expect(wellFormed(await post.text())).toBe(true);
    const get = await call(`/svg?code=${encodeURIComponent(GOOD)}`);
    expect(get.status).toBe(200);
    expect(get.headers.get('cache-control')).toContain('max-age=');
  });
  it('returns proper errors for bad input, size limit, and unknown routes', async () => {
    const bad = await call('/svg', { method: 'POST', body: BAD });
    expect(bad.status).toBe(422);
    expect((await bad.json()).issues).toHaveLength(2);
    expect((await call('/svg', { method: 'POST', body: 'x'.repeat(250_000) })).status).toBe(413);
    expect((await call('/svg')).status).toBe(400);
    expect((await call('/', { method: 'DELETE' })).status).toBe(405);
    expect((await call('/nope')).status).toBe(404);
  });
  it('serves remote MCP over Streamable HTTP at /mcp', async () => {
    expect((await call('/mcp', { method: 'OPTIONS' })).status).toBe(204);
    const rpc = (body: object) => call('/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify(body),
    });
    const init = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
    expect(init.status).toBe(200);
    expect(init.headers.get('access-control-allow-origin')).toBe('*');
    const list = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    expect(list.status).toBe(200);
    const listText = await list.text();
    expect(listText).toContain('render_figure');
    expect(listText).toContain('figure_syntax');
    const draw = await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'render_figure', arguments: { figure: GOOD } } });
    expect(draw.status).toBe(200);
    expect(await draw.text()).toContain('drawn without mistakes');
  });
});

describe('MCP server for Copilot', () => {
  const client = new Client({ name: 'test', version: '1' });
  beforeAll(() => client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve('dist/mcp.mjs')], cwd: dir })));
  afterAll(() => client.close());
  const text = (r: Awaited<ReturnType<typeof client.callTool>>) => (r.content as { text: string }[])[0]!.text;
  it('offers both tools and links the view', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['figure_syntax', 'render_figure']);
    const t = tools.find((x) => x.name === 'render_figure')!;
    expect((t._meta as { ui: { resourceUri: string } }).ui.resourceUri).toBe('ui://figscript/view.html');
    expect(t.inputSchema.required).toEqual(['figure']);
    expect(t.annotations?.readOnlyHint).toBe(true);
  });
  it('serves a view that needs no network', async () => {
    const c = (await client.readResource({ uri: 'ui://figscript/view.html' })).contents[0] as { mimeType: string; text: string };
    expect(c.mimeType).toBe('text/html;profile=mcp-app');
    expect(c.text).not.toMatch(/<(script|link)[^>]+(src|href)=/);
    expect(c.text.match(/<\/script>/g)).toHaveLength(1);
  });
  it('confirms good figures and explains bad ones', async () => {
    const good = await client.callTool({ name: 'render_figure', arguments: { figure: GOOD } });
    expect(good.isError).toBeFalsy(); expect(text(good)).toContain('drawn without mistakes');
    const bad = await client.callTool({ name: 'render_figure', arguments: { figure: BAD } });
    expect(bad.isError).toBe(true); expect(text(bad)).toMatch(/Line 2:1.*did you mean "plot"/); expect(text(bad)).toContain('Line 3');
  });
  it('returns the language reference', async () => expect(text(await client.callTool({ name: 'figure_syntax', arguments: {} }))).toBe(readFileSync('docs/syntax.md', 'utf8')));
  it('refuses missing input and keeps running', async () => {
    const r = await client.callTool({ name: 'render_figure', arguments: {} }).catch((e: Error) => ({ isError: true, content: [{ type: 'text', text: e.message }] }));
    expect(r.isError).toBe(true); expect((await client.listTools()).tools).toHaveLength(2);
  });
});
