import type { Message, ModelInfo, Usage } from '@nexcode/shared';
import { z } from 'zod';
import { errorFromHttp, ModelNotFoundError, normalizeError, OfflineError } from './errors.js';
import { retryingStream, withRetry } from './retry.js';
import {
  messagesToTextProtocol,
  textToolProtocolPrompt,
  TextToolCallParser,
} from './text-tools.js';
import { estimateRequestTokens } from './tokens.js';
import type {
  ChatRequest,
  LLMProvider,
  ProviderConfig,
  StopReason,
  StreamEvent,
  ValidationResult,
} from './types.js';
import { parseToolArguments, trimTrailingSlash } from './util.js';

const ID = 'ollama' as const;
export const OLLAMA_DEFAULT_BASE_URL = 'http://localhost:11434';
/** Default num_ctx requested when the user has not configured one (Ollama's own default is small). */
const DEFAULT_NUM_CTX = 32_768;

export const ollamaConfigSchema = z.object({
  baseUrl: z.url().default(OLLAMA_DEFAULT_BASE_URL),
  contextLength: z.number().int().positive().optional(),
});

function baseUrl(config: ProviderConfig): string {
  return trimTrailingSlash(config.baseUrl ?? OLLAMA_DEFAULT_BASE_URL);
}

function offlineHint(config: ProviderConfig): string {
  return `Ollama is not running at ${baseUrl(config)}. Start it with "ollama serve" or open the Ollama app.`;
}

async function ollamaFetch(
  config: ProviderConfig,
  path: string,
  init: RequestInit & { model?: string },
): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${baseUrl(config)}${path}`, {
      ...init,
      headers: { 'content-type': 'application/json' },
    });
  } catch (err) {
    throw normalizeError(err, ID, {
      signal: init.signal ?? undefined,
      offlineHint: offlineHint(config),
    });
  }
  if (!res.ok) {
    let message = res.statusText;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // keep statusText
    }
    if (res.status === 404 && init.model) {
      throw new ModelNotFoundError(
        `Model "${init.model}" is not installed in Ollama. Run "ollama pull ${init.model}". (${message})`,
        { providerId: ID, status: 404 },
      );
    }
    throw errorFromHttp({ providerId: ID, status: res.status, message, model: init.model });
  }
  return res;
}

interface OllamaShow {
  capabilities?: string[];
  model_info?: Record<string, unknown>;
  details?: { family?: string };
}

interface ModelCaps {
  tools: boolean;
  vision: boolean;
  completion: boolean;
  contextLength: number | undefined;
}

const capsCache = new Map<string, Promise<ModelCaps>>();

export async function getOllamaModelCaps(
  config: ProviderConfig,
  model: string,
  signal?: AbortSignal,
): Promise<ModelCaps> {
  const key = `${baseUrl(config)}|${model}`;
  let p = capsCache.get(key);
  if (!p) {
    p = (async () => {
      const res = await ollamaFetch(config, '/api/show', {
        method: 'POST',
        body: JSON.stringify({ model }),
        model,
        ...(signal ? { signal } : {}),
      });
      const show = (await res.json()) as OllamaShow;
      const caps = show.capabilities ?? [];
      const ctxEntry = Object.entries(show.model_info ?? {}).find(([k]) =>
        k.endsWith('.context_length'),
      );
      return {
        tools: caps.includes('tools'),
        vision: caps.includes('vision'),
        // Older Ollama versions omit capabilities entirely; assume a completion model then.
        completion: caps.length === 0 || caps.includes('completion'),
        contextLength: typeof ctxEntry?.[1] === 'number' ? ctxEntry[1] : undefined,
      };
    })();
    capsCache.set(key, p);
    p.catch(() => capsCache.delete(key));
  }
  return p;
}

/** Clears cached /api/show data (e.g. after the user pulls or removes a model). */
export function clearOllamaCapsCache(): void {
  capsCache.clear();
}

interface OllamaMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  images?: string[];
  tool_calls?: { function: { name: string; arguments: Record<string, unknown> } }[];
  tool_name?: string;
}

export function toOllamaMessages(system: string | undefined, messages: Message[]): OllamaMessage[] {
  const out: OllamaMessage[] = [];
  if (system) out.push({ role: 'system', content: system });
  for (const m of messages) {
    if (m.role === 'assistant') {
      const text = m.content
        .filter((p) => p.type === 'text')
        .map((p) => p.text)
        .join('');
      const calls = m.content.flatMap((p) =>
        p.type === 'tool_call' ? [{ function: { name: p.name, arguments: p.input } }] : [],
      );
      out.push({
        role: 'assistant',
        content: text,
        ...(calls.length ? { tool_calls: calls } : {}),
      });
      continue;
    }
    const texts: string[] = [];
    const images: string[] = [];
    for (const p of m.content) {
      if (p.type === 'tool_result') {
        out.push({ role: 'tool', content: p.content, tool_name: p.toolName });
      } else if (p.type === 'text') texts.push(p.text);
      else if (p.type === 'image') images.push(p.data);
    }
    if (texts.length || images.length) {
      out.push({ role: 'user', content: texts.join('\n'), ...(images.length ? { images } : {}) });
    }
  }
  return out;
}

interface OllamaChunk {
  message?: {
    content?: string;
    thinking?: string;
    tool_calls?: { id?: string; function: { name: string; arguments: unknown } }[];
  };
  done?: boolean;
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  error?: string;
}

async function* ndjson(body: ReadableStream<Uint8Array>): AsyncGenerator<OllamaChunk> {
  const decoder = new TextDecoder();
  let buf = '';
  for await (const bytes of body as unknown as AsyncIterable<Uint8Array>) {
    buf += decoder.decode(bytes, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) yield JSON.parse(line) as OllamaChunk;
    }
  }
  const tail = (buf + decoder.decode()).trim();
  if (tail) yield JSON.parse(tail) as OllamaChunk;
}

let callSeq = 0;
const newCallId = (): string => `ollama_call_${Date.now().toString(36)}_${String(++callSeq)}`;

async function* rawStream(req: ChatRequest, signal: AbortSignal): AsyncGenerator<StreamEvent> {
  const caps = await getOllamaModelCaps(req.config, req.model, signal);
  const tools = req.tools ?? [];
  const textProtocol = tools.length > 0 && !caps.tools;
  const system = textProtocol
    ? [req.system, textToolProtocolPrompt(tools)].filter(Boolean).join('\n\n')
    : req.system;
  const messages = textProtocol ? messagesToTextProtocol(req.messages) : req.messages;
  const numCtx =
    req.config.contextLength ?? Math.min(caps.contextLength ?? DEFAULT_NUM_CTX, DEFAULT_NUM_CTX);

  const res = await ollamaFetch(req.config, '/api/chat', {
    method: 'POST',
    signal,
    model: req.model,
    body: JSON.stringify({
      model: req.model,
      stream: true,
      messages: toOllamaMessages(system, messages),
      ...(!textProtocol && tools.length
        ? {
            tools: tools.map((t) => ({
              type: 'function',
              function: { name: t.name, description: t.description, parameters: t.inputSchema },
            })),
          }
        : {}),
      options: {
        num_ctx: numCtx,
        ...(req.maxOutputTokens ? { num_predict: req.maxOutputTokens } : {}),
      },
    }),
  });
  if (!res.body) throw new OfflineError('Ollama returned an empty response.', { providerId: ID });

  const parser = textProtocol ? new TextToolCallParser() : undefined;
  let sawTool = false;
  let stop: StopReason = 'other';
  let usage: Usage | undefined;

  const emitText = function* (text: string): Generator<StreamEvent> {
    if (!parser) {
      yield { type: 'text_delta', text };
      return;
    }
    for (const c of parser.push(text)) yield* emitChunk(c);
  };
  const emitChunk = function* (
    c: ReturnType<TextToolCallParser['push']>[number],
  ): Generator<StreamEvent> {
    if (c.type === 'text') {
      yield { type: 'text_delta', text: c.text };
      return;
    }
    sawTool = true;
    const id = newCallId();
    const args = JSON.stringify(c.call.arguments);
    yield { type: 'tool_call_start', id, name: c.call.name };
    yield { type: 'tool_call_delta', id, argsDelta: args };
    yield {
      type: 'tool_call_end',
      toolCall: c.call.invalid
        ? {
            id,
            name: c.call.name,
            input: {},
            providerMetadata: { invalidArguments: c.call.invalid },
          }
        : { id, name: c.call.name, input: c.call.arguments },
    };
  };

  for await (const chunk of ndjson(res.body)) {
    if (chunk.error)
      throw errorFromHttp({ providerId: ID, status: undefined, message: chunk.error });
    const msg = chunk.message;
    if (msg?.thinking) yield { type: 'reasoning_delta', text: msg.thinking };
    if (msg?.content) yield* emitText(msg.content);
    for (const tc of msg?.tool_calls ?? []) {
      sawTool = true;
      const id = tc.id ?? newCallId();
      const rawArgs =
        typeof tc.function.arguments === 'string'
          ? tc.function.arguments
          : JSON.stringify(tc.function.arguments ?? {});
      yield { type: 'tool_call_start', id, name: tc.function.name };
      yield { type: 'tool_call_delta', id, argsDelta: rawArgs };
      yield { type: 'tool_call_end', toolCall: parseToolArguments(id, tc.function.name, rawArgs) };
    }
    if (chunk.done) {
      usage = {
        inputTokens: chunk.prompt_eval_count ?? 0,
        outputTokens: chunk.eval_count ?? 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      };
      stop = chunk.done_reason === 'length' ? 'max_tokens' : 'end_turn';
    }
  }
  if (parser) for (const c of parser.finish()) yield* emitChunk(c);
  if (sawTool && stop !== 'max_tokens') stop = 'tool_use';
  if (usage) yield { type: 'usage', usage };
  yield { type: 'done', stopReason: stop };
}

interface OllamaTags {
  models?: { name: string; model?: string; size?: number }[];
}

/** Returns true when an Ollama server answers at the configured (or default) base URL. */
export async function detectOllama(
  config: ProviderConfig = {},
  timeoutMs = 1_500,
): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl(config)}/api/version`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export const ollamaProvider: LLMProvider = {
  id: ID,
  displayName: 'Ollama',
  status: 'available',
  metadata: {
    description: 'Run open models locally with Ollama — works fully offline.',
    requiresApiKey: false,
    requiresBaseUrl: false,
    defaultBaseUrl: OLLAMA_DEFAULT_BASE_URL,
    local: true,
  },
  configSchema: ollamaConfigSchema,

  async listModels(config, signal) {
    return withRetry(
      ID,
      async () => {
        const res = await ollamaFetch(config, '/api/tags', {
          method: 'GET',
          ...(signal ? { signal } : {}),
        });
        const tags = (await res.json()) as OllamaTags;
        const infos = await Promise.all(
          (tags.models ?? []).map(async (m): Promise<ModelInfo | undefined> => {
            const caps = await getOllamaModelCaps(config, m.name, signal);
            if (!caps.completion) return undefined;
            return {
              id: m.name,
              providerId: ID,
              contextWindow:
                config.contextLength ??
                Math.min(caps.contextLength ?? DEFAULT_NUM_CTX, DEFAULT_NUM_CTX),
              // Models without native tools still get tools via the text protocol.
              supportsTools: true,
              supportsVision: caps.vision,
              supportsStreaming: true,
            };
          }),
        );
        return infos.filter((m): m is ModelInfo => m !== undefined);
      },
      { signal },
    );
  },

  async validate(config, signal): Promise<ValidationResult> {
    try {
      await ollamaFetch(config, '/api/version', { method: 'GET', ...(signal ? { signal } : {}) });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: normalizeError(err, ID, { signal }).message };
    }
  },

  stream(req, signal) {
    return retryingStream(ID, () => rawStream(req, signal), {
      signal,
      model: req.model,
      offlineHint: offlineHint(req.config),
    });
  },

  // Ollama exposes no tokenizer endpoint; this is a character-based estimate.
  countTokens(req) {
    return Promise.resolve(estimateRequestTokens(req));
  },
};
