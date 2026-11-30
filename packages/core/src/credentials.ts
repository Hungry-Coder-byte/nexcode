import { KEYCHAIN_SERVICE, type ProviderId } from '@nexcode/shared';
import { Entry } from '@napi-rs/keyring';

/**
 * Where API keys live. Keys are only ever stored in the OS keychain (macOS Keychain, Windows
 * Credential Manager, Linux Secret Service) — never in settings files or logs.
 */
export interface SecretStore {
  get(providerId: ProviderId): Promise<string | undefined>;
  set(providerId: ProviderId, secret: string): Promise<void>;
  delete(providerId: ProviderId): Promise<void>;
}

const account = (providerId: ProviderId): string => `${providerId}-api-key`;

export class KeychainSecretStore implements SecretStore {
  constructor(private readonly service: string = KEYCHAIN_SERVICE) {}

  get(providerId: ProviderId): Promise<string | undefined> {
    try {
      return Promise.resolve(
        new Entry(this.service, account(providerId)).getPassword() ?? undefined,
      );
    } catch (err) {
      return Promise.reject(keychainError('read', err));
    }
  }

  set(providerId: ProviderId, secret: string): Promise<void> {
    if (!secret.trim()) return Promise.reject(new Error('API key cannot be empty.'));
    try {
      new Entry(this.service, account(providerId)).setPassword(secret.trim());
      return Promise.resolve();
    } catch (err) {
      return Promise.reject(keychainError('store', err));
    }
  }

  delete(providerId: ProviderId): Promise<void> {
    try {
      new Entry(this.service, account(providerId)).deletePassword();
    } catch {
      // Missing entries are fine.
    }
    return Promise.resolve();
  }
}

/**
 * Wraps a SecretStore so each key is read from the OS keychain at most once per process. On macOS
 * every keychain read can raise a password prompt, so the desktop app (which looks keys up for the
 * provider list, every chat it opens and every model listing) must not read them repeatedly.
 * Concurrent reads of the same key share one keychain access; failures are not cached.
 */
export class CachedSecretStore implements SecretStore {
  private readonly cache = new Map<ProviderId, Promise<string | undefined>>();

  constructor(private readonly inner: SecretStore) {}

  get(providerId: ProviderId): Promise<string | undefined> {
    let hit = this.cache.get(providerId);
    if (!hit) {
      hit = this.inner.get(providerId);
      this.cache.set(providerId, hit);
      hit.catch(() => this.cache.delete(providerId));
    }
    return hit;
  }

  async set(providerId: ProviderId, secret: string): Promise<void> {
    await this.inner.set(providerId, secret);
    this.cache.set(providerId, Promise.resolve(secret.trim()));
  }

  async delete(providerId: ProviderId): Promise<void> {
    await this.inner.delete(providerId);
    this.cache.set(providerId, Promise.resolve(undefined));
  }
}

function keychainError(action: string, err: unknown): Error {
  const detail = err instanceof Error ? err.message : String(err);
  return new Error(
    `Could not ${action} the API key in the OS keychain (${detail}). On Linux, make sure a Secret Service provider such as gnome-keyring is running.`,
  );
}

/** Masks a secret for display: first 4 and last 4 characters. */
export function maskSecret(secret: string): string {
  if (secret.length <= 10) return '•'.repeat(secret.length);
  return `${secret.slice(0, 4)}…${secret.slice(-4)}`;
}

/** Environment variables checked (in order) for each provider's API key. */
export const API_KEY_ENV_VARS: Partial<Record<ProviderId, string[]>> = {
  anthropic: ['ANTHROPIC_API_KEY'],
  openai: ['OPENAI_API_KEY'],
  gemini: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  'openai-compatible': ['OPENAI_COMPAT_API_KEY'],
};

/**
 * Read-only keys from environment variables — for containers and CI, where no OS keychain exists.
 * Keys passed this way live only in the process environment; Nexcode never writes them anywhere.
 */
export class EnvSecretStore implements SecretStore {
  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}

  get(providerId: ProviderId): Promise<string | undefined> {
    for (const name of API_KEY_ENV_VARS[providerId] ?? []) {
      const value = this.env[name]?.trim();
      if (value) return Promise.resolve(value);
    }
    return Promise.resolve(undefined);
  }

  set(providerId: ProviderId): Promise<void> {
    const names = API_KEY_ENV_VARS[providerId]?.join(' or ') ?? 'an environment variable';
    return Promise.reject(
      new Error(`Keys from the environment are read-only; set ${names} instead.`),
    );
  }

  delete(): Promise<void> {
    return Promise.resolve();
  }
}

/**
 * Environment variables first, then the OS keychain. A keychain that is unavailable (e.g. no
 * Secret Service inside a container) is treated as empty for reads.
 */
export class EnvThenKeychainSecretStore implements SecretStore {
  constructor(
    private readonly env: EnvSecretStore = new EnvSecretStore(),
    private readonly keychain: SecretStore = new KeychainSecretStore(),
  ) {}

  async get(providerId: ProviderId): Promise<string | undefined> {
    const fromEnv = await this.env.get(providerId);
    if (fromEnv) return fromEnv;
    try {
      return await this.keychain.get(providerId);
    } catch {
      return undefined;
    }
  }

  set(providerId: ProviderId, secret: string): Promise<void> {
    return this.keychain.set(providerId, secret);
  }

  delete(providerId: ProviderId): Promise<void> {
    return this.keychain.delete(providerId);
  }
}
