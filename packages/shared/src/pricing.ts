import { z } from 'zod';
import type { Message, Usage } from './schemas.js';

/** USD per 1M tokens. */
export const ModelPriceSchema = z.object({
  input: z.number().nonnegative(),
  output: z.number().nonnegative(),
  /** Cached input read back (defaults to `input`). */
  cacheRead: z.number().nonnegative().optional(),
  /** Input written to the cache (defaults to `input`). */
  cacheWrite: z.number().nonnegative().optional(),
  /** Higher rates once a request's prompt exceeds `threshold` tokens. */
  longContext: z
    .object({
      threshold: z.number().int().positive(),
      input: z.number().nonnegative(),
      output: z.number().nonnegative(),
      cacheRead: z.number().nonnegative().optional(),
      cacheWrite: z.number().nonnegative().optional(),
    })
    .optional(),
});
export type ModelPrice = z.infer<typeof ModelPriceSchema>;

/** Date the built-in prices were checked against the providers' published price lists. */
export const PRICES_CHECKED = '2026-11-30';

const anthropic = (input: number, output: number, cacheRead: number): ModelPrice => ({
  input,
  output,
  cacheRead,
  // 5-minute cache writes cost 1.25x input on every current Claude model.
  cacheWrite: input * 1.25,
});
const cached = (
  input: number,
  cacheRead: number,
  output: number,
  long?: [input: number, cacheRead: number, output: number, threshold: number],
): ModelPrice => ({
  input,
  output,
  cacheRead,
  ...(long
    ? {
        longContext: {
          threshold: long[3],
          input: long[0],
          cacheRead: long[1],
          output: long[2],
        },
      }
    : {}),
});
const openaiLong = (input: number, cacheRead: number, output: number): ModelPrice =>
  cached(input, cacheRead, output, [input * 2, cacheRead * 2, output * 1.5, 272_000]);

/**
 * Built-in standard-tier prices, keyed `provider/model`. Sources: Anthropic, OpenAI and Google
 * pricing pages (see PRICES_CHECKED). Anything missing or changed can be set in settings
 * (`pricing`), which always wins.
 */
export const BUILTIN_PRICES: Record<string, ModelPrice> = {
  // Anthropic
  'anthropic/claude-fable-5-2': anthropic(8, 40, 0.2),
  'anthropic/claude-mythos-5-2': anthropic(8, 40, 0.2),
  'anthropic/claude-fable-5-1': anthropic(10, 50, 0.25),
  'anthropic/claude-mythos-5-1': anthropic(10, 50, 0.25),
  'anthropic/claude-fable-5': anthropic(10, 50, 1),
  'anthropic/claude-mythos-5': anthropic(10, 50, 1),
  'anthropic/claude-opus-5-5': anthropic(4, 20, 0.2),
  'anthropic/claude-opus-5': anthropic(5, 25, 0.5),
  'anthropic/claude-opus-4-8': anthropic(5, 25, 0.5),
  'anthropic/claude-opus-4-7': anthropic(5, 25, 0.5),
  'anthropic/claude-opus-4-6': anthropic(5, 25, 0.5),
  'anthropic/claude-sonnet-5-5': anthropic(2, 10, 0.1),
  'anthropic/claude-sonnet-5': anthropic(2, 10, 0.2),
  'anthropic/claude-sonnet-4-6': anthropic(3, 15, 0.3),
  'anthropic/claude-haiku-5-5': {
    ...anthropic(0.1, 0.5, 0.01),
    longContext: {
      threshold: 100_000,
      input: 0.5,
      output: 2.5,
      cacheRead: 0.05,
      cacheWrite: 0.625,
    },
  },
  'anthropic/claude-haiku-4-5': anthropic(1, 5, 0.1),
  // OpenAI (long context: prompts over 272K tokens)
  'openai/gpt-6.2-astra': cached(8, 0.4, 40, [16, 0.8, 60, 272_000]),
  'openai/gpt-6.2-sol': openaiLong(2, 0.1, 10),
  'openai/gpt-6-astra': cached(10, 1, 50, [20, 2, 75, 272_000]),
  'openai/gpt-6.1-sol': openaiLong(2, 0.1, 10),
  'openai/gpt-6.1-terra': openaiLong(1, 0.05, 5),
  'openai/gpt-6-luna': openaiLong(0.1, 0.01, 0.5),
  'openai/gpt-6-sol': openaiLong(2, 0.2, 10),
  'openai/gpt-5.6-sol': openaiLong(4, 0.4, 20),
  'openai/gpt-5.6-terra': cached(2, 0.2, 12, [4, 0.4, 18, 272_000]),
  'openai/gpt-5.6-luna': cached(0.2, 0.02, 1.2, [0.4, 0.04, 1.8, 272_000]),
  'openai/gpt-5.5': openaiLong(5, 0.5, 30),
  'openai/gpt-5.5-pro': cached(30, 30, 180, [60, 60, 270, 272_000]),
  'openai/gpt-5.4': openaiLong(2.5, 0.25, 15),
  'openai/gpt-5.4-pro': cached(30, 30, 180, [60, 60, 270, 272_000]),
  'openai/gpt-5.4-mini': cached(0.75, 0.075, 4.5),
  'openai/gpt-5.4-nano': cached(0.2, 0.02, 1.25),
  'openai/gpt-5.2': cached(1.75, 0.175, 14),
  'openai/gpt-5.2-pro': cached(21, 21, 168),
  'openai/gpt-5.1': cached(1.25, 0.125, 10),
  'openai/gpt-5': cached(1.25, 0.125, 10),
  'openai/gpt-5-mini': cached(0.25, 0.025, 2),
  'openai/gpt-5-nano': cached(0.05, 0.005, 0.4),
  'openai/gpt-5-pro': cached(15, 15, 120),
  'openai/gpt-4.1': cached(2, 0.5, 8),
  'openai/gpt-4.1-mini': cached(0.4, 0.1, 1.6),
  'openai/gpt-4o': cached(2.5, 1.25, 10),
  'openai/gpt-4o-mini': cached(0.15, 0.075, 0.6),
  'openai/o3-pro': cached(20, 20, 80),
  'openai/o3': cached(2, 0.5, 8),
  // Google Gemini (paid tier; long context: prompts over 200K tokens)
  'gemini/gemini-4-carbon': cached(4, 0.2, 20),
  'gemini/gemini-4-argon': cached(4, 0.2, 20),
  'gemini/gemini-4-neon': cached(3, 0.15, 15),
  'gemini/gemini-4-hydrogen': cached(1.5, 0.075, 7.5),
  'gemini/gemini-3.8-flash': cached(0.75, 0.075, 3.75),
  'gemini/gemini-3.6-flash': cached(0.75, 0.075, 3.75),
  'gemini/gemini-3.5-flash-lite': cached(0.3, 0.03, 2.5),
  'gemini/gemini-3.1-flash-lite': cached(0.25, 0.025, 1.5),
  'gemini/gemini-3.1-pro-preview': cached(2, 0.2, 12, [4, 0.4, 18, 200_000]),
  'gemini/gemini-3-flash-preview': cached(0.5, 0.05, 3),
  'gemini/gemini-2.5-pro': cached(1.25, 0.125, 10, [2.5, 0.25, 15, 200_000]),
  'gemini/gemini-2.5-flash': cached(0.3, 0.03, 2.5),
  'gemini/gemini-2.5-flash-lite': cached(0.1, 0.01, 0.4),
};

const FREE: ModelPrice = { input: 0, output: 0 };

/** `provider/model`, the key used for prices and recorded on assistant messages. */
export function modelKey(providerId: string, modelId: string): string {
  return `${providerId}/${modelId}`;
}

function wildcard(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`);
}

/**
 * Price for a model: a settings override (exact key, then `*` patterns, longest first), then the
 * built-in table (exact, then the longest built-in model that the id extends with `-…`, which
 * covers dated snapshots such as `claude-haiku-4-5-20251001`). Local Ollama models are free.
 * Returns undefined when the price is unknown.
 */
export function priceFor(
  key: string,
  overrides: Record<string, ModelPrice> = {},
): ModelPrice | undefined {
  if (overrides[key]) return overrides[key];
  const patterns = Object.keys(overrides)
    .filter((k) => k.includes('*') && wildcard(k).test(key))
    .sort((a, b) => b.length - a.length);
  if (patterns[0]) return overrides[patterns[0]];
  if (key.startsWith('ollama/')) return FREE;
  if (BUILTIN_PRICES[key]) return BUILTIN_PRICES[key];
  const prefix = Object.keys(BUILTIN_PRICES)
    .filter((k) => key.startsWith(`${k}-`) || key.startsWith(`${k}@`))
    .sort((a, b) => b.length - a.length)[0];
  return prefix ? BUILTIN_PRICES[prefix] : undefined;
}

/** USD cost of one request's usage. */
export function costOf(usage: Usage, price: ModelPrice): number {
  const prompt = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
  const long =
    price.longContext && prompt > price.longContext.threshold ? price.longContext : undefined;
  const p = long ?? price;
  const cacheRead = p.cacheRead ?? p.input;
  const cacheWrite = p.cacheWrite ?? p.input;
  return (
    (usage.inputTokens * p.input +
      usage.outputTokens * p.output +
      usage.cacheReadTokens * cacheRead +
      usage.cacheWriteTokens * cacheWrite) /
    1_000_000
  );
}

export interface CostSummary {
  /** Total of every priced message, in USD. */
  usd: number;
  /** Models used in the conversation whose price is unknown (their usage is not in `usd`). */
  unpriced: string[];
}

/**
 * Cost of a conversation: each assistant message is priced with the model that produced it
 * (`message.model`), falling back to `currentModel` for messages recorded before that existed.
 */
export function conversationCost(
  messages: readonly Message[],
  currentModel: string,
  overrides: Record<string, ModelPrice> = {},
): CostSummary {
  let usd = 0;
  const unpriced = new Set<string>();
  for (const m of messages) {
    if (!m.usage) continue;
    const key = m.model ?? currentModel;
    const price = priceFor(key, overrides);
    if (price) usd += costOf(m.usage, price);
    else unpriced.add(key);
  }
  return { usd, unpriced: [...unpriced] };
}

/** "$0.0042", "$0.42", "$12.30": more digits for small amounts. */
export function formatUsd(usd: number): string {
  if (usd === 0) return '$0.00';
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  if (usd < 1) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}
