import type { ProviderId } from '@nexcode/shared';
import { describe, expect, it } from 'vitest';
import { CachedSecretStore, type SecretStore } from './credentials.js';

/** In-memory SecretStore that counts reads (each read is a possible keychain prompt). */
function fakeStore(initial: Partial<Record<ProviderId, string>> = {}) {
  const data = new Map(Object.entries(initial) as [ProviderId, string][]);
  let reads = 0;
  let failNext = false;
  const store: SecretStore = {
    get: async (id) => {
      reads++;
      await new Promise((r) => setTimeout(r, 5));
      if (failNext) {
        failNext = false;
        throw new Error('keychain locked');
      }
      return data.get(id);
    },
    set: (id, secret) => {
      data.set(id, secret.trim());
      return Promise.resolve();
    },
    delete: (id) => {
      data.delete(id);
      return Promise.resolve();
    },
  };
  return {
    store,
    reads: () => reads,
    failNextRead: () => {
      failNext = true;
    },
  };
}

describe('CachedSecretStore', () => {
  it('reads each key from the keychain once, sharing concurrent reads', async () => {
    const f = fakeStore({ anthropic: 'sk-a' });
    const cached = new CachedSecretStore(f.store);
    const results = await Promise.all([
      cached.get('anthropic'),
      cached.get('anthropic'),
      cached.get('openai'),
    ]);
    expect(results).toEqual(['sk-a', 'sk-a', undefined]);
    await cached.get('anthropic');
    await cached.get('openai');
    expect(f.reads()).toBe(2);
  });

  it('serves saved and deleted keys without reading the keychain again', async () => {
    const f = fakeStore({ anthropic: 'old' });
    const cached = new CachedSecretStore(f.store);
    expect(await cached.get('anthropic')).toBe('old');
    await cached.set('anthropic', ' new ');
    expect(await cached.get('anthropic')).toBe('new');
    await cached.delete('anthropic');
    expect(await cached.get('anthropic')).toBeUndefined();
    expect(f.reads()).toBe(1);
  });

  it('does not cache failed reads', async () => {
    const f = fakeStore({ gemini: 'g' });
    const cached = new CachedSecretStore(f.store);
    f.failNextRead();
    await expect(cached.get('gemini')).rejects.toThrow('keychain locked');
    expect(await cached.get('gemini')).toBe('g');
    expect(f.reads()).toBe(2);
  });
});
