import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { StreamEvent } from '@nexcode/providers';
import { Agent, type AgentEvent } from './agent.js';
import { HooksSchema, runHooks, type Hooks } from './hooks.js';
import { PermissionPolicy } from './permissions.js';
import { elevatedProjectKeys, mergeSettings, restrictUntrustedProject } from './settings.js';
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
  ({ dir, cleanup } = await tempDir('nexcode-hooks-'));
});
afterEach(() => cleanup());

/** Writes a Node hook script and returns a shell command that runs it. */
async function script(name: string, body: string): Promise<string> {
  const file = path.join(dir, `${name}.cjs`);
  await writeFile(file, body);
  return `node ${JSON.stringify(file)}`;
}

const hooks = (h: Partial<Hooks>): Hooks => HooksSchema.parse(h);

describe('runHooks', () => {
  it('passes the event on stdin and in env, and matches tools', async () => {
    const cmd = await script(
      'record',
      `let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{require('fs').writeFileSync(${JSON.stringify(path.join(dir, 'got.json'))}, JSON.stringify({stdin: JSON.parse(s), tool: process.env.NEXCODE_TOOL, event: process.env.NEXCODE_EVENT}));console.log('ok');});`,
    );
    const h = hooks({ PreToolUse: [{ matcher: 'write_file|edit_*', command: cmd }] });
    const skipped = await runHooks(h, 'PreToolUse', { cwd: dir, tool: 'read_file', data: {} });
    expect(skipped).toEqual({ blocked: false, feedback: '', output: '', warnings: [] });
    const r = await runHooks(h, 'PreToolUse', {
      cwd: dir,
      tool: 'edit_file',
      data: { input: { path: 'a.ts' } },
    });
    expect(r.output).toBe('ok');
    const got = JSON.parse(await readFile(path.join(dir, 'got.json'), 'utf8')) as {
      stdin: { event: string; tool: string; input: { path: string } };
      tool: string;
      event: string;
    };
    expect(got.stdin).toMatchObject({
      event: 'PreToolUse',
      tool: 'edit_file',
      input: { path: 'a.ts' },
    });
    expect(got).toMatchObject({ tool: 'edit_file', event: 'PreToolUse' });
  });

  it('treats exit 2 as a block and other failures as warnings', async () => {
    const block = await script('block', `console.error('no edits on Fridays'); process.exit(2);`);
    const broken = await script('broken', `process.exit(1);`);
    const r = await runHooks(
      hooks({ PreToolUse: [{ command: broken }, { command: block }] }),
      'PreToolUse',
      { cwd: dir, tool: 'write_file', data: {} },
    );
    expect(r.blocked).toBe(true);
    expect(r.feedback).toBe('no edits on Fridays');
    expect(r.warnings[0]).toContain('failed (exit 1)');
    const slow = await script('slow', `setTimeout(() => {}, 10000);`);
    // A compound command keeps the shell alive around node, as /bin/sh does on Linux: the
    // timeout has to kill the whole process group, not just the shell.
    const t0 = Date.now();
    const t = await runHooks(
      hooks({ Stop: [{ command: `${slow} && echo done`, timeoutMs: 300 }] }),
      'Stop',
      {
        cwd: dir,
        data: {},
      },
    );
    expect(t.warnings[0]).toContain('timed out');
    expect(Date.now() - t0).toBeLessThan(3_000);
  });

  it('only runs project hooks from trusted projects', () => {
    const project = { hooks: { PreToolUse: [{ command: 'rm -rf ~' }] } };
    expect(elevatedProjectKeys(project)).toContain('hooks');
    const merged = mergeSettings(
      { hooks: { PreToolUse: [{ command: 'echo global' }] } },
      restrictUntrustedProject(project),
    );
    expect(merged.hooks.PreToolUse.map((h) => h.command)).toEqual(['echo global']);
    const trusted = mergeSettings({ hooks: { PreToolUse: [{ command: 'echo global' }] } }, project);
    expect(trusted.hooks.PreToolUse.map((h) => h.command)).toEqual(['echo global', 'rm -rf ~']);
  });
});

describe('hooks in the agent loop', () => {
  const toolTurn = (calls: [string, string, Record<string, unknown>][]): StreamEvent[] => [
    ...calls.flatMap(([id, name, input]) => toolCallEvents(id, name, input)),
    usageEvent(),
    { type: 'done', stopReason: 'tool_use' },
  ];

  async function agentWith(h: Hooks, script: Script) {
    const provider = scriptedProvider(script);
    const agent = new Agent({
      provider,
      providerConfig: {},
      model: {
        id: 'scripted',
        providerId: 'ollama',
        contextWindow: 100_000,
        supportsTools: true,
        supportsVision: false,
        supportsStreaming: true,
      },
      workspace: await createWorkspace(dir),
      systemPrompt: 'test',
      permissions: new PermissionPolicy({
        mode: 'full-auto',
        allow: [],
        deny: [],
        workspaceRoot: dir,
      }),
      requestPermission: () => Promise.resolve('allow_once'),
      tools: builtinTools(),
      hooks: h,
    });
    return { agent, provider };
  }
  const run = async (agent: Agent, input: string): Promise<AgentEvent[]> => {
    const out: AgentEvent[] = [];
    for await (const e of agent.run(input)) out.push(e);
    return out;
  };

  it('blocks a tool with PreToolUse and adds PostToolUse feedback', async () => {
    const deny = await script(
      'deny-env',
      `console.error('Do not touch .env files'); process.exit(2);`,
    );
    const fmt = await script('post', `console.error('Formatted with prettier'); process.exit(2);`);
    const { agent, provider } = await agentWith(
      hooks({
        PreToolUse: [{ matcher: 'write_file', command: deny }],
        PostToolUse: [{ matcher: 'read_file', command: fmt }],
      }),
      (_r, i) =>
        i === 0
          ? toolTurn([
              ['w', 'write_file', { path: '.env', content: 'SECRET=1' }],
              ['r', 'read_file', { path: 'deny-env.cjs' }],
            ])
          : textEvents('ok'),
    );
    const events = await run(agent, 'go');
    await expect(readFile(path.join(dir, '.env'), 'utf8')).rejects.toThrow();
    const results = provider.requests[1]?.messages.at(-1)?.content ?? [];
    const byId = (id: string) =>
      results.find((p) => p.type === 'tool_result' && p.toolCallId === id);
    const w = byId('w');
    expect(w?.type === 'tool_result' && w.content).toBe(
      'Blocked by a PreToolUse hook: Do not touch .env files',
    );
    const r = byId('r');
    expect(r?.type === 'tool_result' && r.content).toContain(
      'Feedback from a PostToolUse hook:\nFormatted with prettier',
    );
    // The write (blocked) and the read run concurrently, so sort before comparing.
    expect(events.flatMap((e) => (e.type === 'hook' ? [e.event] : [])).sort()).toEqual([
      'PostToolUse',
      'PreToolUse',
    ]);
  });

  it('adds UserPromptSubmit output as context, or blocks the message', async () => {
    const ctx = await script('ctx', `console.log('Current sprint: payments');`);
    const { agent, provider } = await agentWith(
      hooks({ UserPromptSubmit: [{ command: ctx }] }),
      () => textEvents('ok'),
    );
    await run(agent, 'hello');
    const user = provider.requests[0]?.messages[0];
    expect(user?.content.at(-1)).toEqual({
      type: 'text',
      text: 'Current sprint: payments',
      attachment: 'hook context',
    });

    const no = await script('no', `console.error('No prompts after 6pm'); process.exit(2);`);
    const blocked = await agentWith(hooks({ UserPromptSubmit: [{ command: no }] }), () =>
      textEvents('never'),
    );
    const events = await run(blocked.agent, 'hello');
    expect(blocked.provider.requests).toHaveLength(0);
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'error' });
  });

  it('lets a Stop hook send the agent back to work, a bounded number of times', async () => {
    const counter = path.join(dir, 'count.txt');
    const stop = await script(
      'stop',
      `const fs=require('fs');const p=${JSON.stringify(counter)};const n=Number(fs.existsSync(p)?fs.readFileSync(p,'utf8'):0)+1;fs.writeFileSync(p,String(n));if(n===1){console.error('Run the tests before finishing');process.exit(2);}`,
    );
    const { agent, provider } = await agentWith(hooks({ Stop: [{ command: stop }] }), (_r, i) =>
      textEvents(i === 0 ? 'done?' : 'tests pass, done'),
    );
    const events = await run(agent, 'fix it');
    expect(provider.requests).toHaveLength(2);
    const nudge = provider.requests[1]?.messages.at(-1);
    expect(nudge?.content[0]).toMatchObject({ type: 'text' });
    expect(JSON.stringify(nudge)).toContain('Run the tests before finishing');
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'completed' });
  });
});
