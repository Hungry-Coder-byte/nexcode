import { describe, expect, it, vi } from 'vitest';
import {
  ContextTooLongError,
  InvalidApiKeyError,
  ModelNotFoundError,
  OfflineError,
  ProviderError,
  ProviderNotAvailableError,
  RateLimitedError,
  errorFromHttp,
  normalizeError,
  parseRetryAfter,
} from './errors.js';
import { getProvider, listProviders, providerSummaries } from './registry.js';
import { computeDelay, retryingStream, withRetry } from './retry.js';
import { collect } from './test-utils.js';
import { estimateRequestTokens, countOpenAITokens } from './tokens.js';
import type { StreamEvent } from './types.js';
import { createMessage, AVAILABLE_PROVIDER_IDS, COMING_SOON_PROVIDER_IDS } from '@nexcode/shared';

describe('errors', () => {
  it('parses Retry-After in seconds, ms and HTTP-date forms', () => {
    expect(parseRetryAfter(new Headers({ 'retry-after': '3' }))).toBe(3000);
    expect(parseRetryAfter(new Headers({ 'retry-after-ms': '250' }))).toBe(250);
    const now = Date.parse('2026-01-01T00:00:00Z');
    expect(parseRetryAfter({ 'retry-after': 'Thu, 01 Jan 2026 00:00:05 GMT' }, now)).toBe(5000);
    expect(parseRetryAfter(new Headers())).toBeUndefined();
  });

  it('maps HTTP statuses to typed errors', () => {
    const base = { providerId: 'openai', message: 'x' };
    expect(errorFromHttp({ ...base, status: 401 })).toBeInstanceOf(InvalidApiKeyError);
    expect(errorFromHttp({ ...base, status: 404, model: 'm' })).toBeInstanceOf(ModelNotFoundError);
    const rl = errorFromHttp({
      ...base,
      status: 429,
      headers: new Headers({ 'retry-after': '2' }),
    });
    expect(rl).toBeInstanceOf(RateLimitedError);
    expect(rl.retryAfterMs).toBe(2000);
    expect(rl.retryable).toBe(true);
    expect(
      errorFromHttp({
        ...base,
        status: 400,
        message: "This model's maximum context length is 8192",
      }),
    ).toBeInstanceOf(ContextTooLongError);
    expect(errorFromHttp({ ...base, status: 503 }).retryable).toBe(true);
    expect(errorFromHttp({ ...base, status: 400 }).code).toBe('invalid_request');
  });

  it('normalizes network failures to OfflineError', () => {
    const err = new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
    expect(normalizeError(err, 'ollama')).toBeInstanceOf(OfflineError);
  });
});

describe('retry', () => {
  it('retries retryable errors with backoff and honors Retry-After', async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const result = await withRetry(
      'openai',
      () => {
        calls++;
        if (calls === 1)
          return Promise.reject(
            new RateLimitedError('slow down', { providerId: 'openai', retryAfterMs: 1234 }),
          );
        if (calls === 2)
          return Promise.reject(
            new ProviderError('server_error', 'boom', { providerId: 'openai' }),
          );
        return Promise.resolve('ok');
      },
      { sleep: (ms) => (sleeps.push(ms), Promise.resolve()), random: () => 1 },
    );
    expect(result).toBe('ok');
    expect(calls).toBe(3);
    expect(sleeps[0]).toBe(1234);
    expect(sleeps[1]).toBe(1000); // base 500 * 2^1 with full jitter at random()=1
  });

  it('does not retry non-retryable errors', async () => {
    const fn = vi.fn(() =>
      Promise.reject(new InvalidApiKeyError('bad key', { providerId: 'anthropic' })),
    );
    await expect(withRetry('anthropic', fn, { sleep: () => Promise.resolve() })).rejects.toThrow(
      InvalidApiKeyError,
    );
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('caps exponential delay', () => {
    const e = new ProviderError('server_error', 'x', { providerId: 'p' });
    expect(computeDelay(20, e, { random: () => 1 })).toBe(30_000);
  });

  it('retryingStream retries only before the first event and reports errors as events', async () => {
    let attempts = 0;
    // eslint-disable-next-line @typescript-eslint/require-await
    async function* flaky(): AsyncGenerator<StreamEvent> {
      attempts++;
      if (attempts === 1) throw new ProviderError('server_error', 'down', { providerId: 'p' });
      yield { type: 'text_delta', text: 'hi' };
      throw new ProviderError('server_error', 'mid-stream', { providerId: 'p' });
    }
    const events = await collect(retryingStream('p', flaky, { sleep: () => Promise.resolve() }));
    expect(attempts).toBe(2);
    expect(events[0]).toEqual({ type: 'text_delta', text: 'hi' });
    expect(events[1]?.type).toBe('error');
  });
});

describe('registry', () => {
  it('registers every provider id with the right status', () => {
    const ids = listProviders().map((p) => p.id);
    expect(ids).toEqual([...AVAILABLE_PROVIDER_IDS, ...COMING_SOON_PROVIDER_IDS]);
    for (const id of AVAILABLE_PROVIDER_IDS) expect(getProvider(id).status).toBe('available');
    for (const id of COMING_SOON_PROVIDER_IDS) expect(getProvider(id).status).toBe('coming_soon');
    expect(providerSummaries().find((s) => s.id === 'ollama')?.local).toBe(true);
  });

  it('coming-soon providers throw ProviderNotAvailableError and never respond', async () => {
    const p = getProvider('mistral');
    expect(() =>
      p.stream({ config: {}, model: 'x', messages: [] }, new AbortController().signal),
    ).toThrow(ProviderNotAvailableError);
    await expect(p.listModels({})).rejects.toBeInstanceOf(ProviderNotAvailableError);
    await expect(p.validate({})).rejects.toBeInstanceOf(ProviderNotAvailableError);
  });
});

describe('token counting', () => {
  it('estimates and counts tokens', () => {
    const req = { system: 'You are helpful.', messages: [createMessage('user', 'hello world')] };
    expect(estimateRequestTokens(req)).toBeGreaterThan(3);
    const exact = countOpenAITokens(req);
    expect(exact).toBeGreaterThan(3);
    expect(exact).toBeLessThan(20);
  });
});
