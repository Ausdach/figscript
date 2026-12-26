import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { FigError, renderDetailed } from '../core/index.js';
import SYNTAX from '../../docs/syntax.md';
import QUICK from './quick.md';
import VIEW from 'virtual:view';

declare const VERSION: string;
export const VIEW_URI = 'ui://figscript/view.html';

export function createMcpServer(): McpServer {
  const server = new McpServer({ name: 'figscript', version: VERSION });
  registerAppTool(server, 'render_figure', {
    title: 'Render figure',
    description: QUICK,
    inputSchema: z.object({ figure: z.string().min(1).describe('The figure as figscript text, one command per line') }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: VIEW_URI } },
  }, async ({ figure }: { figure: string }) => {
    try {
      const r = renderDetailed(figure);
      return { content: [{ type: 'text' as const, text: `The figure was drawn without mistakes (${r.width}x${r.height}) and is shown to the user. Do not repeat its text.` }] };
    } catch (e) {
      if (!(e instanceof FigError)) throw e;
      return { isError: true, content: [{ type: 'text' as const, text: `The figure was not drawn. Fix these lines and call render_figure again:\n${e.message}\nCall figure_syntax for the full reference.` }] };
    }
  });
  server.registerTool('figure_syntax', {
    title: 'Figure syntax',
    description: 'Returns the complete figscript language reference. Use it when render_figure reports a mistake you cannot fix, or for a feature its description does not cover.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => ({ content: [{ type: 'text' as const, text: SYNTAX }] }));
  registerAppResource(server, 'Figure view', VIEW_URI, { mimeType: RESOURCE_MIME_TYPE }, async () => ({
    contents: [{ uri: VIEW_URI, mimeType: RESOURCE_MIME_TYPE, text: VIEW, _meta: { ui: { prefersBorder: false, permissions: { clipboardWrite: {} } } } }],
  }));
  return server;
}
