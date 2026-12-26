/** A minimal chat host for the browser test: loads the view in a sandboxed frame and talks MCP Apps to it. */
import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge';

async function start(html: string, o: { theme: 'light' | 'dark'; partial?: string[]; figure: string }) {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.style.cssText = 'width:860px;height:300px;border:0';
  document.body.append(frame);
  const log: { sizes: number[]; downloads: unknown[] } = { sizes: [], downloads: [] };
  const bridge = new AppBridge(null, { name: 'test-host', version: '1' }, { downloadFile: {} }, { hostContext: { theme: o.theme } });
  bridge.onsizechange = ({ height }) => { if (height) { log.sizes.push(height); frame.style.height = `${height}px`; } };
  bridge.ondownloadfile = async (p) => { log.downloads.push(p); return {}; };
  const ready = new Promise<void>((r) => { bridge.oninitialized = () => r(); });
  await bridge.connect(new PostMessageTransport(frame.contentWindow!, frame.contentWindow!));
  frame.srcdoc = html;
  await ready;
  for (const p of o.partial ?? []) await bridge.sendToolInputPartial({ arguments: { figure: p } });
  Object.assign(window, { log, finish: () => bridge.sendToolInput({ arguments: { figure: o.figure } }), theme: (theme: 'light' | 'dark') => bridge.setHostContext({ theme }) });
}
Object.assign(window, { start });
