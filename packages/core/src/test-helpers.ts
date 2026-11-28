/* Shared helpers for core tests (not exported from the package). */
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { LLMProvider, StreamEvent, ChatRequest } from '@nexcode/providers';
import { z } from 'zod';
import { ProcessManager } from './tools/process-manager.js';
import type { TodoItem, ToolContext } from './tools/types.js';
import { createWorkspace, type Workspace } from './workspace.js';

export async function tempDir(
  prefix = 'nexcode-test-',
): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), prefix)));
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

export async function toolContext(
  root: string,
  overrides: Partial<ToolContext> = {},
): Promise<ToolContext & { workspace: Workspace; todoState: TodoItem[] }> {
  const state: { todos: TodoItem[] } = { todos: [] };
  const ctx = {
    workspace: await createWorkspace(root),
    signal: new AbortController().signal,
    processes: new ProcessManager(),
    todos: { get: () => state.todos, set: (t: TodoItem[]) => (state.todos = t) },
    shellTimeoutMs: 30_000,
    ...overrides,
    get todoState() {
      return state.todos;
    },
  };
  return ctx;
}

export type Script = (
  req: ChatRequest,
  callIndex: number,
) => StreamEvent[] | AsyncIterable<StreamEvent>;

/**
 * A deterministic, scripted LLMProvider for engine tests. Each call to stream() replays the
 * events produced by `script` for that call index and records the request.
 */
export function scriptedProvider(script: Script): LLMProvider & { requests: ChatRequest[] } {
  const requests: ChatRequest[] = [];
  return {
    id: 'ollama',
    displayName: 'Scripted',
    status: 'available',
    metadata: { description: 'test', requiresApiKey: false, requiresBaseUrl: false, local: true },
    configSchema: z.object({}),
    requests,
    listModels: () => Promise.resolve([]),
    validate: () => Promise.resolve({ ok: true }),
    countTokens: () => Promise.resolve(0),
    async *stream(req, signal) {
      requests.push(structuredClone(req));
      const events = script(req, requests.length - 1);
      for await (const e of events as AsyncIterable<StreamEvent>) {
        if (signal.aborted) {
          const { AbortedError } = await import('@nexcode/providers');
          yield { type: 'error', error: new AbortedError('ollama') };
          return;
        }
        yield e;
      }
    },
  };
}

export const usageEvent = (input = 10, output = 5): StreamEvent => ({
  type: 'usage',
  usage: { inputTokens: input, outputTokens: output, cacheReadTokens: 0, cacheWriteTokens: 0 },
});

export function toolCallEvents(
  id: string,
  name: string,
  input: Record<string, unknown>,
): StreamEvent[] {
  return [
    { type: 'tool_call_start', id, name },
    { type: 'tool_call_delta', id, argsDelta: JSON.stringify(input) },
    { type: 'tool_call_end', toolCall: { id, name, input } },
  ];
}

export function textEvents(text: string): StreamEvent[] {
  return [{ type: 'text_delta', text }, usageEvent(), { type: 'done', stopReason: 'end_turn' }];
}
