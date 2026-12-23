import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

const server = new McpServer({ name: 'clock', version: '1.0.0' });
server.registerTool('utc_now', { description: '返回当前 UTC 时间，无需参数' }, async () => ({
  content: [{ type: 'text', text: new Date().toISOString() }],
}));
await server.connect(new StdioServerTransport());
