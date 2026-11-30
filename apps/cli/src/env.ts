import { readFileSync } from 'node:fs';
import {
  defaultDataDir,
  globalSettingsPath,
  EnvThenKeychainSecretStore,
  loadSettings,
  resolveProviderConfig,
  updateSettingsFile,
  type SecretStore,
  type Settings,
  type SettingsInput,
} from '@nexcode/core';
import {
  detectOllama,
  getProvider,
  isProviderAvailable,
  type LLMProvider,
  type ProviderConfig,
} from '@nexcode/providers';
import type { ModelInfo, ProviderId, Session } from '@nexcode/shared';
import { ProviderIdSchema } from '@nexcode/shared';

export function cliVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      version?: string;
    };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export interface CliEnv {
  home: string | undefined;
  dataDir: string;
  secrets: SecretStore;
}

export function cliEnv(): CliEnv {
  const home = process.env.NEXCODE_HOME;
  return {
    home,
    dataDir: home ? `${home}/.nexcode` : defaultDataDir(),
    // Env vars (ANTHROPIC_API_KEY, …) first — the only option in containers — then the keychain.
    secrets: new EnvThenKeychainSecretStore(),
  };
}

export function loadCliSettings(
  env: CliEnv,
  cwd: string,
  worktree?: Session['worktree'],
): Promise<Settings> {
  return loadSettings({ workspaceRoot: cwd, home: env.home, trustRoot: worktree?.parent });
}

export function updateGlobalSettings(
  env: CliEnv,
  update: (s: SettingsInput) => SettingsInput,
): Promise<SettingsInput> {
  return updateSettingsFile(globalSettingsPath(env.home), update);
}

export function parseProviderId(value: string): ProviderId {
  const parsed = ProviderIdSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(
      `Unknown provider "${value}". Valid providers: ${ProviderIdSchema.options.join(', ')}`,
    );
  }
  if (!isProviderAvailable(parsed.data)) {
    throw new Error(`${getProvider(parsed.data).displayName} support is coming soon.`);
  }
  return parsed.data;
}

export interface Selection {
  provider: LLMProvider;
  config: ProviderConfig;
  modelId: string;
}

/** Determines provider + model from flags, settings and auto-detection. */
export async function resolveSelection(
  env: CliEnv,
  settings: Settings,
  flags: { provider?: string | undefined; model?: string | undefined },
): Promise<Selection | undefined> {
  let providerId = flags.provider ? parseProviderId(flags.provider) : settings.defaultProvider;
  if (!providerId) {
    if (await detectOllama({ baseUrl: settings.providers.ollama?.baseUrl })) providerId = 'ollama';
    else return undefined;
  }
  const provider = getProvider(providerId);
  const config = await resolveProviderConfig(providerId, settings, env.secrets);
  let modelId =
    flags.model ??
    (settings.defaultProvider === providerId ? settings.defaultModel : undefined) ??
    provider.metadata.defaultModel;
  if (!modelId) {
    const models: ModelInfo[] = await provider.listModels(config).catch(() => []);
    modelId = models[0]?.id;
  }
  if (!modelId) return undefined;
  return { provider, config, modelId };
}

export function needsSetup(settings: Settings): boolean {
  return !settings.defaultProvider;
}
