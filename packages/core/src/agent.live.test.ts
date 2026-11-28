/**
 * Live end-to-end agent test: a real model must create hello.txt containing "hi" and read it
 * back, on disk, through the full engine (createAgentSession). Runs per provider when its key /
 * a local Ollama is available; skipped with a clear message otherwise.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { ProviderId } from '@nexcode/shared';
import { detectOllama, getOllamaModelCaps, ollamaProvider } from '@nexcode/providers';
import { describe, expect, it } from 'vitest';
import type { SecretStore } from './credentials.js';
import { createAgentSession } from './runtime.js';
import { SettingsSchema } from './settings.js';
import { tempDir } from './test-helpers.js';

/** Test-only secret source reading keys from the environment. */
const envSecrets = (key: string | undefined): SecretStore => ({
  get: () => Promise.resolve(key),
  set: () => Promise.resolve(),
  delete: () => Promise.resolve(),
});

async function e2e(providerId: ProviderId, modelId: string, apiKey?: string, baseUrl?: string) {
  const ws = await tempDir('nexcode-e2e-');
  const data = await tempDir('nexcode-data-');
  try {
    const settings = SettingsSchema.parse({
      permissions: { mode: 'full-auto' },
      providers: baseUrl ? { [providerId]: { baseUrl } } : {},
    });
    const s = await createAgentSession({
      workspaceRoot: ws.dir,
      dataDir: data.dir,
      providerId,
      modelId,
      secrets: envSecrets(apiKey),
      settings,
      requestPermission: () => Promise.resolve('allow_once'),
    });
    const tools: string[] = [];
    let finalText = '';
    let done = '';
    for await (const e of s.agent.run(
      "Create a file named hello.txt containing exactly the text 'hi' (no newline) using the write_file tool, then read it back with read_file and tell me its contents.",
    )) {
      if (e.type === 'tool_result') tools.push(`${e.toolName}${e.isError ? '!' : ''}`);
      if (e.type === 'text_delta') finalText += e.text;
      if (e.type === 'error') throw new Error(`${e.code}: ${e.message}`);
      if (e.type === 'done') done = e.reason;
    }
    await s.dispose();
    expect(done).toBe('completed');
    expect((await readFile(path.join(ws.dir, 'hello.txt'), 'utf8')).trim()).toBe('hi');
    expect(tools).toContain('write_file');
    expect(tools).toContain('read_file');
    expect(finalText.toLowerCase()).toContain('hi');
    // The session was persisted.
    const sessions = await s.store.list();
    expect(sessions[0]?.messageCount).toBeGreaterThanOrEqual(4);
  } finally {
    await ws.cleanup();
    await data.cleanup();
  }
}

const env = process.env;

describe('live agent e2e', () => {
  const cases: { id: ProviderId; skip?: string; run: () => Promise<void> }[] = [
    {
      id: 'anthropic',
      ...(env.ANTHROPIC_API_KEY ? {} : { skip: 'ANTHROPIC_API_KEY is not set' }),
      run: () => e2e('anthropic', env.ANTHROPIC_MODEL ?? 'claude-opus-5-5', env.ANTHROPIC_API_KEY),
    },
    {
      id: 'openai',
      ...(env.OPENAI_API_KEY ? {} : { skip: 'OPENAI_API_KEY is not set' }),
      run: () => e2e('openai', env.OPENAI_MODEL ?? 'gpt-5-mini', env.OPENAI_API_KEY),
    },
    {
      id: 'gemini',
      ...((env.GEMINI_API_KEY ?? env.GOOGLE_API_KEY) ? {} : { skip: 'GEMINI_API_KEY is not set' }),
      run: () =>
        e2e(
          'gemini',
          env.GEMINI_MODEL ?? 'gemini-2.5-flash',
          env.GEMINI_API_KEY ?? env.GOOGLE_API_KEY,
        ),
    },
    {
      id: 'openai-compatible',
      ...(env.OPENAI_COMPAT_BASE_URL && env.OPENAI_COMPAT_MODEL
        ? {}
        : { skip: 'OPENAI_COMPAT_BASE_URL / OPENAI_COMPAT_MODEL are not set' }),
      run: () =>
        e2e(
          'openai-compatible',
          env.OPENAI_COMPAT_MODEL ?? '',
          env.OPENAI_COMPAT_API_KEY,
          env.OPENAI_COMPAT_BASE_URL,
        ),
    },
  ];
  for (const c of cases) {
    if (c.skip) it.skip(`${c.id}: skipped — ${c.skip}`, () => undefined);
    else it(`${c.id}: creates hello.txt and reads it back`, c.run);
  }

  it('ollama: creates hello.txt and reads it back', async (ctx) => {
    const config = { baseUrl: env.OLLAMA_BASE_URL };
    if (!(await detectOllama(config))) return ctx.skip('Ollama is not running');
    let model = env.OLLAMA_MODEL;
    if (!model) {
      // Agentic tasks need a capable model: prefer the largest installed one with native tools.
      const base = (env.OLLAMA_BASE_URL ?? 'http://localhost:11434').replace(/\/+$/, '');
      const tags = (await (await fetch(`${base}/api/tags`)).json()) as {
        models: { name: string; size: number }[];
      };
      const installed = new Set((await ollamaProvider.listModels(config)).map((m) => m.id));
      for (const m of tags.models.sort((x, y) => y.size - x.size)) {
        if (installed.has(m.name) && (await getOllamaModelCaps(config, m.name)).tools) {
          model = m.name;
          break;
        }
      }
    }
    if (!model) return ctx.skip('no installed Ollama model with native tool support');
    await e2e('ollama', model, undefined, env.OLLAMA_BASE_URL);
  });
});
