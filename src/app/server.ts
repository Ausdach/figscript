import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { FigError, render, type RenderOptions } from '../core/index.js';
import PLAYGROUND from './playground.html';
import BROWSER_JS from 'virtual:browser';

const MAX_BODY = 200_000;

/** GET / live editor · POST /svg figure text · GET /svg?code=... · GET /figscript.min.js · GET /health */
export function handler(req: IncomingMessage, res: ServerResponse): void {
  const send = (status: number, type: string, body: string, extra: Record<string, string> = {}) => {
    res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache', ...extra });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  let url: URL;
  try { url = new URL(req.url ?? '/', 'http://localhost'); } catch { send(400, 'text/plain', 'Bad address'); return; }
  const draw = (code: string) => {
    const o: RenderOptions = {}, theme = url.searchParams.get('theme'), bg = url.searchParams.get('background');
    if (theme === 'light' || theme === 'dark') o.theme = theme;
    if (bg && /^(transparent|#[0-9a-f]{3,8})$/i.test(bg)) o.background = bg;
    try {
      send(200, 'image/svg+xml', render(code, o), { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", 'access-control-allow-origin': '*' });
    } catch (e) {
      if (e instanceof FigError) send(422, 'application/json', JSON.stringify({ issues: e.issues }), { 'access-control-allow-origin': '*' });
      else { console.error(e); send(500, 'text/plain', 'Internal error'); }
    }
  };
  const get = req.method === 'GET' || req.method === 'HEAD';
  if (url.pathname === '/svg' && req.method === 'POST') {
    const chunks: Buffer[] = [];
    let size = 0, over = false;
    req.on('data', (c: Buffer) => {
      if (over) return;
      size += c.length;
      if (size > MAX_BODY) { over = true; chunks.length = 0; send(413, 'text/plain', `The figure text is longer than ${MAX_BODY} bytes`, { connection: 'close' }); } else chunks.push(c);
    });
    req.on('end', () => { if (!over) draw(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', () => res.destroy());
  } else if (url.pathname === '/svg' && get) {
    const code = url.searchParams.get('code');
    if (code === null) send(400, 'text/plain', 'Add the figure text as ?code=..., or send it with POST'); else draw(code);
  } else if (url.pathname === '/' && get) send(200, 'text/html', PLAYGROUND);
  else if (url.pathname === '/figscript.min.js' && get) send(200, 'text/javascript', BROWSER_JS);
  else if (url.pathname === '/health' && get) send(200, 'text/plain', 'ok');
  else if (['/', '/svg', '/figscript.min.js', '/health'].includes(url.pathname)) send(405, 'text/plain', 'Method not allowed');
  else send(404, 'text/plain', 'Not found');
}

export function startServer({ port = 8375, host = '127.0.0.1' } = {}): Promise<{ server: Server; url: string }> {
  const server = createServer(handler);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve({ server, url: `http://${host.includes(':') ? `[${host}]` : host}:${(server.address() as AddressInfo).port}/` }));
  });
}
