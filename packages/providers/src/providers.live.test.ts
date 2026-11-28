/**
 * Live integration tests against real provider APIs. Each suite runs only when its credentials
 * (or a local Ollama) are available and is skipped with a clear message otherwise.
 *
 *   ANTHROPIC_API_KEY [ANTHROPIC_MODEL]
 *   OPENAI_API_KEY [OPENAI_MODEL]
 *   GEMINI_API_KEY | GOOGLE_API_KEY [GEMINI_MODEL]
 *   OPENAI_COMPAT_BASE_URL [OPENAI_COMPAT_API_KEY] OPENAI_COMPAT_MODEL
 *   Ollama at OLLAMA_BASE_URL (default http://localhost:11434) [OLLAMA_MODEL]
 */
import { createMessage, type Message, type ToolDefinition } from '@nexcode/shared';
import { describe, expect, it } from 'vitest';
import { anthropicProvider } from './anthropic.js';
import { geminiProvider } from './gemini.js';
import { detectOllama, getOllamaModelCaps, ollamaProvider } from './ollama.js';
import { openaiCompatibleProvider, openaiProvider } from './openai.js';
import type { LLMProvider, ProviderConfig, StreamEvent } from './types.js';

const ADD_TOOL: ToolDefinition = {
  name: 'add_numbers',
  description: 'Adds two integers and returns the sum. Always use this tool for arithmetic.',
  inputSchema: {
    type: 'object',
    properties: { a: { type: 'integer' }, b: { type: 'integer' } },
    required: ['a', 'b'],
  },
};

interface Turn {
  text: string;
  calls: Extract<StreamEvent, { type: 'tool_call_end' }>['toolCall'][];
  reasoning: Extract<StreamEvent, { type: 'reasoning' }>['part'][];
  usageSeen: boolean;
}

async function runTurn(
  provider: LLMProvider,
  config: ProviderConfig,
  model: string,
  messages: Message[],
  tools?: ToolDefinition[],
): Promise<Turn> {
  const turn: Turn = { text: '', calls: [], reasoning: [], usageSeen: false };
  const ac = new AbortController();
  for await (const e of provider.stream(
    {
      config,
      model,
      system: 'You are a concise assistant.',
      messages,
      tools,
      maxOutputTokens: 2048,
    },
    ac.signal,
  )) {
    if (e.type === 'text_delta') turn.text += e.text;
    else if (e.type === 'tool_call_end') turn.calls.push(e.toolCall);
    else if (e.type === 'reasoning') turn.reasoning.push(e.part);
    else if (e.type === 'usage') turn.usageSeen = true;
    else if (e.type === 'error') throw e.error;
  }
  return turn;
}

function liveSuite(
  name: string,
  provider: LLMProvider,
  resolve: () => Promise<{ config: ProviderConfig; model: string } | string>,
): void {
  describe(`live: ${name}`, async () => {
    const target = await resolve();
    if (typeof target === 'string') {
      it.skip(`skipped — ${target}`, () => undefined);
      return;
    }
    const { config, model } = target;

    it(`validates the configuration and lists models (${model})`, async () => {
      expect(await provider.validate(config)).toEqual({ ok: true });
      const models = await provider.listModels(config);
      expect(models.length).toBeGreaterThan(0);
    });

    it('streams text', async () => {
      const turn = await runTurn(provider, config, model, [
        createMessage('user', 'Reply with exactly the word: pong'),
      ]);
      expect(turn.text.toLowerCase()).toContain('pong');
      expect(turn.usageSeen).toBe(true);
    });

    it('completes a real tool-call round trip', async () => {
      const messages: Message[] = [
        createMessage(
          'user',
          'Use the add_numbers tool to compute 1234 + 4321, then tell me the result.',
        ),
      ];
      const first = await runTurn(provider, config, model, messages, [ADD_TOOL]);
      expect(first.calls.length).toBeGreaterThan(0);
      const call = first.calls[0];
      if (!call) throw new Error('no tool call');
      expect(call.name).toBe('add_numbers');
      const a = Number(call.input.a);
      const b = Number(call.input.b);
      expect(a + b).toBe(5555);
      messages.push(
        createMessage('assistant', [
          ...first.reasoning,
          ...(first.text ? [{ type: 'text' as const, text: first.text }] : []),
          ...first.calls.map((c) => ({ type: 'tool_call' as const, ...c })),
        ]),
        createMessage(
          'tool',
          first.calls.map((c) => ({
            type: 'tool_result' as const,
            toolCallId: c.id,
            toolName: c.name,
            content: String(Number(c.input.a) + Number(c.input.b)),
            isError: false,
          })),
        ),
      );
      const second = await runTurn(provider, config, model, messages, [ADD_TOOL]);
      expect(second.text.replace(/[,\s]/g, '')).toContain('5555');
    });
  });
}

const env = process.env;

liveSuite('anthropic', anthropicProvider, () =>
  Promise.resolve(
    env.ANTHROPIC_API_KEY
      ? {
          config: { apiKey: env.ANTHROPIC_API_KEY },
          model: env.ANTHROPIC_MODEL ?? 'claude-opus-5-5',
        }
      : 'ANTHROPIC_API_KEY is not set',
  ),
);

liveSuite('openai', openaiProvider, () =>
  Promise.resolve(
    env.OPENAI_API_KEY
      ? { config: { apiKey: env.OPENAI_API_KEY }, model: env.OPENAI_MODEL ?? 'gpt-5-mini' }
      : 'OPENAI_API_KEY is not set',
  ),
);

liveSuite('gemini', geminiProvider, () => {
  const key = env.GEMINI_API_KEY ?? env.GOOGLE_API_KEY;
  return Promise.resolve(
    key
      ? { config: { apiKey: key }, model: env.GEMINI_MODEL ?? 'gemini-2.5-flash' }
      : 'GEMINI_API_KEY / GOOGLE_API_KEY is not set',
  );
});

liveSuite('openai-compatible', openaiCompatibleProvider, () =>
  Promise.resolve(
    env.OPENAI_COMPAT_BASE_URL && env.OPENAI_COMPAT_MODEL
      ? {
          config: { baseUrl: env.OPENAI_COMPAT_BASE_URL, apiKey: env.OPENAI_COMPAT_API_KEY },
          model: env.OPENAI_COMPAT_MODEL,
        }
      : 'OPENAI_COMPAT_BASE_URL / OPENAI_COMPAT_MODEL are not set',
  ),
);

/** Picks an installed Ollama model with native tool support (or OLLAMA_MODEL). */
async function pickOllama(
  nativeTools: boolean,
): Promise<{ config: ProviderConfig; model: string } | string> {
  const config: ProviderConfig = { baseUrl: env.OLLAMA_BASE_URL };
  if (!(await detectOllama(config))) return 'Ollama is not running';
  if (nativeTools && env.OLLAMA_MODEL) return { config, model: env.OLLAMA_MODEL };
  const models = await ollamaProvider.listModels(config);
  for (const m of models) {
    const caps = await getOllamaModelCaps(config, m.id);
    if (caps.tools === nativeTools) return { config, model: m.id };
  }
  return nativeTools
    ? 'no installed Ollama model with native tool support'
    : 'no installed Ollama model without native tool support';
}

liveSuite('ollama (native tools)', ollamaProvider, () => pickOllama(true));
liveSuite('ollama (text tool protocol)', ollamaProvider, () =>
  env.OLLAMA_TEXT_PROTOCOL_MODEL
    ? Promise.resolve({
        config: { baseUrl: env.OLLAMA_BASE_URL },
        model: env.OLLAMA_TEXT_PROTOCOL_MODEL,
      })
    : pickOllama(false),
);
