import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { createMcpServer } from './mcp-server.js';

export { createMcpServer as createServer };

// Standard output carries the protocol, so messages go to standard error.
createMcpServer().connect(new StdioServerTransport()).catch((e: unknown) => { console.error(e); process.exit(1); });
