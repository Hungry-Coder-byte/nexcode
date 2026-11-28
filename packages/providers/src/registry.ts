import type { ProviderId } from '@nexcode/shared';
import { z } from 'zod';
import { anthropicProvider } from './anthropic.js';
import { ProviderNotAvailableError } from './errors.js';
import { geminiProvider } from './gemini.js';
import { ollamaProvider } from './ollama.js';
import { openaiCompatibleProvider, openaiProvider } from './openai.js';
import type { LLMProvider } from './types.js';

/**
 * A registered-but-unimplemented provider. It appears in UIs (disabled, "Coming soon") and every
 * operation throws ProviderNotAvailableError — it never produces responses.
 */
export function comingSoonProvider(
  id: ProviderId,
  displayName: string,
  description: string,
): LLMProvider {
  const fail = (): never => {
    throw new ProviderNotAvailableError(id, displayName);
  };
  return {
    id,
    displayName,
    status: 'coming_soon',
    metadata: { description, requiresApiKey: true, requiresBaseUrl: false, local: false },
    configSchema: z.object({ apiKey: z.string().optional(), baseUrl: z.string().optional() }),
    listModels: () => Promise.reject(new ProviderNotAvailableError(id, displayName)),
    validate: () => Promise.reject(new ProviderNotAvailableError(id, displayName)),
    stream: fail,
    countTokens: () => Promise.reject(new ProviderNotAvailableError(id, displayName)),
  };
}

const ALL: LLMProvider[] = [
  anthropicProvider,
  openaiProvider,
  geminiProvider,
  ollamaProvider,
  openaiCompatibleProvider,
  comingSoonProvider('mistral', 'Mistral', 'Mistral and Codestral models.'),
  comingSoonProvider('deepseek', 'DeepSeek', 'DeepSeek chat and reasoning models.'),
  comingSoonProvider('xai', 'xAI (Grok)', 'Grok models from xAI.'),
  comingSoonProvider('azure-openai', 'Azure OpenAI', 'OpenAI models hosted on Microsoft Azure.'),
  comingSoonProvider('bedrock', 'AWS Bedrock', 'Foundation models on Amazon Bedrock.'),
  comingSoonProvider('vertex', 'Google Vertex AI', 'Gemini and partner models on Vertex AI.'),
  comingSoonProvider('cohere', 'Cohere', 'Command models from Cohere.'),
];

const BY_ID = new Map<ProviderId, LLMProvider>(ALL.map((p) => [p.id, p]));

export function listProviders(): LLMProvider[] {
  return [...ALL];
}

export function getProvider(id: ProviderId): LLMProvider {
  const p = BY_ID.get(id);
  if (!p) throw new Error(`Unknown provider: ${id}`);
  return p;
}

export function isProviderAvailable(id: ProviderId): boolean {
  return BY_ID.get(id)?.status === 'available';
}

/** Serializable summary used by the website and settings UIs. */
export interface ProviderSummary {
  id: ProviderId;
  displayName: string;
  status: LLMProvider['status'];
  description: string;
  local: boolean;
  requiresApiKey: boolean;
  requiresBaseUrl: boolean;
  defaultBaseUrl?: string;
  apiKeyUrl?: string;
  defaultModel?: string;
}

export function providerSummaries(): ProviderSummary[] {
  return ALL.map((p) => ({
    id: p.id,
    displayName: p.displayName,
    status: p.status,
    description: p.metadata.description,
    local: p.metadata.local,
    requiresApiKey: p.metadata.requiresApiKey,
    requiresBaseUrl: p.metadata.requiresBaseUrl,
    ...(p.metadata.defaultBaseUrl ? { defaultBaseUrl: p.metadata.defaultBaseUrl } : {}),
    ...(p.metadata.apiKeyUrl ? { apiKeyUrl: p.metadata.apiKeyUrl } : {}),
    ...(p.metadata.defaultModel ? { defaultModel: p.metadata.defaultModel } : {}),
  }));
}
