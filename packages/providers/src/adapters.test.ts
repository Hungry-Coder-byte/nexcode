import { createMessage, type Message, type ToolDefinition } from '@nexcode/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { anthropicProvider } from './anthropic.js';
import { InvalidApiKeyError, ModelNotFoundError, OfflineError } from './errors.js';
import { geminiProvider } from './gemini.js';
import { clearOllamaCapsCache, ollamaProvider } from './ollama.js';
import { openaiCompatibleProvider, openaiProvider } from './openai.js';
import {
  collect,
  installFetch,
  json,
  ndjsonResponse,
  sse,
  textOf,
  type Route,
} from './test-utils.js';
import type { StreamEvent } from './types.js';

const TOOL: ToolDefinition = {
  name: 'read_file',
  description: 'Read a file',
  inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
};

let restore: (() => void) | undefined;
afterEach(() => {
  restore?.();
  restore = undefined;
  clearOllamaCapsCache();
});

function stub(routes: [string | RegExp, Route][]) {
  const s = installFetch(routes);
  restore = s.restore;
  return s.requests;
}

const signal = () => new AbortController().signal;
const toolEnd = (events: StreamEvent[]) =>
  events.filter(
    (e): e is Extract<StreamEvent, { type: 'tool_call_end' }> => e.type === 'tool_call_end',
  );

const history: Message[] = [
  createMessage('user', 'read a.txt'),
  createMessage('assistant', [
    { type: 'text', text: 'Reading.' },
    { type: 'tool_call', id: 'call_1', name: 'read_file', input: { path: 'a.txt' } },
  ]),
  createMessage('tool', [
    {
      type: 'tool_result',
      toolCallId: 'call_1',
      toolName: 'read_file',
      content: 'hi',
      isError: false,
    },
  ]),
];

describe('anthropic adapter', () => {
  it('streams text and tool calls, caches system+tools, and reports usage', async () => {
    const requests = stub([
      [
        '/v1/messages',
        () =>
          sse(
            [
              {
                type: 'message_start',
                message: {
                  id: 'msg_1',
                  type: 'message',
                  role: 'assistant',
                  model: 'claude-x',
                  content: [],
                  stop_reason: null,
                  stop_sequence: null,
                  usage: {
                    input_tokens: 10,
                    output_tokens: 1,
                    cache_read_input_tokens: 5,
                    cache_creation_input_tokens: 2,
                  },
                },
              },
              { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
              {
                type: 'content_block_delta',
                index: 0,
                delta: { type: 'text_delta', text: 'Hello' },
              },
              { type: 'content_block_stop', index: 0 },
              {
                type: 'content_block_start',
                index: 1,
                content_block: { type: 'tool_use', id: 'toolu_1', name: 'read_file', input: {} },
              },
              {
                type: 'content_block_delta',
                index: 1,
                delta: { type: 'input_json_delta', partial_json: '{"path":' },
              },
              {
                type: 'content_block_delta',
                index: 1,
                delta: { type: 'input_json_delta', partial_json: '"a.txt"}' },
              },
              { type: 'content_block_stop', index: 1 },
              {
                type: 'message_delta',
                delta: { stop_reason: 'tool_use', stop_sequence: null },
                usage: { output_tokens: 20 },
              },
              { type: 'message_stop' },
            ],
            [
              'message_start',
              'content_block_start',
              'content_block_delta',
              'content_block_stop',
              'content_block_start',
              'content_block_delta',
              'content_block_delta',
              'content_block_stop',
              'message_delta',
              'message_stop',
            ],
          ),
      ],
    ]);
    const events = await collect(
      anthropicProvider.stream(
        {
          config: { apiKey: 'sk-test' },
          model: 'claude-x',
          system: 'sys',
          messages: history,
          tools: [TOOL],
        },
        signal(),
      ),
    );
    expect(textOf(events)).toBe('Hello');
    expect(toolEnd(events)[0]?.toolCall).toEqual({
      id: 'toolu_1',
      name: 'read_file',
      input: { path: 'a.txt' },
    });
    expect(events.find((e) => e.type === 'usage')).toEqual({
      type: 'usage',
      usage: { inputTokens: 10, outputTokens: 20, cacheReadTokens: 5, cacheWriteTokens: 2 },
    });
    expect(events.at(-1)).toEqual({ type: 'done', stopReason: 'tool_use' });

    const body = requests[0]?.body as Record<string, unknown> & {
      system: { cache_control?: unknown }[];
      tools: { cache_control?: unknown; eager_input_streaming?: boolean }[];
      messages: { role: string; content: { type: string }[] }[];
    };
    expect(body.system[0]?.cache_control).toEqual({ type: 'ephemeral' });
    expect(body.tools[0]?.cache_control).toEqual({ type: 'ephemeral' });
    expect(body.tools[0]?.eager_input_streaming).toBe(true);
    expect(body.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(body.messages[2]?.content[0]?.type).toBe('tool_result');
    expect(body).not.toHaveProperty('temperature');
  });

  it('reports invalid keys as a typed error event without retrying', async () => {
    const requests = stub([
      [
        '/v1/messages',
        () =>
          json(
            {
              type: 'error',
              error: { type: 'authentication_error', message: 'invalid x-api-key' },
            },
            401,
          ),
      ],
    ]);
    const events = await collect(
      anthropicProvider.stream(
        { config: { apiKey: 'bad' }, model: 'm', messages: history },
        signal(),
      ),
    );
    const last = events.at(-1);
    expect(last?.type).toBe('error');
    expect(last?.type === 'error' && last.error).toBeInstanceOf(InvalidApiKeyError);
    expect(requests).toHaveLength(1);
  });

  it('lists models from the Models API', async () => {
    stub([
      [
        '/v1/models',
        () =>
          json({
            data: [
              {
                id: 'claude-a',
                display_name: 'Claude A',
                type: 'model',
                created_at: '2026-01-01T00:00:00Z',
                lifecycle: 'active',
                max_input_tokens: 1_000_000,
                max_tokens: 128_000,
                capabilities: { image_input: { supported: true } },
              },
              {
                id: 'claude-old',
                display_name: 'Old',
                type: 'model',
                created_at: '2024-01-01T00:00:00Z',
                lifecycle: 'retired',
                max_input_tokens: 200_000,
                max_tokens: 8_000,
                capabilities: null,
              },
            ],
            has_more: false,
            first_id: 'claude-a',
            last_id: 'claude-old',
          }),
      ],
    ]);
    const models = await anthropicProvider.listModels({ apiKey: 'k' });
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({
      id: 'claude-a',
      contextWindow: 1_000_000,
      supportsVision: true,
    });
  });
});

describe('openai adapter', () => {
  const chunks = [
    {
      id: 'c',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'gpt-x',
      choices: [{ index: 0, delta: { role: 'assistant', content: 'Hi' }, finish_reason: null }],
    },
    {
      id: 'c',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'gpt-x',
      choices: [
        {
          index: 0,
          delta: {
            tool_calls: [
              {
                index: 0,
                id: 'call_a',
                type: 'function',
                function: { name: 'read_file', arguments: '' },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    },
    {
      id: 'c',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'gpt-x',
      choices: [
        {
          index: 0,
          delta: { tool_calls: [{ index: 0, function: { arguments: '{"path":"a' } }] },
          finish_reason: null,
        },
      ],
    },
    {
      id: 'c',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'gpt-x',
      choices: [
        {
          index: 0,
          delta: { tool_calls: [{ index: 0, function: { arguments: '.txt"}' } }] },
          finish_reason: null,
        },
      ],
    },
    {
      id: 'c',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'gpt-x',
      choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
    },
    {
      id: 'c',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'gpt-x',
      choices: [],
      usage: {
        prompt_tokens: 100,
        completion_tokens: 7,
        total_tokens: 107,
        prompt_tokens_details: { cached_tokens: 40 },
      },
    },
    '[DONE]',
  ];

  it('streams text + tool calls and normalizes usage', async () => {
    const requests = stub([['/chat/completions', () => sse(chunks)]]);
    const events = await collect(
      openaiProvider.stream(
        {
          config: { apiKey: 'sk' },
          model: 'gpt-x',
          system: 's',
          messages: history,
          tools: [TOOL],
          maxOutputTokens: 100,
        },
        signal(),
      ),
    );
    expect(textOf(events)).toBe('Hi');
    expect(toolEnd(events)[0]?.toolCall).toEqual({
      id: 'call_a',
      name: 'read_file',
      input: { path: 'a.txt' },
    });
    expect(events.find((e) => e.type === 'usage')).toEqual({
      type: 'usage',
      usage: { inputTokens: 60, outputTokens: 7, cacheReadTokens: 40, cacheWriteTokens: 0 },
    });
    expect(events.at(-1)).toEqual({ type: 'done', stopReason: 'tool_use' });
    const body = requests[0]?.body as {
      max_completion_tokens?: number;
      messages: { role: string }[];
    };
    expect(body.max_completion_tokens).toBe(100);
    expect(body.messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool']);
  });

  it('openai-compatible uses the custom base URL and max_tokens', async () => {
    const requests = stub([['http://localhost:1234/v1/chat/completions', () => sse(chunks)]]);
    await collect(
      openaiCompatibleProvider.stream(
        {
          config: { baseUrl: 'http://localhost:1234/v1' },
          model: 'local',
          messages: history,
          maxOutputTokens: 50,
        },
        signal(),
      ),
    );
    const body = requests[0]?.body as { max_tokens?: number };
    expect(requests[0]?.url).toBe('http://localhost:1234/v1/chat/completions');
    expect(body.max_tokens).toBe(50);
  });

  it('filters non-chat models and fills context windows', async () => {
    stub([
      [
        '/models',
        () =>
          json({
            object: 'list',
            data: [
              { id: 'gpt-5', object: 'model' },
              { id: 'text-embedding-3-small', object: 'model' },
              { id: 'whisper-1', object: 'model' },
            ],
          }),
      ],
    ]);
    const models = await openaiProvider.listModels({ apiKey: 'k' });
    expect(models.map((m) => m.id)).toEqual(['gpt-5']);
    expect(models[0]?.contextWindow).toBe(400_000);
  });

  it('uses server-reported context lengths for compatible servers', async () => {
    stub([
      [
        '/models',
        () =>
          json({ object: 'list', data: [{ id: 'qwen', object: 'model', context_length: 65536 }] }),
      ],
    ]);
    const models = await openaiCompatibleProvider.listModels({ baseUrl: 'http://x/v1' });
    expect(models[0]?.contextWindow).toBe(65536);
  });
});

describe('gemini adapter', () => {
  it('streams function calls with thought signatures and echoes them back', async () => {
    const requests = stub([
      [
        ':streamGenerateContent',
        () =>
          sse([
            { candidates: [{ content: { role: 'model', parts: [{ text: 'Sure' }] } }] },
            {
              candidates: [
                {
                  content: {
                    role: 'model',
                    parts: [
                      {
                        functionCall: { name: 'read_file', args: { path: 'a.txt' } },
                        thoughtSignature: 'sig123',
                      },
                    ],
                  },
                  finishReason: 'STOP',
                },
              ],
              usageMetadata: {
                promptTokenCount: 30,
                candidatesTokenCount: 5,
                thoughtsTokenCount: 2,
                cachedContentTokenCount: 10,
              },
            },
          ]),
      ],
    ]);
    const events = await collect(
      geminiProvider.stream(
        {
          config: { apiKey: 'g' },
          model: 'gemini-x',
          system: 'sys',
          messages: history,
          tools: [TOOL],
        },
        signal(),
      ),
    );
    expect(textOf(events)).toBe('Sure');
    const call = toolEnd(events)[0]?.toolCall;
    expect(call).toMatchObject({
      name: 'read_file',
      input: { path: 'a.txt' },
      providerMetadata: { thoughtSignature: 'sig123' },
    });
    expect(events.find((e) => e.type === 'usage')).toEqual({
      type: 'usage',
      usage: { inputTokens: 20, outputTokens: 7, cacheReadTokens: 10, cacheWriteTokens: 0 },
    });
    expect(events.at(-1)).toEqual({ type: 'done', stopReason: 'tool_use' });
    const body = requests[0]?.body as {
      contents: { role: string; parts: Record<string, unknown>[] }[];
      systemInstruction?: unknown;
      tools?: { functionDeclarations: { name: string }[] }[];
    };
    expect(body.contents.map((c) => c.role)).toEqual(['user', 'model', 'user']);
    expect(body.contents[2]?.parts[0]).toHaveProperty('functionResponse');
    expect(body.tools?.[0]?.functionDeclarations[0]?.name).toBe('read_file');

    // Round-trip: a tool_call carrying a signature is sent back with it.
    const echoed: Message[] = [
      createMessage('user', 'x'),
      createMessage('assistant', [
        { type: 'tool_call', ...(call ?? { id: 'a', name: 'b', input: {} }) },
      ]),
    ];
    const req2 = installFetch([
      [
        ':streamGenerateContent',
        () =>
          sse([{ candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] }]),
      ],
    ]);
    await collect(
      geminiProvider.stream(
        { config: { apiKey: 'g' }, model: 'gemini-x', messages: echoed },
        signal(),
      ),
    );
    req2.restore();
    const b2 = req2.requests[0]?.body as { contents: { parts: Record<string, unknown>[] }[] };
    expect(b2.contents[1]?.parts[0]?.thoughtSignature).toBe('sig123');
  });
});

describe('ollama adapter', () => {
  const show = (caps: string[]) => () =>
    json({ capabilities: caps, model_info: { 'llama.context_length': 8192 } });

  it('uses native tool calling when the model supports it', async () => {
    const requests = stub([
      ['/api/show', show(['completion', 'tools'])],
      [
        '/api/chat',
        () =>
          ndjsonResponse([
            { message: { role: 'assistant', content: 'Ok ' } },
            {
              message: {
                role: 'assistant',
                content: '',
                tool_calls: [{ function: { name: 'read_file', arguments: { path: 'a.txt' } } }],
              },
            },
            {
              message: { role: 'assistant', content: '' },
              done: true,
              done_reason: 'stop',
              prompt_eval_count: 12,
              eval_count: 4,
            },
          ]),
      ],
    ]);
    const events = await collect(
      ollamaProvider.stream(
        { config: {}, model: 'llama', messages: history, tools: [TOOL] },
        signal(),
      ),
    );
    expect(textOf(events)).toBe('Ok ');
    expect(toolEnd(events)[0]?.toolCall).toMatchObject({
      name: 'read_file',
      input: { path: 'a.txt' },
    });
    expect(events.at(-1)).toEqual({ type: 'done', stopReason: 'tool_use' });
    const chat = requests.find((r) => r.url.endsWith('/api/chat'))?.body as {
      tools?: unknown[];
      options: { num_ctx: number };
      messages: { role: string; tool_name?: string }[];
    };
    expect(chat.tools).toHaveLength(1);
    expect(chat.options.num_ctx).toBe(8192);
    expect(chat.messages.at(-1)).toMatchObject({ role: 'tool', tool_name: 'read_file' });
  });

  it('falls back to the text tool protocol for models without native tools', async () => {
    const requests = stub([
      ['/api/show', show(['completion'])],
      [
        '/api/chat',
        () =>
          ndjsonResponse([
            { message: { content: 'I will read it. <tool_' } },
            {
              message: {
                content: 'call>{"name":"read_file","arguments":{"path":"b.txt"}}</tool_call>',
              },
            },
            {
              message: { content: '' },
              done: true,
              done_reason: 'stop',
              prompt_eval_count: 1,
              eval_count: 1,
            },
          ]),
      ],
    ]);
    const events = await collect(
      ollamaProvider.stream(
        { config: {}, model: 'tiny', messages: history, tools: [TOOL] },
        signal(),
      ),
    );
    expect(textOf(events)).toBe('I will read it. ');
    expect(toolEnd(events)[0]?.toolCall).toMatchObject({
      name: 'read_file',
      input: { path: 'b.txt' },
    });
    expect(events.at(-1)).toEqual({ type: 'done', stopReason: 'tool_use' });
    const chat = requests.find((r) => r.url.endsWith('/api/chat'))?.body as {
      tools?: unknown;
      messages: { role: string; content: string }[];
    };
    expect(chat.tools).toBeUndefined();
    expect(chat.messages[0]?.content).toContain('<tool_call>');
    expect(chat.messages.some((m) => m.content.includes('<tool_result name="read_file"'))).toBe(
      true,
    );
  });

  it('reports a clear offline error when Ollama is not running', async () => {
    stub([]);
    const events = await collect(
      ollamaProvider.stream(
        { config: { baseUrl: 'http://127.0.0.1:9' }, model: 'x', messages: history },
        signal(),
      ),
    );
    const last = events.at(-1);
    expect(last?.type === 'error' && last.error).toBeInstanceOf(OfflineError);
    expect(last?.type === 'error' && last.error.message).toContain('Ollama is not running');
  });

  it('reports missing models', async () => {
    stub([['/api/show', () => json({ error: "model 'nope' not found" }, 404)]]);
    const events = await collect(
      ollamaProvider.stream({ config: {}, model: 'nope', messages: history }, signal()),
    );
    const last = events.at(-1);
    expect(last?.type === 'error' && last.error).toBeInstanceOf(ModelNotFoundError);
  });

  it('lists installed completion models via /api/tags and /api/show', async () => {
    stub([
      [
        '/api/tags',
        () => json({ models: [{ name: 'llama3:latest' }, { name: 'nomic-embed-text:latest' }] }),
      ],
      [
        '/api/show',
        (r) =>
          json(
            (r.body as { model: string }).model.startsWith('nomic')
              ? { capabilities: ['embedding'] }
              : {
                  capabilities: ['completion', 'vision'],
                  model_info: { 'llama.context_length': 131072 },
                },
          ),
      ],
    ]);
    const models = await ollamaProvider.listModels({});
    expect(models.map((m) => m.id)).toEqual(['llama3:latest']);
    expect(models[0]).toMatchObject({ supportsVision: true, contextWindow: 32768 });
  });
});
