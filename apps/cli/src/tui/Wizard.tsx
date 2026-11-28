import { Box, Text, useInput } from 'ink';
import Spinner from 'ink-spinner';
import TextInput from 'ink-text-input';
import { useEffect, useState } from 'react';
import { maskSecret } from '@nexcode/core';
import {
  detectOllama,
  getProvider,
  listProviders,
  type LLMProvider,
  type ProviderConfig,
} from '@nexcode/providers';
import type { ModelInfo, ProviderId } from '@nexcode/shared';
import { errorMessage } from '@nexcode/shared';
import { updateGlobalSettings, type CliEnv } from '../env.js';
import { SelectList } from './SelectList.js';

export interface WizardResult {
  providerId: ProviderId;
  modelId: string;
}

type Step =
  | { kind: 'provider' }
  | { kind: 'baseUrl'; provider: LLMProvider }
  | { kind: 'key'; provider: LLMProvider; baseUrl?: string | undefined }
  | { kind: 'validating'; provider: LLMProvider }
  | { kind: 'model'; provider: LLMProvider; models: ModelInfo[] };

export interface WizardProps {
  env: CliEnv;
  /** Skip the provider step (used by /login). */
  providerId?: ProviderId | undefined;
  existingBaseUrl?: string | undefined;
  onDone: (result: WizardResult) => void;
  onCancel?: () => void;
}

/**
 * First-run setup: choose a provider, enter + live-validate a key (stored in the OS keychain) or
 * auto-detect Ollama, then choose a default model.
 */
export function Wizard({ env, providerId, existingBaseUrl, onDone, onCancel }: WizardProps) {
  const [ollamaUp, setOllamaUp] = useState<boolean | undefined>(undefined);
  const [step, setStep] = useState<Step>(() =>
    providerId ? initialStepFor(getProvider(providerId)) : { kind: 'provider' },
  );
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [config, setConfig] = useState<ProviderConfig>({});

  useEffect(() => {
    void detectOllama({ baseUrl: existingBaseUrl }).then(setOllamaUp);
  }, [existingBaseUrl]);

  useInput((_i, key) => {
    if (key.escape && (step.kind === 'key' || step.kind === 'baseUrl')) {
      if (onCancel) onCancel();
      else setStep({ kind: 'provider' });
    }
  });

  function initialStepFor(p: LLMProvider): Step {
    if (p.metadata.requiresBaseUrl) return { kind: 'baseUrl', provider: p };
    if (p.metadata.requiresApiKey) return { kind: 'key', provider: p };
    return { kind: 'validating', provider: p };
  }

  async function validateAndList(p: LLMProvider, cfg: ProviderConfig): Promise<void> {
    setStep({ kind: 'validating', provider: p });
    setError(undefined);
    const result = await p
      .validate(cfg)
      .catch((err: unknown) => ({ ok: false, error: errorMessage(err) }));
    if (!result.ok) {
      setError(result.error ?? 'Validation failed.');
      setStep(initialStepFor(p).kind === 'validating' ? { kind: 'provider' } : initialStepFor(p));
      return;
    }
    if (cfg.apiKey) await env.secrets.set(p.id, cfg.apiKey);
    if (cfg.baseUrl) {
      await updateGlobalSettings(env, (s) => ({
        ...s,
        providers: { ...s.providers, [p.id]: { ...s.providers?.[p.id], baseUrl: cfg.baseUrl } },
      }));
    }
    const models = await p.listModels(cfg).catch(() => [] as ModelInfo[]);
    if (models.length === 0) {
      setError(
        p.id === 'ollama'
          ? 'Ollama is running but has no models. Install one with "ollama pull <model>".'
          : 'The provider returned no models.',
      );
      setStep({ kind: 'provider' });
      return;
    }
    setConfig(cfg);
    setStep({ kind: 'model', provider: p, models });
  }

  // Providers that need neither a key nor a URL (Ollama) validate immediately.
  useEffect(() => {
    if (step.kind === 'validating') {
      void validateAndList(step.provider, existingBaseUrl ? { baseUrl: existingBaseUrl } : {});
    }
    // Runs once on mount (e.g. "/login ollama"); later transitions call validateAndList directly.
  }, []);

  const header = (
    <Box marginBottom={1} flexDirection="column">
      <Text bold color="cyan">
        ◆ Nexcode setup
      </Text>
      <Text dimColor>
        Keys are stored in your OS keychain and sent only to the provider you choose.
      </Text>
    </Box>
  );

  if (step.kind === 'provider') {
    const items = listProviders().map((p) => ({
      label: p.displayName,
      value: p,
      disabled: p.status !== 'available',
      hint:
        p.status !== 'available'
          ? 'Coming soon'
          : p.id === 'ollama'
            ? ollamaUp === undefined
              ? 'checking…'
              : ollamaUp
                ? 'detected — runs locally, no key needed'
                : 'not running'
            : p.metadata.description,
    }));
    const ollamaIndex = items.findIndex((i) => i.value.id === 'ollama');
    return (
      <Box flexDirection="column">
        {header}
        {error && <Text color="red">{error}</Text>}
        <SelectList
          title="Choose a provider"
          items={items}
          initialIndex={ollamaUp ? ollamaIndex : 0}
          onSelect={(p) => {
            setError(undefined);
            setValue('');
            const next = initialStepFor(p);
            if (next.kind === 'validating')
              void validateAndList(p, existingBaseUrl ? { baseUrl: existingBaseUrl } : {});
            else setStep(next);
          }}
          {...(onCancel ? { onCancel } : {})}
        />
      </Box>
    );
  }

  if (step.kind === 'baseUrl') {
    return (
      <Box flexDirection="column">
        {header}
        {error && <Text color="red">{error}</Text>}
        <Text>
          Base URL for <Text bold>{step.provider.displayName}</Text>{' '}
          <Text dimColor>(e.g. http://localhost:1234/v1, https://openrouter.ai/api/v1)</Text>
        </Text>
        <Box>
          <Text color="cyan">› </Text>
          <TextInput
            value={value}
            onChange={setValue}
            onSubmit={(v) => {
              try {
                new URL(v.trim());
              } catch {
                setError('Enter a valid URL.');
                return;
              }
              setValue('');
              setError(undefined);
              setStep({ kind: 'key', provider: step.provider, baseUrl: v.trim() });
            }}
          />
        </Box>
      </Box>
    );
  }

  if (step.kind === 'key') {
    const optional = !step.provider.metadata.requiresApiKey;
    return (
      <Box flexDirection="column">
        {header}
        {error && <Text color="red">{error}</Text>}
        <Text>
          {optional ? 'API key (optional, Enter to skip)' : 'API key'} for{' '}
          <Text bold>{step.provider.displayName}</Text>
          {step.provider.metadata.apiKeyUrl ? (
            <Text dimColor>{`  — get one at ${step.provider.metadata.apiKeyUrl}`}</Text>
          ) : null}
        </Text>
        <Box>
          <Text color="cyan">› </Text>
          <TextInput
            value={value}
            mask="•"
            onChange={setValue}
            onSubmit={(v) => {
              const key = v.trim();
              if (!key && !optional) {
                setError('An API key is required.');
                return;
              }
              setValue('');
              void validateAndList(step.provider, {
                ...(key ? { apiKey: key } : {}),
                ...(step.baseUrl ? { baseUrl: step.baseUrl } : {}),
              });
            }}
          />
        </Box>
        <Text dimColor>Esc to go back</Text>
      </Box>
    );
  }

  if (step.kind === 'validating') {
    return (
      <Box flexDirection="column">
        {header}
        <Text>
          <Spinner type="dots" /> Checking {step.provider.displayName}
          {config.apiKey ? ` with key ${maskSecret(config.apiKey)}` : ''}…
        </Text>
      </Box>
    );
  }

  return (
    <Box flexDirection="column">
      {header}
      <Text color="green">✓ {step.provider.displayName} is ready.</Text>
      <SelectList
        title="Choose a default model"
        items={step.models.map((m) => ({
          label: m.id,
          value: m,
          hint: `${String(Math.round(m.contextWindow / 1000))}k ctx${m.supportsVision ? ' · vision' : ''}`,
        }))}
        initialIndex={Math.max(
          0,
          step.models.findIndex((m) => m.id === step.provider.metadata.defaultModel),
        )}
        onSelect={(m) => {
          void updateGlobalSettings(env, (s) => ({
            ...s,
            defaultProvider: step.provider.id,
            defaultModel: m.id,
          })).then(() => onDone({ providerId: step.provider.id, modelId: m.id }));
        }}
      />
    </Box>
  );
}
