import type { BrowserSession } from '../browser.js';
import type { ToolDefinition } from '@nexcode/shared';
import { z } from 'zod';
import type { Workspace } from '../workspace.js';
import type { ProcessManager } from './process-manager.js';

/**
 * Permission category of a tool:
 * - read: inspects the workspace (always allowed inside it)
 * - edit: modifies files (allowed in auto-edit and full-auto)
 * - execute: runs commands / external tools (allowed in full-auto only)
 * - network: fetches from the internet (allowed in full-auto only)
 * - meta: agent bookkeeping such as the todo list (always allowed)
 */
export type ToolKind = 'read' | 'edit' | 'execute' | 'network' | 'meta';

export interface TodoItem {
  id: string;
  content: string;
  status: 'pending' | 'in_progress' | 'completed';
}

export type ToolDisplay =
  | {
      kind: 'diff';
      path: string;
      diff: string;
      created: boolean;
      additions: number;
      deletions: number;
    }
  | { kind: 'todos'; todos: TodoItem[] }
  | {
      kind: 'shell';
      command: string;
      exitCode: number | null;
      background: boolean;
      processId?: string;
    }
  | { kind: 'text' };

export interface ToolExecutionResult {
  /** Text returned to the model. */
  content: string;
  isError?: boolean;
  /** Structured data for UIs (never sent to the model). */
  display?: ToolDisplay;
}

export interface ToolContext {
  workspace: Workspace;
  signal: AbortSignal;
  /** Receives incremental output (e.g. shell stdout/stderr) for live display. */
  onOutput?: ((chunk: string) => void) | undefined;
  /** Called with an absolute path before a file is created, modified or deleted. */
  beforeFileChange?: ((absPath: string) => Promise<void>) | undefined;
  processes: ProcessManager;
  todos: { get(): TodoItem[]; set(todos: TodoItem[]): void };
  shellTimeoutMs: number;
  /**
   * Runs a sub-agent with its own context on `prompt` and resolves with its final report.
   * `onProgress` receives one line per step. Undefined inside sub-agents (no nesting).
   */
  /** The session's headless browser (launched on first use). */
  browser?: BrowserSession | undefined;
  subAgent?:
    | ((
        input: { prompt: string; mode: 'research' | 'general' },
        signal: AbortSignal,
        onProgress: (line: string) => void,
      ) => Promise<string>)
    | undefined;
}

export interface Tool<I = Record<string, unknown>> {
  name: string;
  description: string;
  kind: ToolKind;
  schema: z.ZodType<I>;
  /** One-line human description of a call, for permission prompts and UIs. */
  describe(input: I): string;
  /** Subject matched by permission rules: the command for shell, the path for file tools. */
  ruleSubject?(input: I): string | undefined;
  execute(input: I, ctx: ToolContext): Promise<ToolExecutionResult>;
  /** Overrides the JSON schema sent to providers (used by MCP tools). */
  jsonSchema?: ToolDefinition['inputSchema'];
}

// Tools are stored heterogeneously; each one validates its own input with `schema` before use.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- erased generic for registries
export type AnyTool = Tool<any>;

export function defineTool<I>(tool: Tool<I>): Tool<I> {
  return tool;
}

/** Converts a tool to the provider-facing definition (JSON Schema from zod). */
export function toToolDefinition(tool: AnyTool): ToolDefinition {
  if (tool.jsonSchema) {
    return { name: tool.name, description: tool.description, inputSchema: tool.jsonSchema };
  }
  const schema = z.toJSONSchema(tool.schema, { io: 'input', unrepresentable: 'any' }) as Record<
    string,
    unknown
  >;
  delete schema.$schema;
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: { ...schema, type: 'object' },
  };
}

export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolError';
  }
}
