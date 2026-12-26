import { createMcpHandler } from '@modelcontextprotocol/server';
import { FigError, render, type RenderOptions } from '../core/index.js';
import { createMcpServer } from './mcp-server.js';
import PLAYGROUND from './playground.html';
import BROWSER_JS from 'virtual:browser';

const MAX_BODY = 200_000;
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, HEAD, POST, DELETE, OPTIONS',
  'access-control-allow-headers': 'content-type, accept, mcp-session-id, mcp-protocol-version',
  'access-control-expose-headers': 'mcp-session-id, mcp-protocol-version',
};

const mcpHandler = createMcpHandler(() => createMcpServer());

function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

interface CfCtx { waitUntil(p: Promise<unknown>): void; }

function defaultCache(): Cache | undefined {
  const c = (globalThis as { caches?: { default?: Cache } }).caches;
  return c?.default;
}

/** Cloudflare Worker handler: GET / · POST/GET /svg · /mcp (Streamable HTTP MCP) · /figscript.min.js · /health */
export async function handleRequest(request: Request, _env?: unknown, ctx?: CfCtx): Promise<Response> {
  const send = (status: number, type: string, body: string, extra: Record<string, string> = {}) =>
    new Response(request.method === 'HEAD' ? null : body, {
      status,
      headers: {
        'content-type': `${type}; charset=utf-8`,
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-cache',
        ...extra,
      },
    });

  let url: URL;
  try { url = new URL(request.url); } catch { return send(400, 'text/plain', 'Bad address'); }

  if (url.pathname === '/mcp') {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...CORS, 'access-control-max-age': '86400' } });
    }
    return withCors(await mcpHandler.fetch(request));
  }

  const get = request.method === 'GET' || request.method === 'HEAD';
  const cache = request.method === 'GET' ? defaultCache() : undefined;
  const cacheKey = cache ? new Request(url.toString(), { method: 'GET' }) : undefined;
  if (cache && cacheKey && (url.pathname === '/svg' || url.pathname === '/' || url.pathname === '/figscript.min.js')) {
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
  }

  const maybeCache = (res: Response) => {
    if (cache && cacheKey && res.status === 200) {
      const p = cache.put(cacheKey, res.clone());
      if (ctx) ctx.waitUntil(p);
    }
    return res;
  };

  const draw = (code: string, cacheControl: string) => {
    const o: RenderOptions = {}, theme = url.searchParams.get('theme'), bg = url.searchParams.get('background');
    if (theme === 'light' || theme === 'dark') o.theme = theme;
    if (bg && /^(transparent|#[0-9a-f]{3,8})$/i.test(bg)) o.background = bg;
    try {
      return maybeCache(send(200, 'image/svg+xml', render(code, o), {
        'cache-control': cacheControl,
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
        ...CORS,
      }));
    } catch (e) {
      if (e instanceof FigError) return send(422, 'application/json', JSON.stringify({ issues: e.issues }), CORS);
      console.error(e);
      return send(500, 'text/plain', 'Internal error', CORS);
    }
  };

  if (url.pathname === '/svg' && request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...CORS, 'access-control-max-age': '86400' } });
  }
  if (url.pathname === '/svg' && request.method === 'POST') {
    const len = Number(request.headers.get('content-length') ?? 0);
    if (len > MAX_BODY) return send(413, 'text/plain', `The figure text is longer than ${MAX_BODY} bytes`, CORS);
    const buf = new Uint8Array(await request.arrayBuffer());
    if (buf.byteLength > MAX_BODY) return send(413, 'text/plain', `The figure text is longer than ${MAX_BODY} bytes`, CORS);
    return draw(new TextDecoder().decode(buf), 'no-cache');
  }
  if (url.pathname === '/svg' && get) {
    const code = url.searchParams.get('code');
    if (code === null) return send(400, 'text/plain', 'Add the figure text as ?code=..., or send it with POST', CORS);
    if (code.length > MAX_BODY) return send(413, 'text/plain', `The figure text is longer than ${MAX_BODY} bytes`, CORS);
    return draw(code, 'public, max-age=86400');
  }
  if (url.pathname === '/' && get) return maybeCache(send(200, 'text/html', PLAYGROUND, { 'cache-control': 'public, max-age=300' }));
  if (url.pathname === '/figscript.min.js' && get) return maybeCache(send(200, 'text/javascript', BROWSER_JS, { 'cache-control': 'public, max-age=3600' }));
  if (url.pathname === '/health' && get) return send(200, 'text/plain', 'ok');
  if (['/', '/svg', '/mcp', '/figscript.min.js', '/health'].includes(url.pathname)) return send(405, 'text/plain', 'Method not allowed');
  return send(404, 'text/plain', 'Not found');
}

export default { fetch: handleRequest };
