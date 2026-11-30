import { describe, expect, it } from 'vitest';
import {
  BUILTIN_PRICES,
  conversationCost,
  costOf,
  formatUsd,
  ModelPriceSchema,
  priceFor,
} from './pricing.js';
import type { Message, Usage } from './schemas.js';

const usage = (u: Partial<Usage>): Usage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  ...u,
});

describe('priceFor', () => {
  it('finds built-in prices, dated snapshots and free local models', () => {
    expect(priceFor('anthropic/claude-opus-5-5')).toMatchObject({ input: 4, output: 20 });
    expect(priceFor('anthropic/claude-haiku-4-5-20251001')).toMatchObject({ input: 1 });
    // A longer built-in id is not confused with its prefix.
    expect(priceFor('openai/gpt-5-mini')).toMatchObject({ input: 0.25 });
    expect(priceFor('ollama/llama3:8b')).toEqual({ input: 0, output: 0 });
    expect(priceFor('openai-compatible/my-model')).toBeUndefined();
  });

  it('lets settings override exact models and patterns, most specific first', () => {
    const overrides = {
      'openai/gpt-5*': { input: 1, output: 1 },
      'openai/gpt-5-mini*': { input: 2, output: 2 },
      'openai-compatible/my-model': { input: 0.5, output: 1.5 },
    };
    expect(priceFor('openai/gpt-5.4', overrides)?.input).toBe(1);
    expect(priceFor('openai/gpt-5-mini', overrides)?.input).toBe(2);
    expect(priceFor('openai-compatible/my-model', overrides)?.output).toBe(1.5);
  });

  it('only contains valid prices', () => {
    for (const p of Object.values(BUILTIN_PRICES)) expect(ModelPriceSchema.parse(p)).toEqual(p);
  });
});

describe('costOf', () => {
  it('prices input, output and cache reads and writes per million tokens', () => {
    const p = priceFor('anthropic/claude-sonnet-5-5');
    expect(p).toBeDefined();
    if (!p) return;
    const usd = costOf(
      usage({
        inputTokens: 1_000_000,
        outputTokens: 100_000,
        cacheReadTokens: 2_000_000,
        cacheWriteTokens: 400_000,
      }),
      p,
    );
    // 2 + 1 + 0.2 + 400k * 2.5/M (=1)
    expect(usd).toBeCloseTo(4.2, 6);
  });

  it('switches to long-context rates above the threshold', () => {
    const p = priceFor('openai/gpt-5.5');
    if (!p) throw new Error('missing price');
    expect(costOf(usage({ inputTokens: 100_000, outputTokens: 10_000 }), p)).toBeCloseTo(0.8, 6);
    expect(costOf(usage({ inputTokens: 300_000, outputTokens: 10_000 }), p)).toBeCloseTo(3.45, 6);
  });
});

describe('conversationCost', () => {
  const msg = (model: string | undefined, u: Partial<Usage>): Message => ({
    id: `m${String(Math.random())}`,
    role: 'assistant',
    content: [],
    createdAt: new Date().toISOString(),
    usage: usage(u),
    ...(model ? { model } : {}),
  });

  it('prices each reply with the model that wrote it and reports unknown models', () => {
    const summary = conversationCost(
      [
        msg('anthropic/claude-opus-5-5', { inputTokens: 1_000_000 }), // $4
        msg(undefined, { outputTokens: 1_000_000 }), // current model: sonnet 5.5 output, $10
        msg('openai-compatible/local', { inputTokens: 5 }),
        { id: 'u', role: 'user', content: [], createdAt: new Date().toISOString() },
      ],
      'anthropic/claude-sonnet-5-5',
    );
    expect(summary.usd).toBeCloseTo(14, 6);
    expect(summary.unpriced).toEqual(['openai-compatible/local']);
  });
});

describe('formatUsd', () => {
  it('shows more digits for small amounts', () => {
    expect(formatUsd(0)).toBe('$0.00');
    expect(formatUsd(0.0042)).toBe('$0.0042');
    expect(formatUsd(0.4234)).toBe('$0.423');
    expect(formatUsd(12.3)).toBe('$12.30');
  });
});
