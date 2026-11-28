import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import {
  getDefaultEnvironment,
  StdioClientTransport,
} from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { errorMessage, truncateMiddle, type JsonSchemaObject } from '@nexcode/shared';
import { z } from 'zod';
import type { McpServerConfig } from './settings.js';
import { MAX_TOOL_OUTPUT_CHARS } from './tools/fs-tools.js';
import type { AnyTool, Tool } from './tools/types.js';

const CLIENT_INFO = { name: 'nexcode', version: '0.1.0' };

export interface McpServerStatus {
  name: string;
  config: McpServerConfig;
  state: 'connecting' | 'connected' | 'error' | 'disabled';
  error?: string;
  tools: { name: string; description: string }[];
}

interface Connection {
  client: Client;
  transport: Transport;
  tools: AnyTool[];
}

/** Sanitizes names into the provider-safe charset [a-zA-Z0-9_-]. */
function safe(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, '_');
}

export function mcpToolName(server: string, tool: string): string {
  return `mcp__${safe(server)}__${safe(tool)}`.slice(0, 64);
}

function createTransport(config: McpServerConfig): Transport {
  if (config.type === 'stdio') {
    return new StdioClientTransport({
      command: config.command,
      args: config.args,
      env: { ...getDefaultEnvironment(), ...config.env },
      ...(config.cwd ? { cwd: config.cwd } : {}),
      stderr: 'pipe',
    });
  }
  return new StreamableHTTPClientTransport(new URL(config.url), {
    requestInit: { headers: config.headers },
  });
}

interface McpContent {
  type: string;
  text?: string;
  mimeType?: string;
  resource?: { uri?: string; text?: string };
}

function contentToText(content: McpContent[]): string {
  return content
    .map((c) => {
      if (c.type === 'text') return c.text ?? '';
      if (c.type === 'resource') return c.resource?.text ?? `[resource ${c.resource?.uri ?? ''}]`;
      return `[${c.type}${c.mimeType ? ` ${c.mimeType}` : ''} content]`;
    })
    .join('\n');
}

function wrapTool(
  server: string,
  client: Client,
  def: { name: string; description?: string; inputSchema: Record<string, unknown> },
): AnyTool {
  const tool: Tool = {
    name: mcpToolName(server, def.name),
    description: `[MCP: ${server}] ${def.description ?? def.name}`,
    // MCP tools can do anything, so they go through the same approval path as commands.
    kind: 'execute',
    schema: z.record(z.string(), z.unknown()),
    jsonSchema: { ...def.inputSchema, type: 'object' } satisfies JsonSchemaObject,
    describe: (input) => `${server} → ${def.name} ${truncateMiddle(JSON.stringify(input), 200)}`,
    ruleSubject: () => def.name,
    async execute(input, ctx) {
      const res = await client.callTool({ name: def.name, arguments: input }, undefined, {
        signal: ctx.signal,
        timeout: 10 * 60_000,
      });
      const content = Array.isArray(res.content) ? (res.content as McpContent[]) : [];
      const text =
        contentToText(content) ||
        (res.structuredContent ? JSON.stringify(res.structuredContent) : '(no output)');
      return {
        content: truncateMiddle(text, MAX_TOOL_OUTPUT_CHARS),
        isError: res.isError === true,
      };
    },
  };
  return tool;
}

async function connect(
  name: string,
  config: McpServerConfig,
  timeoutMs: number,
): Promise<Connection> {
  const client = new Client(CLIENT_INFO, { capabilities: {} });
  const transport = createTransport(config);
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(
      () => reject(new Error(`Timed out connecting after ${String(timeoutMs)} ms`)),
      timeoutMs,
    ).unref(),
  );
  await Promise.race([client.connect(transport), timeout]);
  const listed = await client.listTools();
  return {
    client,
    transport,
    tools: listed.tools.map((t) =>
      wrapTool(name, client, {
        name: t.name,
        ...(t.description ? { description: t.description } : {}),
        inputSchema: t.inputSchema,
      }),
    ),
  };
}

/** Connects to configured MCP servers and exposes their tools to the agent. */
export class McpManager {
  private readonly connections = new Map<string, Connection>();
  private readonly statuses = new Map<string, McpServerStatus>();

  constructor(private readonly timeoutMs = 20_000) {}

  async start(servers: Record<string, McpServerConfig>): Promise<McpServerStatus[]> {
    await Promise.all(
      Object.entries(servers).map(async ([name, config]) => {
        if (!config.enabled) {
          this.statuses.set(name, { name, config, state: 'disabled', tools: [] });
          return;
        }
        this.statuses.set(name, { name, config, state: 'connecting', tools: [] });
        try {
          const conn = await connect(name, config, this.timeoutMs);
          this.connections.set(name, conn);
          this.statuses.set(name, {
            name,
            config,
            state: 'connected',
            tools: conn.tools.map((t) => ({ name: t.name, description: t.description })),
          });
        } catch (err) {
          this.statuses.set(name, {
            name,
            config,
            state: 'error',
            error: errorMessage(err),
            tools: [],
          });
        }
      }),
    );
    return this.status();
  }

  status(): McpServerStatus[] {
    return [...this.statuses.values()];
  }

  tools(): AnyTool[] {
    return [...this.connections.values()].flatMap((c) => c.tools);
  }

  async stop(): Promise<void> {
    await Promise.all(
      [...this.connections.values()].map((c) => c.client.close().catch(() => undefined)),
    );
    this.connections.clear();
  }

  /** Connects once to check a server configuration and returns its tool list. */
  static async test(
    name: string,
    config: McpServerConfig,
    timeoutMs = 20_000,
  ): Promise<{ ok: true; tools: string[] } | { ok: false; error: string }> {
    try {
      const conn = await connect(name, config, timeoutMs);
      const tools = conn.tools.map((t) => t.name);
      await conn.client.close();
      return { ok: true, tools };
    } catch (err) {
      return { ok: false, error: errorMessage(err) };
    }
  }
}
