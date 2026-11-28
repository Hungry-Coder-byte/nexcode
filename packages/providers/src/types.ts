import type {
  Message,
  ModelInfo,
  ProviderId,
  ProviderStatus,
  ReasoningPart,
  ToolCall,
  ToolDefinition,
  Usage,
} from '@nexcode/shared';
import type { z } from 'zod';
import type { ProviderError } from './errors.js';

/**
 * Connection settings for a provider. Secrets (apiKey) are supplied at runtime from the OS
 * keychain by the caller; this package never persists them.
 */
export interface ProviderConfig {
  apiKey?: string | undefined;
  baseUrl?: string | undefined;
  /** Ollama: context length (num_ctx) to request. */
  contextLength?: number | undefined;
}

export interface ChatRequest {
  config: ProviderConfig;
  model: string;
  system?: string | undefined;
  messages: Message[];
  tools?: ToolDefinition[] | undefined;
  maxOutputTokens?: number | undefined;
}

export type StopReason = 'end_turn' | 'tool_use' | 'max_tokens' | 'refusal' | 'other';

export type StreamEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'reasoning_delta'; text: string }
  | { type: 'reasoning'; part: ReasoningPart }
  | { type: 'tool_call_start'; id: string; name: string }
  | { type: 'tool_call_delta'; id: string; argsDelta: string }
  | { type: 'tool_call_end'; toolCall: ToolCall }
  | { type: 'usage'; usage: Usage }
  | { type: 'done'; stopReason: StopReason }
  | { type: 'error'; error: ProviderError };

export interface ValidationResult {
  ok: boolean;
  error?: string;
}

export interface ProviderMetadata {
  /** Short description for UIs and the website. */
  description: string;
  /** Whether an API key is required to use the provider. */
  requiresApiKey: boolean;
  /** Whether a base URL must be entered by the user. */
  requiresBaseUrl: boolean;
  defaultBaseUrl?: string;
  /** Where users obtain an API key. */
  apiKeyUrl?: string;
  /** Model used when the user has not picked one. */
  defaultModel?: string;
  /** Whether the provider runs fully on the user's machine. */
  local: boolean;
}

export interface LLMProvider {
  id: ProviderId;
  displayName: string;
  status: ProviderStatus;
  metadata: ProviderMetadata;
  configSchema: z.ZodType<ProviderConfig>;
  listModels(config: ProviderConfig, signal?: AbortSignal): Promise<ModelInfo[]>;
  /** Performs a real, cheap API call to check the configuration. */
  validate(config: ProviderConfig, signal?: AbortSignal): Promise<ValidationResult>;
  /**
   * Streams a model response. Never throws: failures are reported as a final `error` event.
   */
  stream(req: ChatRequest, signal: AbortSignal): AsyncIterable<StreamEvent>;
  /** Counts (or, where the provider offers no API, estimates) the input tokens of a request. */
  countTokens(req: ChatRequest, signal?: AbortSignal): Promise<number>;
}
