import {
  GoogleGenAI,
  type Content,
  type GenerateContentParameters,
  type Part,
  type Tool,
} from '@google/genai';
import type { Message, ModelInfo, Usage } from '@nexcode/shared';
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

const ID = 'gemini' as const;

export const geminiConfigSchema = z.object({
  apiKey: z.string().min(1, 'API key is required'),
  baseUrl: z.url().optional(),
});

function client(config: ProviderConfig): GoogleGenAI {
  if (!config.apiKey) {
    throw new InvalidApiKeyError(
      'A Google Gemini API key is required. Run "nexcode login gemini" or set GEMINI_API_KEY.',
      { providerId: ID },
    );
  }
  return new GoogleGenAI({
    apiKey: config.apiKey,
    ...(config.baseUrl ? { httpOptions: { baseUrl: config.baseUrl } } : {}),
  });
}

/** Converts shared messages to Gemini contents (tool results are user-role functionResponses). */
export function toGeminiContents(messages: Message[]): Content[] {
  const out: Content[] = [];
  // Gemini function responses are matched by name; remember names by call id.
  const names = new Map<string, string>();
  for (const m of messages) {
    const role = m.role === 'assistant' ? 'model' : 'user';
    const parts: Part[] = [];
    for (const p of m.content) {
      switch (p.type) {
        case 'text':
          if (p.text !== '') parts.push({ text: p.text });
          break;
        case 'image':
          parts.push({ inlineData: { mimeType: p.mediaType, data: p.data } });
          break;
        case 'tool_call': {
          names.set(p.id, p.name);
          const sig = p.providerMetadata?.thoughtSignature;
          parts.push({
            functionCall: { id: p.id, name: p.name, args: p.input },
            ...(typeof sig === 'string' ? { thoughtSignature: sig } : {}),
          });
          break;
        }
        case 'tool_result':
          parts.push({
            functionResponse: {
              id: p.toolCallId,
              name: names.get(p.toolCallId) ?? p.toolName,
              response: p.isError ? { error: p.content } : { output: p.content },
            },
          });
          break;
        case 'reasoning':
          break;
      }
    }
    if (parts.length === 0) continue;
    const prev = out[out.length - 1];
    if (prev && prev.role === role) prev.parts = [...(prev.parts ?? []), ...parts];
    else out.push({ role, parts });
  }
  return out;
}

function geminiTools(req: ChatRequest): Tool[] | undefined {
  return req.tools?.length
    ? [
        {
          functionDeclarations: req.tools.map((t) => ({
            name: t.name,
            description: t.description,
            parametersJsonSchema: t.inputSchema,
          })),
        },
      ]
    : undefined;
}

function buildParams(req: ChatRequest, signal?: AbortSignal): GenerateContentParameters {
  const tools = geminiTools(req);
  return {
    model: req.model,
    contents: toGeminiContents(req.messages),
    config: {
      ...(req.system ? { systemInstruction: req.system } : {}),
      ...(tools ? { tools } : {}),
      ...(req.maxOutputTokens ? { maxOutputTokens: req.maxOutputTokens } : {}),
      ...(signal ? { abortSignal: signal } : {}),
    },
  };
}

function mapStop(reason: string | undefined, sawToolCall: boolean): StopReason {
  if (sawToolCall) return 'tool_use';
  switch (reason) {
    case 'STOP':
      return 'end_turn';
    case 'MAX_TOKENS':
      return 'max_tokens';
    case 'SAFETY':
    case 'RECITATION':
    case 'BLOCKLIST':
    case 'PROHIBITED_CONTENT':
    case 'SPII':
      return 'refusal';
    default:
      return 'other';
  }
}

let callCounter = 0;

async function* rawStream(req: ChatRequest, signal: AbortSignal): AsyncGenerator<StreamEvent> {
  const stream = await client(req.config).models.generateContentStream(buildParams(req, signal));
  let usage: Usage | undefined;
  let finish: string | undefined;
  let sawToolCall = false;
  for await (const chunk of stream) {
    if (signal.aborted) break;
    const u = chunk.usageMetadata;
    if (u) {
      const cached = u.cachedContentTokenCount ?? 0;
      usage = {
        inputTokens: Math.max(0, (u.promptTokenCount ?? 0) - cached),
        outputTokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
        cacheReadTokens: cached,
        cacheWriteTokens: 0,
      };
    }
    const cand = chunk.candidates?.[0];
    if (cand?.finishReason) finish = cand.finishReason;
    for (const part of cand?.content?.parts ?? []) {
      if (part.thought) {
        if (part.text) yield { type: 'reasoning_delta', text: part.text };
        continue;
      }
      if (part.text) yield { type: 'text_delta', text: part.text };
      if (part.functionCall) {
        sawToolCall = true;
        const fc = part.functionCall;
        const id = fc.id ?? `gemini_call_${Date.now().toString(36)}_${String(++callCounter)}`;
        const name = fc.name ?? 'unknown';
        const args = JSON.stringify(fc.args ?? {});
        yield { type: 'tool_call_start', id, name };
        yield { type: 'tool_call_delta', id, argsDelta: args };
        yield {
          type: 'tool_call_end',
          toolCall: {
            id,
            name,
            input: fc.args ?? {},
            // Gemini 3 requires thought signatures to be echoed back with function calls.
            ...(part.thoughtSignature
              ? { providerMetadata: { thoughtSignature: part.thoughtSignature } }
              : {}),
          },
        };
      }
    }
  }
  if (usage) yield { type: 'usage', usage };
  yield { type: 'done', stopReason: mapStop(finish, sawToolCall) };
}

/** Models that only generate media or embeddings do not support function calling. */
const NO_TOOLS = /(image|tts|audio|embedding|aqa|imagen|veo|live)/i;

export const geminiProvider: LLMProvider = {
  id: ID,
  displayName: 'Google Gemini',
  status: 'available',
  metadata: {
    description: 'Gemini models via the Google AI (Gemini) API.',
    requiresApiKey: true,
    requiresBaseUrl: false,
    apiKeyUrl: 'https://aistudio.google.com/apikey',
    defaultModel: 'gemini-2.5-pro',
    local: false,
  },
  configSchema: geminiConfigSchema,

  async listModels(config, signal) {
    return withRetry(
      ID,
      async () => {
        const out: ModelInfo[] = [];
        const pager = await client(config).models.list({
          config: { pageSize: 100, ...(signal ? { abortSignal: signal } : {}) },
        });
        for await (const m of pager) {
          if (!m.supportedActions?.includes('generateContent')) continue;
          const id = (m.name ?? '').replace(/^models\//, '');
          if (!id) continue;
          out.push({
            id,
            ...(m.displayName ? { displayName: m.displayName } : {}),
            providerId: ID,
            contextWindow: m.inputTokenLimit ?? 1_000_000,
            ...(m.outputTokenLimit ? { maxOutputTokens: m.outputTokenLimit } : {}),
            supportsTools: !NO_TOOLS.test(id),
            supportsVision: true,
            supportsStreaming: true,
          });
        }
        return out;
      },
      { signal },
    );
  },

  async validate(config, signal): Promise<ValidationResult> {
    try {
      await client(config).models.list({
        config: { pageSize: 1, ...(signal ? { abortSignal: signal } : {}) },
      });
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
        client(req.config).models.countTokens({
          model: p.model,
          contents: p.contents,
          config: {
            ...(req.system ? { systemInstruction: req.system } : {}),
            ...(req.tools?.length ? { tools: geminiTools(req) } : {}),
            ...(signal ? { abortSignal: signal } : {}),
          },
        }),
      { signal },
    );
    return res.totalTokens ?? 0;
  },
};
