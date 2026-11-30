import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ModelInfo, PermissionDecision } from '@nexcode/shared';
import type { StreamEvent } from '@nexcode/providers';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CheckSpec } from './checks.js';
import { Agent, type AgentEvent } from './agent.js';
import { McpManager } from './mcp.js';
import { PermissionPolicy, type PermissionRequest } from './permissions.js';
import { CheckpointManager, SessionStore } from './sessions.js';
import {
  scriptedProvider,
  tempDir,
  textEvents,
  toolCallEvents,
  usageEvent,
  type Script,
} from './test-helpers.js';
import { builtinTools } from './tools/index.js';
import { createWorkspace } from './workspace.js';

let dir: string;
let cleanup: () => Promise<void>;
beforeEach(async () => {
  ({ dir, cleanup } = await tempDir());
});
afterEach(async () => cleanup());

const MODEL: ModelInfo = {
  id: 'scripted',
  providerId: 'ollama',
  contextWindow: 100_000,
  supportsTools: true,
  supportsVision: false,
  supportsStreaming: true,
};

async function makeAgent(
  script: Script,
  opts: {
    mode?: 'plan' | 'ask' | 'auto-edit' | 'full-auto';
    approve?: (r: PermissionRequest) => PermissionDecision | Promise<PermissionDecision>;
    store?: SessionStore;
    model?: ModelInfo;
    maxTurns?: number;
    checks?: CheckSpec[];
  } = {},
) {
  const provider = scriptedProvider(script);
  const workspace = await createWorkspace(dir);
  const store = opts.store;
  const session = store
    ? await store.create({ cwd: dir, providerId: 'ollama', modelId: 'scripted' })
    : undefined;
  const prompts: PermissionRequest[] = [];
  const agent = new Agent({
    provider,
    providerConfig: {},
    model: opts.model ?? MODEL,
    workspace,
    systemPrompt: 'test system prompt',
    permissions: new PermissionPolicy({
      mode: opts.mode ?? 'full-auto',
      allow: [],
      deny: [],
      workspaceRoot: dir,
    }),
    requestPermission: async (r) => {
      prompts.push(r);
      return (await opts.approve?.(r)) ?? 'allow_once';
    },
    tools: builtinTools(),
    store,
    session,
    checkpoints:
      store && session ? new CheckpointManager(store.checkpointDir(session.id)) : undefined,
    ...(opts.maxTurns ? { maxTurns: opts.maxTurns } : {}),
    ...(opts.checks ? { checks: opts.checks } : {}),
  });
  return { agent, provider, prompts, session };
}

async function run(agent: Agent, input: string, signal?: AbortSignal): Promise<AgentEvent[]> {
  const out: AgentEvent[] = [];
  for await (const e of agent.run(input, signal)) out.push(e);
  return out;
}

const toolTurn = (calls: [string, string, Record<string, unknown>][]): StreamEvent[] => [
  ...calls.flatMap(([id, name, input]) => toolCallEvents(id, name, input)),
  usageEvent(),
  { type: 'done', stopReason: 'tool_use' },
];

describe('agent loop', () => {
  it('runs model -> tools -> results -> model until done', async () => {
    const { agent, provider } = await makeAgent((_req, i) =>
      i === 0
        ? toolTurn([['c1', 'write_file', { path: 'hello.txt', content: 'hi' }]])
        : i === 1
          ? toolTurn([['c2', 'read_file', { path: 'hello.txt' }]])
          : textEvents('The file contains hi.'),
    );
    const events = await run(agent, 'create hello.txt then read it');
    expect(await readFile(path.join(dir, 'hello.txt'), 'utf8')).toBe('hi');
    const results = events.filter((e) => e.type === 'tool_result');
    expect(results.map((r) => r.toolName)).toEqual(['write_file', 'read_file']);
    expect(results[1]?.type === 'tool_result' && results[1].content).toContain('1\thi');
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'completed' });
    expect(provider.requests).toHaveLength(3);
    // The second request carries the tool result back to the model.
    const second = provider.requests[1];
    expect(second?.messages.at(-1)?.role).toBe('tool');
    expect(second?.tools?.map((t) => t.name)).toContain('edit_file');
    expect(agent.messages.map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'assistant',
      'tool',
      'assistant',
    ]);
    expect(agent.totalUsage.inputTokens).toBe(30);
  });

  it('executes parallel tool calls and returns all results in one message', async () => {
    await writeFile(path.join(dir, 'a.txt'), 'A');
    await writeFile(path.join(dir, 'b.txt'), 'B');
    const { agent, provider } = await makeAgent((_r, i) =>
      i === 0
        ? toolTurn([
            ['p1', 'read_file', { path: 'a.txt' }],
            ['p2', 'read_file', { path: 'b.txt' }],
            ['p3', 'shell', { command: 'sleep 1; echo slow' }],
          ])
        : textEvents('ok'),
    );
    const started = Date.now();
    await run(agent, 'read both');
    expect(Date.now() - started).toBeLessThan(5_000);
    const toolMsg = provider.requests[1]?.messages.at(-1);
    expect(toolMsg?.content.map((p) => p.type === 'tool_result' && p.toolCallId)).toEqual([
      'p1',
      'p2',
      'p3',
    ]);
  });

  it('asks for permission and honors denial', async () => {
    const { agent, prompts } = await makeAgent(
      (_r, i) =>
        i === 0 ? toolTurn([['c1', 'shell', { command: 'echo hi > x.txt' }]]) : textEvents('ok'),
      { mode: 'ask', approve: () => 'deny' },
    );
    const events = await run(agent, 'run it');
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toMatchObject({
      toolName: 'shell',
      suggestedRule: 'shell(echo hi > x.txt)',
    });
    expect(events.some((e) => e.type === 'permission_request')).toBe(true);
    const result = events.find((e) => e.type === 'tool_result');
    expect(result?.type === 'tool_result' && result.content).toMatch(/denied/);
    await expect(readFile(path.join(dir, 'x.txt'), 'utf8')).rejects.toThrow();
  });

  it('auto-edit mode edits files without asking but asks for commands', async () => {
    const { agent, prompts } = await makeAgent(
      (_r, i) =>
        i === 0
          ? toolTurn([
              ['c1', 'write_file', { path: 'f.txt', content: 'x' }],
              ['c2', 'shell', { command: 'ls' }],
            ])
          : textEvents('ok'),
      { mode: 'auto-edit' },
    );
    await run(agent, 'go');
    expect(prompts.map((p) => p.toolName)).toEqual(['shell']);
  });

  it('plan mode offers only read-only tools, adds plan instructions and changes nothing', async () => {
    const { agent, provider, prompts } = await makeAgent(
      (_r, i) =>
        i === 0
          ? toolTurn([['c1', 'write_file', { path: 'planned.txt', content: 'x' }]])
          : textEvents('1. Change X'),
      { mode: 'plan' },
    );
    const events = await run(agent, 'plan it');
    const offered = provider.requests[0]?.tools?.map((t) => t.name) ?? [];
    expect(offered).toContain('read_file');
    expect(offered).not.toContain('write_file');
    expect(offered).not.toContain('shell');
    expect(provider.requests[0]?.system).toContain('# Plan mode');
    // Even if the model calls an edit tool anyway, it is denied without asking.
    expect(prompts).toEqual([]);
    const result = events.find((e) => e.type === 'tool_result');
    expect(result?.type === 'tool_result' && result.content).toMatch(/Plan mode is read-only/);
    await expect(readFile(path.join(dir, 'planned.txt'), 'utf8')).rejects.toThrow();
    // Leaving plan mode restores the full tool set.
    agent.permissions.mode = 'ask';
    await run(agent, 'now do it');
    expect(provider.requests.at(-1)?.tools?.map((t) => t.name)).toContain('write_file');
    expect(provider.requests.at(-1)?.system).not.toContain('# Plan mode');
  });

  it('runs project checks after edits, asks once per session and feeds problems back', async () => {
    await writeFile(
      path.join(dir, 'check.cjs'),
      "for (const f of process.argv.slice(2)) console.log(f + ':1:1: error: bad'); process.exit(1);",
    );
    const checks: CheckSpec[] = [
      { name: 'fake', command: 'node check.cjs {files}', files: '**/*.ts' },
    ];
    const { agent, prompts, provider } = await makeAgent(
      (_r, i) =>
        i === 0
          ? toolTurn([['c1', 'write_file', { path: 'a.ts', content: 'x' }]])
          : i === 1
            ? toolTurn([['c2', 'write_file', { path: 'b.ts', content: 'y' }]])
            : textEvents('done'),
      { mode: 'auto-edit', checks },
    );
    const events = await run(agent, 'go');
    expect(prompts.map((p) => p.toolName)).toEqual(['run_checks']);
    expect(prompts[0]?.input.commands).toEqual(['node check.cjs {files}']);
    const reports = events.filter((e) => e.type === 'checks');
    expect(reports).toHaveLength(2);
    // The model sees the problems in the tool result of the edit.
    const toolMsg = provider.requests[1]?.messages.at(-1);
    const result = toolMsg?.content.find((p) => p.type === 'tool_result');
    expect(result?.type === 'tool_result' && result.content).toContain('a.ts:1:1: error: bad');
  });

  it('does not run checks or ask again after the user declines', async () => {
    const checks: CheckSpec[] = [{ name: 'fake', command: 'node -e 0' }];
    const { agent, prompts } = await makeAgent(
      (_r, i) =>
        i === 0
          ? toolTurn([['c1', 'write_file', { path: 'a.ts', content: 'x' }]])
          : i === 1
            ? toolTurn([['c2', 'write_file', { path: 'b.ts', content: 'y' }]])
            : textEvents('done'),
      { mode: 'auto-edit', checks, approve: () => 'deny' },
    );
    const events = await run(agent, 'go');
    expect(prompts.map((p) => p.toolName)).toEqual(['run_checks']);
    expect(events.some((e) => e.type === 'checks')).toBe(false);
  });

  it('reports invalid arguments and unknown tools back to the model', async () => {
    const { agent, provider } = await makeAgent((_r, i) =>
      i === 0
        ? [
            ...toolCallEvents('c1', 'read_file', { nope: 1 }),
            ...toolCallEvents('c2', 'not_a_tool', {}),
            {
              type: 'tool_call_end',
              toolCall: {
                id: 'c3',
                name: 'read_file',
                input: {},
                providerMetadata: { invalidArguments: '{bad' },
              },
            },
            { type: 'done', stopReason: 'tool_use' },
          ]
        : textEvents('sorry'),
    );
    await run(agent, 'x');
    const results = provider.requests[1]?.messages.at(-1)?.content ?? [];
    expect(results.every((p) => p.type === 'tool_result' && p.isError)).toBe(true);
    expect(results[0]?.type === 'tool_result' && results[0].content).toMatch(
      /Invalid arguments.*path/,
    );
    expect(results[1]?.type === 'tool_result' && results[1].content).toMatch(/Unknown tool/);
    expect(results[2]?.type === 'tool_result' && results[2].content).toMatch(/not valid JSON/);
  });

  it('stops at maxTurns', async () => {
    const { agent } = await makeAgent(() => toolTurn([['c', 'list_dir', {}]]), { maxTurns: 3 });
    const events = await run(agent, 'loop forever');
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'max_turns' });
  });

  it('can be cancelled mid-stream', async () => {
    const ac = new AbortController();
    const { agent } = await makeAgent(() => ({
      async *[Symbol.asyncIterator]() {
        yield { type: 'text_delta', text: 'partial ' };
        ac.abort();
        await new Promise((r) => setTimeout(r, 20));
        yield { type: 'text_delta', text: 'never' };
      },
    }));
    const events = await run(agent, 'x', ac.signal);
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'aborted' });
    expect(agent.messages.at(-1)?.content).toEqual([{ type: 'text', text: 'partial ' }]);
  });

  it('can be cancelled mid-tool and still records a result for every call', async () => {
    const ac = new AbortController();
    const { agent } = await makeAgent((_r, i) =>
      i === 0 ? toolTurn([['c1', 'shell', { command: 'sleep 30' }]]) : textEvents('no'),
    );
    setTimeout(() => ac.abort(), 500);
    const started = Date.now();
    const events = await run(agent, 'x', ac.signal);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'aborted' });
    const last = agent.messages.at(-1);
    expect(last?.role).toBe('tool');
    expect(last?.content[0]?.type === 'tool_result' && last.content[0].content).toMatch(
      /Cancelled/,
    );
    expect(agent.isRunning).toBe(false);
  });

  it('surfaces provider errors', async () => {
    const { InvalidApiKeyError } = await import('@nexcode/providers');
    const { agent } = await makeAgent(() => [
      { type: 'error', error: new InvalidApiKeyError('bad key', { providerId: 'openai' }) },
    ]);
    const events = await run(agent, 'x');
    expect(events).toContainEqual({ type: 'error', code: 'invalid_api_key', message: 'bad key' });
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'error' });
  });

  it('runs a research sub-agent with read-only tools and returns its report', async () => {
    await writeFile(path.join(dir, 'a.txt'), 'secret A');
    const isChild = (r: { system?: string | undefined }) => r.system?.includes('# Sub-agent');
    let parentStep = 0;
    let childStep = 0;
    const { agent, provider } = await makeAgent((req) => {
      if (isChild(req))
        return childStep++ === 0
          ? toolTurn([['r1', 'read_file', { path: 'a.txt' }]])
          : textEvents('Report: a.txt says secret A');
      return parentStep++ === 0
        ? toolTurn([['t1', 'task', { description: 'Read a', prompt: 'What is in a.txt?' }]])
        : textEvents('done');
    });
    const events = await run(agent, 'delegate');
    const childReq = provider.requests.find(isChild);
    const childTools = childReq?.tools?.map((t) => t.name) ?? [];
    expect(childTools).toContain('read_file');
    expect(childTools).not.toContain('write_file');
    expect(childTools).not.toContain('task');
    expect(childReq?.system).toContain('This is a research task');
    const progress = events.filter((e) => e.type === 'tool_output' && e.toolCallId === 't1');
    expect(progress.map((e) => (e.type === 'tool_output' ? e.chunk : '')).join('')).toContain(
      'Read a.txt',
    );
    const result = events.find((e) => e.type === 'tool_result' && e.toolCallId === 't1');
    expect(result?.type === 'tool_result' && result.content).toBe('Report: a.txt says secret A');
    // The sub-agent's tokens are added to the session and recorded for cost.
    const toolMsg = agent.messages.find((m) => m.role === 'tool');
    expect(toolMsg?.usage?.inputTokens).toBeGreaterThan(0);
    expect(agent.totalUsage.inputTokens).toBe(
      agent.messages.reduce((n, m) => n + (m.usage?.inputTokens ?? 0), 0),
    );
  });

  it('a general sub-agent edits files under the parent turn, so undo restores them', async () => {
    const store = new SessionStore(path.join(dir, '.data'));
    await writeFile(path.join(dir, 'b.txt'), 'before');
    const isChild = (r: { system?: string | undefined }) => r.system?.includes('# Sub-agent');
    let parentStep = 0;
    let childStep = 0;
    const { agent } = await makeAgent(
      (req) => {
        if (isChild(req))
          return childStep++ === 0
            ? toolTurn([['w1', 'write_file', { path: 'b.txt', content: 'after' }]])
            : textEvents('Changed b.txt');
        return parentStep++ === 0
          ? toolTurn([
              [
                't1',
                'task',
                { description: 'Edit b', prompt: 'Set b.txt to after', mode: 'general' },
              ],
            ])
          : textEvents('done');
      },
      { store },
    );
    await run(agent, 'delegate an edit');
    expect(await readFile(path.join(dir, 'b.txt'), 'utf8')).toBe('after');
    const undone = await agent.undo();
    expect(undone?.restoredFiles).toEqual([path.join(dir, 'b.txt')]);
    expect(await readFile(path.join(dir, 'b.txt'), 'utf8')).toBe('before');
  });

  it('persists sessions and undoes a turn with a real file restore', async () => {
    const store = new SessionStore(path.join(dir, '.data'));
    await writeFile(path.join(dir, 'keep.txt'), 'v1');
    const { agent, session } = await makeAgent(
      (_r, i) =>
        i === 0
          ? toolTurn([
              ['c1', 'edit_file', { path: 'keep.txt', old_string: 'v1', new_string: 'v2' }],
              ['c2', 'write_file', { path: 'new.txt', content: 'created' }],
            ])
          : textEvents('done'),
      { store },
    );
    await run(agent, 'change things');
    expect(await readFile(path.join(dir, 'keep.txt'), 'utf8')).toBe('v2');
    const saved = await store.load(session?.id ?? '');
    expect(saved.messages).toHaveLength(agent.messages.length);
    expect(saved.session.title).toBe('change things');

    const undone = await agent.undo();
    expect(undone?.restoredFiles.sort()).toEqual(
      [path.join(dir, 'keep.txt'), path.join(dir, 'new.txt')].sort(),
    );
    expect(await readFile(path.join(dir, 'keep.txt'), 'utf8')).toBe('v1');
    await expect(readFile(path.join(dir, 'new.txt'), 'utf8')).rejects.toThrow();
    expect(agent.messages).toHaveLength(0);
    expect((await store.load(session?.id ?? '')).messages).toHaveLength(0);
  });

  it('compacts history when near the context limit', async () => {
    const small: ModelInfo = { ...MODEL, contextWindow: 2_000, maxOutputTokens: 200 };
    const { agent, provider } = await makeAgent(
      (req) =>
        req.system?.startsWith('Summarize')
          ? textEvents('SUMMARY: user asked many things')
          : textEvents('answer'),
      { model: small },
    );
    for (let i = 0; i < 6; i++) await run(agent, `question ${String(i)} ${'x'.repeat(1500)}`);
    const events = await run(agent, 'final question');
    expect(
      events.some((e) => e.type === 'compaction') || agent.messages.some((m) => m.isSummary),
    ).toBe(true);
    expect(agent.messages[0]?.isSummary).toBe(true);
    expect(provider.requests.some((r) => r.system?.startsWith('Summarize'))).toBe(true);
  });

  it('uses MCP tools through the same permission path', async () => {
    const fixture = fileURLToPath(new URL('../test-fixtures/mcp-echo-server.mjs', import.meta.url));
    const mcp = new McpManager();
    const status = await mcp.start({
      echo: { type: 'stdio', command: process.execPath, args: [fixture], env: {}, enabled: true },
    });
    try {
      expect(status[0]).toMatchObject({ state: 'connected' });
      expect(mcp.tools().map((t) => t.name)).toEqual(['mcp__echo__reverse', 'mcp__echo__fail']);
      const provider = scriptedProvider((_r, i) =>
        i === 0
          ? toolTurn([
              ['m1', 'mcp__echo__reverse', { text: 'abc' }],
              ['m2', 'mcp__echo__fail', {}],
            ])
          : textEvents('ok'),
      );
      const prompts: PermissionRequest[] = [];
      const agent = new Agent({
        provider,
        providerConfig: {},
        model: MODEL,
        workspace: await createWorkspace(dir),
        systemPrompt: 's',
        permissions: new PermissionPolicy({
          mode: 'auto-edit',
          allow: [],
          deny: [],
          workspaceRoot: dir,
        }),
        requestPermission: (r) => (prompts.push(r), Promise.resolve('allow_once')),
        tools: [...builtinTools(), ...mcp.tools()],
      });
      await run(agent, 'reverse abc');
      expect(prompts.map((p) => p.toolName)).toEqual(['mcp__echo__reverse', 'mcp__echo__fail']);
      const results = provider.requests[1]?.messages.at(-1)?.content ?? [];
      expect(results[0]).toMatchObject({ type: 'tool_result', content: 'cba', isError: false });
      expect(results[1]).toMatchObject({ type: 'tool_result', content: 'boom', isError: true });
      expect(
        await McpManager.test('echo', {
          type: 'stdio',
          command: process.execPath,
          args: [fixture],
          env: {},
          enabled: true,
        }),
      ).toEqual({
        ok: true,
        tools: ['mcp__echo__reverse', 'mcp__echo__fail'],
      });
      expect(
        (
          await McpManager.test(
            'bad',
            {
              type: 'stdio',
              command: 'definitely-not-a-command-xyz',
              args: [],
              env: {},
              enabled: true,
            },
            3_000,
          )
        ).ok,
      ).toBe(false);
    } finally {
      await mcp.stop();
    }
  });
});
