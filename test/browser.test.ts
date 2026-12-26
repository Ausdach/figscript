/** Real-browser tests. Set CHROME_PATH if Chrome is not in a usual place; without a browser they are skipped. */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { type Browser, chromium, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const chrome = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => p && existsSync(p));
const js = readFileSync('dist/figscript.min.js', 'utf8'), FIG = 'axes x = 0..10, y = 0..10\nplot x "line"\nplot 5 "flat"';

describe.skipIf(!chrome)('in a browser', () => {
  let browser: Browser, page: Page;
  const errors: string[] = [];
  beforeAll(async () => { browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox', '--disable-features=IsolateSandboxedIframes'] }); mkdirSync('out', { recursive: true }); }, 60_000);
  afterAll(() => browser?.close());
  const open = async (html = '') => { page = await browser.newPage({ viewport: { width: 1000, height: 800 } }); errors.length = 0; page.on('pageerror', (e) => errors.push(e.message)); await page.setContent(html); };

  it('draws blocks on a page like Mermaid does', async () => {
    await open(`<pre class="figscript">${FIG}</pre><pre><code class="language-figscript">${FIG}</code></pre><script type="text/figscript">${FIG}</script><pre class="figscript">plto</pre><script>${js}</script>`);
    expect(await page.locator('.figscript-figure svg').count()).toBe(3);
    expect(await page.locator('.figscript-error').textContent()).toContain('did you mean "plot"');
    expect(await page.evaluate('figscript.run()')).toBe(0);
    expect(await page.evaluate(`document.body.insertAdjacentHTML('beforeend', '<pre class="figscript">canvas\\ncircle (0,0) r=1</pre>'), figscript.run()`)).toBe(1);
    expect(errors).toEqual([]);
  });
  it('does not start by itself with data-manual', async () => { await open(`<pre class="figscript">${FIG}</pre><script data-manual>${js}</script>`); expect(await page.locator('svg').count()).toBe(0); });
  it('shows values on hover and removes them again', async () => {
    await open(`<pre class="figscript">${FIG}</pre><script>${js}</script>`);
    const box = (await page.locator('svg').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const t = await page.locator('.fs-hover text').allTextContents();
    expect(t[0]).toMatch(/^x = [45]\./); expect(t[1]).toBe(`line: ${t[0]!.slice(4)}`); expect(t[2]).toBe('flat: 5');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height + 50);
    expect(await page.locator('.fs-hover text').count()).toBe(0);
  });
  it('keeps every text inside the picture, for all examples', async () => {
    await open(`<script data-manual>${js}</script><div id="t"></div>`);
    const { readdirSync } = await import('node:fs');
    for (const f of readdirSync('examples')) {
      const out = await page.evaluate(([s]) => {
        const t = document.getElementById('t')!;
        (window as unknown as { figscript: { draw(e: Element, s: string): boolean } }).figscript.draw(t, s!);
        const b = t.querySelector('svg')!.getBoundingClientRect();
        return [...t.querySelectorAll('text')].filter((e) => { const r = e.getBoundingClientRect(); return r.left < b.left - 1 || r.right > b.right + 1 || r.top < b.top - 1 || r.bottom > b.bottom + 1; }).map((e) => e.textContent);
      }, [readFileSync(`examples/${f}`, 'utf8')]);
      expect(out, f).toEqual([]);
    }
  });

  describe('live editor', () => {
    let server: ChildProcess, url = '';
    beforeAll(async () => { server = spawn(process.execPath, ['dist/cli.mjs', 'serve', '--port', '0']); url = await new Promise((r) => server.stdout!.on('data', (d) => r(/http\S+/.exec(String(d))![0]))); });
    afterAll(() => { server.kill(); });
    it('updates while typing, keeps the last good figure, loads examples and saves', async () => {
      await open(); await page.goto(url);
      expect(await page.locator('#out svg').count()).toBe(1);
      await page.fill('#code', `${FIG}\ntext (2, 8) "typed"`);
      await page.locator('#out text', { hasText: 'typed' }).waitFor();
      await page.fill('#code', `${FIG}\nplto`);
      await page.locator('#issues', { hasText: 'Line 4' }).waitFor();
      expect(await page.locator('#out svg').count()).toBe(1);
      await page.selectOption('#example', 'handshake');
      await page.locator('#out text', { hasText: 'latency' }).waitFor();
      const [d] = await Promise.all([page.waitForEvent('download'), page.click('#save')]);
      expect(d.suggestedFilename()).toBe('figure.svg');
      await page.screenshot({ path: 'out/editor.png' });
      expect(errors).toEqual([]);
    });
  });

  describe('chat view (MCP App)', () => {
    let host = '', view = '';
    beforeAll(async () => {
      host = (await build({ entryPoints: ['test/host.ts'], bundle: true, write: false, format: 'iife', platform: 'browser', logLevel: 'silent' })).outputFiles[0]!.text;
      const { Client } = await import('@modelcontextprotocol/client');
      const { StdioClientTransport } = await import('@modelcontextprotocol/client/stdio');
      const c = new Client({ name: 't', version: '1' });
      await c.connect(new StdioClientTransport({ command: process.execPath, args: ['dist/mcp.mjs'] }));
      view = ((await c.readResource({ uri: 'ui://figscript/view.html' })).contents[0] as { text: string }).text;
      await c.close();
    });
    const start = async (o: object) => { await open('<body style="margin:0"></body>'); await page.addScriptTag({ content: host }); await page.evaluate(([v, a]) => (window as unknown as { start(v: unknown, a: unknown): Promise<void> }).start(v, a), [view, o] as const); return page.frameLocator('iframe'); };
    const finish = () => page.evaluate('finish()');

    it('draws while the text arrives, then shows the final figure and its buttons', async () => {
      const figure = readFileSync('examples/dq-frame.fig', 'utf8');
      const f = await start({ theme: 'light', partial: [figure.slice(0, 30), figure.slice(0, 220)], figure });
      await f.locator('text', { hasText: 'Axis 1' }).waitFor();
      expect(await f.locator('#bar').isVisible()).toBe(false);
      expect(await f.locator('#issues').textContent()).toBe('');
      await finish();
      await f.locator('text', { hasText: 'spins' }).waitFor();
      await f.locator('#svg').waitFor();
      await f.locator('#save').click();
      await page.waitForFunction('log.downloads.length === 1');
      expect(await page.evaluate('JSON.stringify(log.downloads[0])')).toContain('<svg');
      await page.waitForFunction('log.sizes.at(-1) > 500');
      await page.screenshot({ path: 'out/chat-light.png' });
      expect(errors).toEqual([]);
    });
    it('follows the theme of the chat', async () => {
      const f = await start({ theme: 'dark', figure: FIG }); await finish();
      await f.locator('svg').waitFor();
      expect(await f.locator('path[stroke="#338ced"]').count()).toBeGreaterThan(0);
      await page.evaluate('theme("light")');
      await f.locator('path[stroke="#257de0"]').first().waitFor({ state: 'attached' });
    });
    it('shows mistakes instead of an empty frame', async () => {
      const f = await start({ theme: 'light', figure: 'axes x = 0..1\nplto x' }); await finish();
      await f.locator('#issues', { hasText: 'Line 2' }).waitFor();
      expect(await f.locator('svg').count()).toBe(0);
    });
  });
});
