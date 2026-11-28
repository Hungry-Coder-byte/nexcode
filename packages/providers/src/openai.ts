import type { Message, ModelInfo, ProviderId, Usage } from '@nexcode/shared';
import OpenAI from 'openai';
import { z } from 'zod';
import { InvalidApiKeyError, normalizeError } from './errors.js';
import { retryingStream, withRetry } from './retry.js';
import { countOpenAITokens } from './tokens.js';
import type {
  ChatRequest,
  LLMProvider,
  ProviderConfig,
  StopReason,
  StreamEvent,
  ValidationResult,
} from './types.js';
import { dataUrl, parseToolArguments } from './util.js';

type ChatParam = OpenAI.Chat.Completions.ChatCompletionMessageParam;

/** Converts shared messages to Chat Completions messages. */
export function toOpenAIMessages(system: string | undefined, messages: Message[]): ChatParam[] {
  const out: ChatParam[] = [];
  if (system) out.push({ role: 'system', content: system });
  for (const m of messages) {
    if (m.role === 'assistant') {
      const text = m.content
        .filter((p) => p.type === 'text')
        .map((p) => p.text)
        .join('');
      const toolCalls = m.content.flatMap((p) =>
        p.type === 'tool_call'
          ? [
              {
                id: p.id,
                type: 'function' as const,
                function: { name: p.name, arguments: JSON.stringify(p.input) },
              },
            ]
          : [],
      );
      out.push({
        role: 'assistant',
        content: text === '' ? null : text,
        ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
      });
      continue;
    }
    const userParts: OpenAI.Chat.Completions.ChatCompletionContentPart[] = [];
    for (const p of m.content) {
      if (p.type === 'tool_result') {
        out.push({ role: 'tool', tool_call_id: p.toolCallId, content: p.content });
      } else if (p.type === 'text') {
        userParts.push({ type: 'text', text: p.text });
      } else if (p.type === 'image') {
        userParts.push({ type: 'image_url', image_url: { url: dataUrl(p.mediaType, p.data) } });
      }
    }
    if (userParts.length) {
      const only = userParts[0];
      out.push({
        role: 'user',
        content: userParts.length === 1 && only?.type === 'text' ? only.text : userParts,
      });
    }
  }
  return out;
}

function mapStop(reason: string | null | undefined): StopReason {
  switch (reason) {
    case 'stop':
      return 'end_turn';
    case 'tool_calls':
    case 'function_call':
      return 'tool_use';
    case 'length':
      return 'max_tokens';
    case 'content_filter':
      return 'refusal';
    default:
      return 'other';
  }
}

/*
 * OpenAI's /v1/models endpoint returns only model ids — no context window or capability data.
 * This curated table (by id prefix, longest match wins) fills in those fields. Unknown models
 * fall back to a conservative 128k window. Update when OpenAI ships new model families.
 */
const OPENAI_CONTEXT: { prefix: string; context: number; vision: boolean }[] = [
  { prefix: 'gpt-5', context: 400_000, vision: true },
  { prefix: 'gpt-4.1', context: 1_047_576, vision: true },
  { prefix: 'gpt-4o', context: 128_000, vision: true },
  { prefix: 'gpt-4-turbo', context: 128_000, vision: true },
  { prefix: 'gpt-4', context: 8_192, vision: false },
  { prefix: 'gpt-3.5-turbo', context: 16_385, vision: false },
  { prefix: 'o1', context: 200_000, vision: true },
  { prefix: 'o3', context: 200_000, vision: true },
  { prefix: 'o4', context: 200_000, vision: true },
  { prefix: 'codex', context: 400_000, vision: true },
  { prefix: 'chatgpt-4o', context: 128_000, vision: true },
];

const NON_CHAT =
  /(embedding|whisper|tts|dall-e|davinci|babbage|moderation|image|audio|realtime|transcribe|search|computer-use|sora)/i;

export function openAIModelInfo(id: string, providerId: ProviderId = 'openai'): ModelInfo {
  const match = OPENAI_CONTEXT.filter((e) => id.startsWith(e.prefix)).sort(
    (a, b) => b.prefix.length - a.prefix.length,
  )[0];
  return {
    id,
    providerId,
    contextWindow: match?.context ?? 128_000,
    supportsTools: true,
    supportsVision: match?.vision ?? false,
    supportsStreaming: true,
  };
}

interface OpenAIFlavor {
  id: ProviderId;
  displayName: string;
  /** OpenAI proper requires max_completion_tokens; compatible servers expect max_tokens. */
  useMaxCompletionTokens: boolean;
  requireKey: boolean;
  defaultBaseUrl?: string;
}

function makeClient(flavor: OpenAIFlavor, config: ProviderConfig): OpenAI {
  if (flavor.requireKey && !config.apiKey) {
    throw new InvalidApiKeyError(
      `An ${flavor.displayName} API key is required. Run "nexcode login ${flavor.id}" or set OPENAI_API_KEY.`,
      {
        providerId: flavor.id,
      },
    );
  }
  const baseURL = config.baseUrl ?? flavor.defaultBaseUrl;
  return new OpenAI({
    // Local OpenAI-compatible servers (LM Studio, vLLM) often accept any key.
    apiKey: config.apiKey ?? 'not-needed',
    ...(baseURL ? { baseURL } : {}),
    maxRetries: 0,
  });
}

async function* rawStream(
  flavor: OpenAIFlavor,
  req: ChatRequest,
  signal: AbortSignal,
): AsyncGenerator<StreamEvent> {
  const tools = (req.tools ?? []).map((t) => ({
    type: 'function' as const,
    function: { name: t.name, description: t.description, parameters: t.inputSchema },
  }));
  const maxTokens = req.maxOutputTokens
    ? flavor.useMaxCompletionTokens
      ? { max_completion_tokens: req.maxOutputTokens }
      : { max_tokens: req.maxOutputTokens }
    : {};
  const stream = await makeClient(flavor, req.config).chat.completions.create(
    {
      model: req.model,
      messages: toOpenAIMessages(req.system, req.messages),
      stream: true,
      stream_options: { include_usage: true },
      ...(tools.length ? { tools } : {}),
      ...maxTokens,
    },
    { signal },
  );

  const calls = new Map<number, { id: string; name: string; args: string; started: boolean }>();
  let stop: StopReason = 'other';
  let usage: Usage | undefined;

  const flush = function* (): Generator<StreamEvent> {
    for (const c of [...calls.values()]) {
      if (!c.started) yield { type: 'tool_call_start', id: c.id, name: c.name };
      yield { type: 'tool_call_end', toolCall: parseToolArguments(c.id, c.name, c.args) };
    }
    calls.clear();
  };

  for await (const chunk of stream) {
    if (chunk.usage) {
      const cached = chunk.usage.prompt_tokens_details?.cached_tokens ?? 0;
      usage = {
        inputTokens: Math.max(0, chunk.usage.prompt_tokens - cached),
        outputTokens: chunk.usage.completion_tokens,
        cacheReadTokens: cached,
        cacheWriteTokens: 0,
      };
    }
    const choice = chunk.choices[0];
    if (!choice) continue;
    const delta = choice.delta as typeof choice.delta & { reasoning_content?: string | null };
    if (delta.reasoning_content) yield { type: 'reasoning_delta', text: delta.reasoning_content };
    if (delta.content) yield { type: 'text_delta', text: delta.content };
    for (const tc of delta.tool_calls ?? []) {
      let c = calls.get(tc.index);
      if (!c) {
        c = {
          id: tc.id ?? `call_${String(tc.index)}_${Date.now().toString(36)}`,
          name: '',
          args: '',
          started: false,
        };
        calls.set(tc.index, c);
      }
      if (tc.id) c.id = tc.id;
      if (tc.function?.name) c.name += tc.function.name;
      if (!c.started && c.name) {
        c.started = true;
        yield { type: 'tool_call_start', id: c.id, name: c.name };
      }
      if (tc.function?.arguments) {
        c.args += tc.function.arguments;
        if (c.started)
          yield { type: 'tool_call_delta', id: c.id, argsDelta: tc.function.arguments };
      }
    }
    if (choice.finish_reason) {
      stop = mapStop(choice.finish_reason);
      yield* flush();
    }
  }
  yield* flush();
  if (usage) yield { type: 'usage', usage };
  yield { type: 'done', stopReason: stop };
}

interface CompatModel {
  id: string;
  context_length?: number;
  max_model_len?: number;
  context_window?: number;
}

function createOpenAIStyleProvider(
  flavor: OpenAIFlavor,
  extras: Pick<LLMProvider, 'metadata' | 'configSchema'>,
): LLMProvider {
  return {
    id: flavor.id,
    displayName: flavor.displayName,
    status: 'available',
    ...extras,

    async listModels(config, signal) {
      return withRetry(
        flavor.id,
        async () => {
          const out: ModelInfo[] = [];
          for await (const m of makeClient(flavor, config).models.list({ signal })) {
            if (flavor.id === 'openai') {
              if (NON_CHAT.test(m.id)) continue;
              out.push(openAIModelInfo(m.id));
            } else {
              // OpenRouter reports context_length, vLLM max_model_len; others report nothing.
              const extra = m as unknown as CompatModel;
              const info = openAIModelInfo(m.id, flavor.id);
              const ctx = extra.context_length ?? extra.max_model_len ?? extra.context_window;
              out.push(ctx ? { ...info, contextWindow: ctx } : info);
            }
          }
          return out.sort((a, b) => a.id.localeCompare(b.id));
        },
        { signal },
      );
    },

    async validate(config, signal): Promise<ValidationResult> {
      try {
        await makeClient(flavor, config).models.list({ signal });
        return { ok: true };
      } catch (err) {
        return { ok: false, error: normalizeError(err, flavor.id, { signal }).message };
      }
    },

    stream(req, signal) {
      return retryingStream(flavor.id, () => rawStream(flavor, req, signal), {
        signal,
        model: req.model,
        ...(flavor.id === 'openai-compatible'
          ? { offlineHint: `Could not reach ${req.config.baseUrl ?? 'the server'}.` }
          : {}),
      });
    },

    // OpenAI offers no token-counting endpoint for chat; o200k_base BPE is exact for current
    // OpenAI models and a close approximation for OpenAI-compatible servers.
    countTokens(req) {
      return Promise.resolve(countOpenAITokens(req));
    },
  };
}

export const openaiConfigSchema = z.object({
  apiKey: z.string().min(1, 'API key is required'),
  baseUrl: z.url().optional(),
});

export const openaiCompatibleConfigSchema = z.object({
  baseUrl: z.url('A base URL such as http://localhost:1234/v1 is required'),
  apiKey: z.string().optional(),
});

export const openaiProvider = createOpenAIStyleProvider(
  { id: 'openai', displayName: 'OpenAI', useMaxCompletionTokens: true, requireKey: true },
  {
    configSchema: openaiConfigSchema,
    metadata: {
      description: 'GPT and o-series models via the OpenAI API.',
      requiresApiKey: true,
      requiresBaseUrl: false,
      apiKeyUrl: 'https://platform.openai.com/api-keys',
      defaultModel: 'gpt-5',
      local: false,
    },
  },
);

export const openaiCompatibleProvider = createOpenAIStyleProvider(
  {
    id: 'openai-compatible',
    displayName: 'OpenAI-compatible',
    useMaxCompletionTokens: false,
    requireKey: false,
  },
  {
    configSchema: openaiCompatibleConfigSchema,
    metadata: {
      description:
        'Any server implementing the OpenAI Chat Completions API — LM Studio, vLLM, OpenRouter, Groq, Together and more.',
      requiresApiKey: false,
      requiresBaseUrl: true,
      local: false,
    },
  },
);
