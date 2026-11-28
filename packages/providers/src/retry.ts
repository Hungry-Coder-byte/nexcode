import { AbortedError, ProviderError, normalizeError } from './errors.js';
import type { StreamEvent } from './types.js';

export interface RetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Upper bound on a server-provided Retry-After we are willing to wait. */
  maxRetryAfterMs?: number;
  signal?: AbortSignal | undefined;
  onRetry?: (info: { attempt: number; delayMs: number; error: ProviderError }) => void;
  /** Injectable for tests. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  random?: () => number;
}

export const DEFAULT_RETRY: Required<
  Pick<RetryOptions, 'maxRetries' | 'baseDelayMs' | 'maxDelayMs' | 'maxRetryAfterMs'>
> = {
  maxRetries: 4,
  baseDelayMs: 500,
  maxDelayMs: 30_000,
  maxRetryAfterMs: 120_000,
};

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal?.reason instanceof Error ? signal.reason : new Error('aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Exponential backoff with full jitter, honoring Retry-After when present. */
export function computeDelay(
  attempt: number,
  error: ProviderError,
  opts: RetryOptions = {},
): number {
  const base = opts.baseDelayMs ?? DEFAULT_RETRY.baseDelayMs;
  const max = opts.maxDelayMs ?? DEFAULT_RETRY.maxDelayMs;
  if (error.retryAfterMs !== undefined) {
    return Math.min(error.retryAfterMs, opts.maxRetryAfterMs ?? DEFAULT_RETRY.maxRetryAfterMs);
  }
  const exp = Math.min(max, base * 2 ** attempt);
  const random = opts.random ?? Math.random;
  return Math.round(exp / 2 + (random() * exp) / 2);
}

export async function withRetry<T>(
  providerId: string,
  fn: (attempt: number) => Promise<T>,
  opts: RetryOptions = {},
): Promise<T> {
  const maxRetries = opts.maxRetries ?? DEFAULT_RETRY.maxRetries;
  const sleep = opts.sleep ?? abortableSleep;
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      const error = normalizeError(err, providerId, { signal: opts.signal });
      if (!error.retryable || attempt >= maxRetries || opts.signal?.aborted) throw error;
      const delayMs = computeDelay(attempt, error, opts);
      opts.onRetry?.({ attempt: attempt + 1, delayMs, error });
      try {
        await sleep(delayMs, opts.signal);
      } catch {
        throw new AbortedError(providerId);
      }
    }
  }
}

/**
 * Wraps a raw stream factory with retry (only while nothing has been emitted yet — a stream
 * cannot be resumed once output reached the caller) and converts thrown errors into a final
 * `error` event so consumers never have to catch.
 */
export async function* retryingStream(
  providerId: string,
  start: () => AsyncIterable<StreamEvent>,
  opts: RetryOptions & { model?: string; offlineHint?: string } = {},
): AsyncGenerator<StreamEvent> {
  const maxRetries = opts.maxRetries ?? DEFAULT_RETRY.maxRetries;
  const sleep = opts.sleep ?? abortableSleep;
  for (let attempt = 0; ; attempt++) {
    let emitted = false;
    try {
      for await (const event of start()) {
        emitted = true;
        yield event;
      }
      return;
    } catch (err) {
      const error = normalizeError(err, providerId, {
        signal: opts.signal,
        model: opts.model,
        ...(opts.offlineHint ? { offlineHint: opts.offlineHint } : {}),
      });
      if (emitted || !error.retryable || attempt >= maxRetries || opts.signal?.aborted) {
        yield { type: 'error', error };
        return;
      }
      const delayMs = computeDelay(attempt, error, opts);
      opts.onRetry?.({ attempt: attempt + 1, delayMs, error });
      try {
        await sleep(delayMs, opts.signal);
      } catch {
        yield { type: 'error', error: new AbortedError(providerId) };
        return;
      }
    }
  }
}
