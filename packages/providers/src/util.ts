import type { ToolCall } from '@nexcode/shared';

/**
 * Parses streamed tool-call arguments. Invalid JSON is preserved under
 * providerMetadata.invalidArguments so the engine can report it back to the model.
 */
export function parseToolArguments(
  id: string,
  name: string,
  raw: string,
  providerMetadata?: Record<string, unknown>,
): ToolCall {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { id, name, input: {}, ...(providerMetadata ? { providerMetadata } : {}) };
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return {
        id,
        name,
        input: parsed as Record<string, unknown>,
        ...(providerMetadata ? { providerMetadata } : {}),
      };
    }
  } catch {
    // fall through to invalid-arguments handling below
  }
  return {
    id,
    name,
    input: {},
    providerMetadata: { ...providerMetadata, invalidArguments: raw },
  };
}

export function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

export function dataUrl(mediaType: string, base64: string): string {
  return `data:${mediaType};base64,${base64}`;
}

export function requireApiKey(apiKey: string | undefined, displayName: string): string {
  if (!apiKey) throw new Error(`An API key is required for ${displayName}.`);
  return apiKey;
}
