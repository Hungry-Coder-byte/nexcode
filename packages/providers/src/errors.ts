export type ProviderErrorCode =
  | 'invalid_api_key'
  | 'model_not_found'
  | 'context_too_long'
  | 'rate_limited'
  | 'offline'
  | 'not_available'
  | 'invalid_request'
  | 'server_error'
  | 'aborted'
  | 'unknown';

export interface ProviderErrorOptions {
  providerId: string;
  status?: number | undefined;
  retryAfterMs?: number | undefined;
  cause?: unknown;
}

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly providerId: string;
  readonly status: number | undefined;
  readonly retryAfterMs: number | undefined;

  constructor(code: ProviderErrorCode, message: string, opts: ProviderErrorOptions) {
    super(message, opts.cause === undefined ? undefined : { cause: opts.cause });
    this.name = 'ProviderError';
    this.code = code;
    this.providerId = opts.providerId;
    this.status = opts.status;
    this.retryAfterMs = opts.retryAfterMs;
  }

  /** Whether retrying the same request may succeed. */
  get retryable(): boolean {
    return this.code === 'rate_limited' || this.code === 'server_error';
  }
}

export class InvalidApiKeyError extends ProviderError {
  constructor(message: string, opts: ProviderErrorOptions) {
    super('invalid_api_key', message, opts);
    this.name = 'InvalidApiKeyError';
  }
}

export class ModelNotFoundError extends ProviderError {
  constructor(message: string, opts: ProviderErrorOptions) {
    super('model_not_found', message, opts);
    this.name = 'ModelNotFoundError';
  }
}

export class ContextTooLongError extends ProviderError {
  constructor(message: string, opts: ProviderErrorOptions) {
    super('context_too_long', message, opts);
    this.name = 'ContextTooLongError';
  }
}

export class RateLimitedError extends ProviderError {
  constructor(message: string, opts: ProviderErrorOptions) {
    super('rate_limited', message, opts);
    this.name = 'RateLimitedError';
  }
}

export class OfflineError extends ProviderError {
  constructor(message: string, opts: ProviderErrorOptions) {
    super('offline', message, opts);
    this.name = 'OfflineError';
  }
}

export class ProviderNotAvailableError extends ProviderError {
  constructor(providerId: string, displayName: string) {
    super('not_available', `${displayName} support is coming soon and cannot be used yet.`, {
      providerId,
    });
    this.name = 'ProviderNotAvailableError';
  }
}

export class AbortedError extends ProviderError {
  constructor(providerId: string) {
    super('aborted', 'The request was cancelled.', { providerId });
    this.name = 'AbortedError';
  }
}

/** Parses Retry-After / retry-after-ms headers into milliseconds. */
export function parseRetryAfter(
  headers: { get(name: string): string | null } | Record<string, string | undefined> | undefined,
  now: number = Date.now(),
): number | undefined {
  if (!headers) return undefined;
  const get = (name: string): string | null | undefined =>
    typeof (headers as { get?: unknown }).get === 'function'
      ? (headers as { get(name: string): string | null }).get(name)
      : (headers as Record<string, string | undefined>)[name];
  const ms = get('retry-after-ms');
  if (ms && Number.isFinite(Number(ms))) return Math.max(0, Number(ms));
  const ra = get('retry-after');
  if (!ra) return undefined;
  const seconds = Number(ra);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(ra);
  if (Number.isFinite(date)) return Math.max(0, date - now);
  return undefined;
}

const CONTEXT_PATTERNS = [
  /context[_ ]length/i,
  /context window/i,
  /maximum context/i,
  /too many tokens/i,
  /prompt is too long/i,
  /input is too long/i,
  /exceeds? the (maximum|max) (number of )?tokens/i,
  /input token count.*exceeds/i,
  /request too large/i,
];

const NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
]);

/** Detects connection-level failures (DNS, refused, reset) across fetch implementations. */
export function isNetworkError(err: unknown): boolean {
  let cur: unknown = err;
  for (let depth = 0; cur && depth < 5; depth++) {
    if (typeof cur === 'object') {
      const code = (cur as { code?: unknown }).code;
      if (typeof code === 'string' && NETWORK_CODES.has(code)) return true;
      const name = (cur as { name?: unknown }).name;
      if (name === 'APIConnectionError' || name === 'APIConnectionTimeoutError') return true;
      const message = (cur as { message?: unknown }).message;
      if (typeof message === 'string' && /fetch failed|network|connection error/i.test(message))
        return true;
      cur = (cur as { cause?: unknown }).cause;
    } else break;
  }
  return false;
}

export function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return name === 'AbortError' || name === 'APIUserAbortError';
}

export interface HttpErrorInfo {
  providerId: string;
  status: number | undefined;
  message: string;
  headers?: { get(name: string): string | null } | Record<string, string | undefined> | undefined;
  model?: string | undefined;
  cause?: unknown;
}

/** Maps an HTTP status + message to the right typed provider error. */
export function errorFromHttp(info: HttpErrorInfo): ProviderError {
  const { providerId, status, message, model, cause } = info;
  const opts: ProviderErrorOptions = { providerId, status, cause };
  if (status === 401 || status === 403) {
    return new InvalidApiKeyError(
      `Authentication failed (${status}). Check your API key. ${message}`.trim(),
      opts,
    );
  }
  if (CONTEXT_PATTERNS.some((re) => re.test(message)) || status === 413) {
    return new ContextTooLongError(`The conversation is too long for this model. ${message}`, opts);
  }
  if (status === 404 || /model.*(not found|does not exist)/i.test(message)) {
    return new ModelNotFoundError(
      model ? `Model "${model}" was not found. ${message}` : `Not found. ${message}`,
      opts,
    );
  }
  if (status === 429) {
    return new RateLimitedError(`Rate limited by the provider. ${message}`, {
      ...opts,
      retryAfterMs: parseRetryAfter(info.headers),
    });
  }
  if (status !== undefined && status >= 500) {
    return new ProviderError('server_error', `Provider server error (${status}). ${message}`, {
      ...opts,
      retryAfterMs: parseRetryAfter(info.headers),
    });
  }
  if (status !== undefined && status >= 400) {
    return new ProviderError('invalid_request', message, opts);
  }
  return new ProviderError('unknown', message, opts);
}

interface SdkLikeError {
  status?: unknown;
  message?: unknown;
  headers?: unknown;
}

/**
 * Normalizes an error thrown by an SDK / fetch call into a ProviderError.
 * Already-normalized errors are returned unchanged.
 */
export function normalizeError(
  err: unknown,
  providerId: string,
  opts: { signal?: AbortSignal | undefined; model?: string | undefined; offlineHint?: string } = {},
): ProviderError {
  if (err instanceof ProviderError) return err;
  if (isAbortError(err, opts.signal)) return new AbortedError(providerId);
  if (isNetworkError(err)) {
    return new OfflineError(
      opts.offlineHint ?? 'Could not reach the provider. Check your internet connection.',
      { providerId, cause: err },
    );
  }
  const e = (err ?? {}) as SdkLikeError;
  const status = typeof e.status === 'number' ? e.status : undefined;
  const message = typeof e.message === 'string' ? e.message : String(err);
  const headers =
    e.headers && typeof e.headers === 'object'
      ? (e.headers as { get(name: string): string | null } | Record<string, string | undefined>)
      : undefined;
  return errorFromHttp({ providerId, status, message, headers, model: opts.model, cause: err });
}
