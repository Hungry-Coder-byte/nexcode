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
