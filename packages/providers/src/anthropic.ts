import Anthropic from '@anthropic-ai/sdk';
import type { Message, ModelInfo, ReasoningPart, Usage } from '@nexcode/shared';
import { z } from 'zod';
import { InvalidApiKeyError, normalizeError } from './errors.js';
import { retryingStream, withRetry } from './retry.js';
import type {
  ChatRequest,
  LLMProvider,
  ProviderConfig,
  StopReason,
  StreamEvent,
  ValidationResult,
} from './types.js';
import { parseToolArguments } from './util.js';

const ID = 'anthropic' as const;
const DEFAULT_MAX_OUTPUT = 32_000;
const DEFAULT_CONTEXT = 200_000;

export const anthropicConfigSchema = z.object({
  apiKey: z.string().min(1, 'API key is required'),
  baseUrl: z.url().optional(),
});

function client(config: ProviderConfig): Anthropic {
  if (!config.apiKey) {
    throw new InvalidApiKeyError(
      'An Anthropic API key is required. Run "nexcode login anthropic" or set ANTHROPIC_API_KEY.',
      { providerId: ID },
    );
  }
  return new Anthropic({
    apiKey: config.apiKey,
    ...(config.baseUrl ? { baseURL: config.baseUrl } : {}),
    // Retries are handled uniformly by retryingStream / withRetry.
    maxRetries: 0,
  });
}

type AnthropicContent = Anthropic.ContentBlockParam;

/** Converts shared messages to Anthropic message params (tool results ride in user turns). */
export function toAnthropicMessages(messages: Message[]): Anthropic.MessageParam[] {
  const out: Anthropic.MessageParam[] = [];
  for (const m of messages) {
    const role: 'user' | 'assistant' = m.role === 'assistant' ? 'assistant' : 'user';
    const blocks: AnthropicContent[] = [];
    for (const p of m.content) {
      switch (p.type) {
        case 'text':
          if (p.text !== '') blocks.push({ type: 'text', text: p.text });
          break;
        case 'image':
          blocks.push({
            type: 'image',
            source: { type: 'base64', media_type: p.mediaType, data: p.data },
          });
          break;
        case 'tool_call':
          blocks.push({ type: 'tool_use', id: p.id, name: p.name, input: p.input });
          break;
        case 'tool_result':
          blocks.push({
            type: 'tool_result',
            tool_use_id: p.toolCallId,
            content: p.content,
            is_error: p.isError,
          });
          break;
        case 'reasoning': {
          // Thinking blocks must be passed back unchanged; only ones we produced.
          const block = p.providerMetadata?.block;
          if (p.providerId === ID && block && typeof block === 'object') {
            blocks.push(block as AnthropicContent);
          }
          break;
        }
      }
    }
    if (blocks.length === 0) continue;
    const prev = out[out.length - 1];
    if (prev && prev.role === role && Array.isArray(prev.content)) {
      prev.content.push(...blocks);
    } else {
      out.push({ role, content: blocks });
    }
  }
  return out;
}

function buildParams(req: ChatRequest) {
  const tools: Anthropic.ToolUnion[] = (req.tools ?? []).map((t, i, all) => ({
    name: t.name,
    description: t.description,
    input_schema: t.inputSchema,
    // Stream large tool inputs (file contents) as they are generated; the engine validates them.
    eager_input_streaming: true,
    // Cache breakpoint on the last tool caches the whole (stable) tool list.
    ...(i === all.length - 1 ? { cache_control: { type: 'ephemeral' as const } } : {}),
  }));
  const system: Anthropic.TextBlockParam[] | undefined = req.system
    ? [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }]
    : undefined;
  return {
    model: req.model,
    max_tokens: req.maxOutputTokens ?? DEFAULT_MAX_OUTPUT,
    messages: toAnthropicMessages(req.messages),
    ...(system ? { system } : {}),
    ...(tools.length ? { tools } : {}),
  };
}

function mapStop(reason: string | null | undefined): StopReason {
  switch (reason) {
    case 'end_turn':
    case 'stop_sequence':
    case 'pause_turn':
      return 'end_turn';
    case 'tool_use':
      return 'tool_use';
    case 'max_tokens':
    case 'model_context_window_exceeded':
      return 'max_tokens';
    case 'refusal':
      return 'refusal';
    default:
      return 'other';
  }
}

type OpenBlock =
  | { kind: 'text' }
  | { kind: 'tool'; id: string; name: string; json: string }
  | { kind: 'thinking'; text: string; signature: string }
  | { kind: 'other' };

async function* rawStream(req: ChatRequest, signal: AbortSignal): AsyncGenerator<StreamEvent> {
  const stream = await client(req.config).messages.create(
    { ...buildParams(req), stream: true },
    { signal },
  );
  const blocks = new Map<number, OpenBlock>();
  const usage: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  let stop: StopReason = 'other';
  for await (const ev of stream) {
    switch (ev.type) {
      case 'message_start': {
        const u = ev.message.usage;
        usage.inputTokens = u.input_tokens;
        usage.cacheReadTokens = u.cache_read_input_tokens ?? 0;
        usage.cacheWriteTokens = u.cache_creation_input_tokens ?? 0;
        usage.outputTokens = u.output_tokens;
        break;
      }
      case 'content_block_start': {
        const b = ev.content_block;
        if (b.type === 'text') {
          blocks.set(ev.index, { kind: 'text' });
          if (b.text) yield { type: 'text_delta', text: b.text };
        } else if (b.type === 'tool_use') {
          blocks.set(ev.index, { kind: 'tool', id: b.id, name: b.name, json: '' });
          yield { type: 'tool_call_start', id: b.id, name: b.name };
        } else if (b.type === 'thinking') {
          blocks.set(ev.index, { kind: 'thinking', text: b.thinking, signature: b.signature });
        } else if (b.type === 'redacted_thinking') {
          blocks.set(ev.index, { kind: 'other' });
          const part: ReasoningPart = {
            type: 'reasoning',
            text: '',
            providerId: ID,
            providerMetadata: { block: { type: 'redacted_thinking', data: b.data } },
          };
          yield { type: 'reasoning', part };
        } else {
          blocks.set(ev.index, { kind: 'other' });
        }
        break;
      }
      case 'content_block_delta': {
        const open = blocks.get(ev.index);
        const d = ev.delta;
        if (d.type === 'text_delta') {
          yield { type: 'text_delta', text: d.text };
        } else if (d.type === 'input_json_delta' && open?.kind === 'tool') {
          open.json += d.partial_json;
          yield { type: 'tool_call_delta', id: open.id, argsDelta: d.partial_json };
        } else if (d.type === 'thinking_delta' && open?.kind === 'thinking') {
          open.text += d.thinking;
          yield { type: 'reasoning_delta', text: d.thinking };
        } else if (d.type === 'signature_delta' && open?.kind === 'thinking') {
          open.signature += d.signature;
        }
        break;
      }
      case 'content_block_stop': {
        const open = blocks.get(ev.index);
        if (open?.kind === 'tool') {
          yield {
            type: 'tool_call_end',
            toolCall: parseToolArguments(open.id, open.name, open.json),
          };
        } else if (open?.kind === 'thinking') {
          yield {
            type: 'reasoning',
            part: {
              type: 'reasoning',
              text: open.text,
              providerId: ID,
              providerMetadata: {
                block: { type: 'thinking', thinking: open.text, signature: open.signature },
              },
            },
          };
        }
        blocks.delete(ev.index);
        break;
      }
      case 'message_delta': {
        stop = mapStop(ev.delta.stop_reason);
        usage.outputTokens = ev.usage.output_tokens;
        if (ev.usage.input_tokens != null) usage.inputTokens = ev.usage.input_tokens;
        if (ev.usage.cache_read_input_tokens != null)
          usage.cacheReadTokens = ev.usage.cache_read_input_tokens;
        if (ev.usage.cache_creation_input_tokens != null)
          usage.cacheWriteTokens = ev.usage.cache_creation_input_tokens;
        break;
      }
      case 'message_stop':
        break;
    }
  }
  yield { type: 'usage', usage };
  yield { type: 'done', stopReason: stop };
}

function toModelInfo(m: Anthropic.ModelInfo): ModelInfo {
  return {
    id: m.id,
    displayName: m.display_name,
    providerId: ID,
    contextWindow: m.max_input_tokens ?? DEFAULT_CONTEXT,
    ...(m.max_tokens ? { maxOutputTokens: m.max_tokens } : {}),
    supportsTools: true,
    supportsVision: m.capabilities?.image_input.supported ?? true,
    supportsStreaming: true,
  };
}

export const anthropicProvider: LLMProvider = {
  id: ID,
  displayName: 'Anthropic',
  status: 'available',
  metadata: {
    description: 'Claude models via the Anthropic API.',
    requiresApiKey: true,
    requiresBaseUrl: false,
    apiKeyUrl: 'https://console.anthropic.com/settings/keys',
    defaultModel: 'claude-opus-5-5',
    local: false,
  },
  configSchema: anthropicConfigSchema,

  async listModels(config, signal) {
    return withRetry(
      ID,
      async () => {
        const out: ModelInfo[] = [];
        for await (const m of client(config).models.list({ limit: 100 }, { signal })) {
          if (m.lifecycle === 'retired') continue;
          out.push(toModelInfo(m));
        }
        return out;
      },
      { signal },
    );
  },

  async validate(config, signal): Promise<ValidationResult> {
    try {
      await client(config).models.list({ limit: 1 }, { signal });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: normalizeError(err, ID, { signal }).message };
    }
  },

  stream(req, signal) {
    return retryingStream(ID, () => rawStream(req, signal), { signal, model: req.model });
  },

  async countTokens(req, signal) {
    const p = buildParams(req);
    const res = await withRetry(
      ID,
      () =>
        client(req.config).messages.countTokens(
          {
            model: p.model,
            messages: p.messages,
            ...(p.system ? { system: p.system } : {}),
            ...(p.tools ? { tools: p.tools } : {}),
          },
          { signal },
        ),
      { signal },
    );
    return res.input_tokens;
  },
};
