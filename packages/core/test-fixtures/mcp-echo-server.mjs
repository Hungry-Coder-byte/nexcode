// Minimal real MCP stdio server used by the MCP client integration test.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const server = new Server({ name: 'echo', version: '1.0.0' }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, () => ({
  tools: [
    {
      name: 'reverse',
      description: 'Reverses a string',
      inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    },
    {
      name: 'fail',
      description: 'Always fails',
      inputSchema: { type: 'object', properties: {} },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, (req) => {
  if (req.params.name === 'reverse') {
    const text = String(req.params.arguments?.text ?? '');
    return { content: [{ type: 'text', text: [...text].reverse().join('') }] };
  }
  return { content: [{ type: 'text', text: 'boom' }], isError: true };
});

await server.connect(new StdioServerTransport());
