import { truncateMiddle } from '@nexcode/shared';
import TurndownService from 'turndown';
import { z } from 'zod';
import { resolveInWorkspace } from '../workspace.js';
import { MAX_TOOL_OUTPUT_CHARS } from './fs-tools.js';
import { defineTool, ToolError, type TodoItem } from './types.js';

function formatProcessOutput(output: string, exitCode: number | null, truncated: boolean): string {
  const body = truncateMiddle(output.trimEnd(), MAX_TOOL_OUTPUT_CHARS);
  const head = truncated ? '[earlier output dropped]\n' : '';
  return `${head}${body}${body ? '\n' : ''}[exit code: ${exitCode === null ? 'killed' : String(exitCode)}]`;
}

export const shellTool = defineTool({
  name: 'shell',
  description:
    'Run a shell command in the workspace (zsh/bash on macOS & Linux, PowerShell on Windows). Output is streamed and returned with the exit code. Set background=true for long-running processes (dev servers, watchers); then use shell_output and shell_kill.',
  kind: 'execute',
  schema: z.object({
    command: z.string().min(1).describe('The command to run.'),
    cwd: z.string().optional().describe('Working directory relative to the workspace root.'),
    timeout_ms: z.number().int().min(1_000).max(3_600_000).optional(),
    background: z.boolean().optional().describe('Start the process in the background.'),
  }),
  describe: (i) => `${i.background ? 'Start in background: ' : 'Run: '}${i.command}`,
  ruleSubject: (i) => i.command,
  async execute(input, ctx) {
    const cwd = await resolveInWorkspace(ctx.workspace, input.cwd ?? '.');
    if (input.background) {
      const proc = ctx.processes.start(input.command, { cwd, onOutput: ctx.onOutput });
      // Give the process a moment so immediate failures are reported.
      await Promise.race([proc.done, new Promise((r) => setTimeout(r, 1_000))]);
      const status = proc.running ? 'running' : `exited with code ${String(proc.exitCode)}`;
      return {
        content: `Started background process ${proc.id} (pid ${String(proc.pid)}), ${status}.\n${truncateMiddle(proc.output, 4_000)}`,
        isError: !proc.running && proc.exitCode !== 0,
        display: {
          kind: 'shell',
          command: input.command,
          exitCode: proc.exitCode,
          background: true,
          processId: proc.id,
        },
      };
    }
    const proc = ctx.processes.start(input.command, {
      cwd,
      timeoutMs: input.timeout_ms ?? ctx.shellTimeoutMs,
      signal: ctx.signal,
      onOutput: ctx.onOutput,
    });
    await proc.done;
    return {
      content: formatProcessOutput(proc.output, proc.exitCode, proc.truncated),
      isError: proc.exitCode !== 0,
      display: {
        kind: 'shell',
        command: input.command,
        exitCode: proc.exitCode,
        background: false,
      },
    };
  },
});

export const shellOutputTool = defineTool({
  name: 'shell_output',
  description: 'Get the output so far and status of a background process started with shell.',
  kind: 'read',
  schema: z.object({ id: z.string().describe('Process id returned by shell.') }),
  describe: (i) => `Check output of ${i.id}`,
  execute(input, ctx) {
    const proc = ctx.processes.get(input.id);
    if (!proc) throw new ToolError(`No process with id ${input.id}.`);
    const status = proc.running ? 'running' : `exited (${String(proc.exitCode)})`;
    return Promise.resolve({
      content: `${proc.id}: ${proc.command}\nstatus: ${status}\n${truncateMiddle(proc.output, MAX_TOOL_OUTPUT_CHARS)}`,
    });
  },
});

export const shellKillTool = defineTool({
  name: 'shell_kill',
  description: 'Terminate a background process started with shell.',
  kind: 'execute',
  schema: z.object({ id: z.string() }),
  describe: (i) => `Kill process ${i.id}`,
  ruleSubject: (i) => `kill ${i.id}`,
  async execute(input, ctx) {
    const proc = ctx.processes.get(input.id);
    if (!proc) throw new ToolError(`No process with id ${input.id}.`);
    if (!ctx.processes.kill(input.id)) return { content: `${input.id} is not running.` };
    await Promise.race([proc.done, new Promise((r) => setTimeout(r, 3_000))]);
    return { content: `Killed ${input.id}.` };
  },
});

const MAX_FETCH_BYTES = 5 * 1024 * 1024;

export function htmlToMarkdown(html: string): string {
  const td = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' });
  const skipped = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'SVG']);
  td.remove((node: { nodeName: string }) => skipped.has(node.nodeName.toUpperCase()));
  return td
    .turndown(html)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export const webFetchTool = defineTool({
  name: 'web_fetch',
  description:
    'Fetch a web page or text resource over HTTP(S). HTML is converted to Markdown. Output is size-limited.',
  kind: 'network',
  schema: z.object({
    url: z.url({ protocol: /^https?$/ }).describe('http(s) URL to fetch.'),
    max_chars: z.number().int().min(1_000).max(200_000).optional(),
  }),
  describe: (i) => `Fetch ${i.url}`,
  ruleSubject: (i) => {
    try {
      return new URL(i.url).hostname;
    } catch {
      return i.url;
    }
  },
  async execute(input, ctx) {
    const res = await fetch(input.url, {
      signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(30_000)]),
      headers: {
        'user-agent': 'Nexcode-Agent/1.0',
        accept: 'text/html,text/plain,application/json,*/*;q=0.5',
      },
      redirect: 'follow',
    });
    if (!res.ok)
      throw new ToolError(`HTTP ${String(res.status)} ${res.statusText} for ${input.url}`);
    const type = res.headers.get('content-type') ?? '';
    if (!/text|json|xml|javascript|markdown/i.test(type))
      throw new ToolError(`Unsupported content type "${type}" (only text resources are fetched).`);
    const reader = res.body?.getReader();
    let received = 0;
    const chunks: Uint8Array[] = [];
    if (reader) {
      for (;;) {
        const { done, value } = (await reader.read()) as { done: boolean; value?: Uint8Array };
        if (done || !value) break;
        received += value.byteLength;
        chunks.push(value);
        if (received > MAX_FETCH_BYTES) {
          await reader.cancel();
          break;
        }
      }
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    const text = /html/i.test(type) ? htmlToMarkdown(raw) : raw;
    const max = input.max_chars ?? 50_000;
    const out =
      text.length > max
        ? `${text.slice(0, max)}\n\n[truncated at ${String(max)} characters]`
        : text;
    return { content: `# ${res.url}\n\n${out}` };
  },
});

const TodoSchema = z.object({
  id: z.string().min(1),
  content: z.string().min(1),
  status: z.enum(['pending', 'in_progress', 'completed']),
});

export const todoWriteTool = defineTool({
  name: 'todo_write',
  description:
    'Replace the task list shown to the user. Use it to plan multi-step work and keep exactly one item in_progress while working.',
  kind: 'meta',
  schema: z.object({ todos: z.array(TodoSchema).max(100) }),
  describe: (i) => `Update task list (${String(i.todos.length)} items)`,
  execute(input, ctx) {
    const todos: TodoItem[] = input.todos;
    ctx.todos.set(todos);
    const done = todos.filter((t) => t.status === 'completed').length;
    return Promise.resolve({
      content: `Task list updated: ${String(done)}/${String(todos.length)} completed.`,
      display: { kind: 'todos', todos },
    });
  },
});
