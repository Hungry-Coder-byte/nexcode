import { z } from 'zod';

/* ------------------------------------------------------------------ */
/* Providers & models                                                  */
/* ------------------------------------------------------------------ */

export const AVAILABLE_PROVIDER_IDS = [
  'anthropic',
  'openai',
  'gemini',
  'ollama',
  'openai-compatible',
] as const;

export const COMING_SOON_PROVIDER_IDS = [
  'mistral',
  'deepseek',
  'xai',
  'azure-openai',
  'bedrock',
  'vertex',
  'cohere',
] as const;

export const ProviderIdSchema = z.enum([...AVAILABLE_PROVIDER_IDS, ...COMING_SOON_PROVIDER_IDS]);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

export const ProviderStatusSchema = z.enum(['available', 'coming_soon']);
export type ProviderStatus = z.infer<typeof ProviderStatusSchema>;

export const ModelInfoSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().optional(),
  providerId: ProviderIdSchema,
  contextWindow: z.number().int().positive(),
  maxOutputTokens: z.number().int().positive().optional(),
  supportsTools: z.boolean(),
  supportsVision: z.boolean(),
  supportsStreaming: z.boolean(),
});
export type ModelInfo = z.infer<typeof ModelInfoSchema>;

export const UsageSchema = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cacheReadTokens: z.number().int().nonnegative().default(0),
  cacheWriteTokens: z.number().int().nonnegative().default(0),
});
export type Usage = z.infer<typeof UsageSchema>;

/* ------------------------------------------------------------------ */
/* Messages                                                            */
/* ------------------------------------------------------------------ */

export const TextPartSchema = z.object({
  type: z.literal('text'),
  text: z.string(),
  /** Set on text added for an @-mentioned file or folder: its workspace-relative path. */
  attachment: z.string().optional(),
});
export type TextPart = z.infer<typeof TextPartSchema>;

export const ImageMediaTypeSchema = z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
export type ImageMediaType = z.infer<typeof ImageMediaTypeSchema>;

export const ImagePartSchema = z.object({
  type: z.literal('image'),
  mediaType: ImageMediaTypeSchema,
  /** Base64-encoded image bytes (no data: prefix). */
  data: z.string().min(1),
});
export type ImagePart = z.infer<typeof ImagePartSchema>;

export const ToolCallSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  input: z.record(z.string(), z.unknown()),
  /**
   * Opaque provider-specific data that must be echoed back on the next request
   * (e.g. Gemini thought signatures). Never shown to the user.
   */
  providerMetadata: z.record(z.string(), z.unknown()).optional(),
});
export type ToolCall = z.infer<typeof ToolCallSchema>;

export const ToolCallPartSchema = ToolCallSchema.extend({
  type: z.literal('tool_call'),
});
export type ToolCallPart = z.infer<typeof ToolCallPartSchema>;

export const ToolResultSchema = z.object({
  toolCallId: z.string().min(1),
  toolName: z.string().min(1),
  /** Text content returned to the model. */
  content: z.string(),
  isError: z.boolean().default(false),
});
export type ToolResult = z.infer<typeof ToolResultSchema>;

export const ToolResultPartSchema = ToolResultSchema.extend({
  type: z.literal('tool_result'),
});
export type ToolResultPart = z.infer<typeof ToolResultPartSchema>;

/**
 * Model reasoning ("thinking") returned by a provider. Kept so it can be echoed back
 * unchanged to the same provider on later turns (required by e.g. Anthropic tool use).
 */
export const ReasoningPartSchema = z.object({
  type: z.literal('reasoning'),
  /** Human-readable reasoning text (may be empty when the provider omits it). */
  text: z.string(),
  /** Provider that produced the reasoning; other providers ignore this part. */
  providerId: z.string(),
  providerMetadata: z.record(z.string(), z.unknown()).optional(),
});
export type ReasoningPart = z.infer<typeof ReasoningPartSchema>;

export const ContentPartSchema = z.discriminatedUnion('type', [
  TextPartSchema,
  ImagePartSchema,
  ToolCallPartSchema,
  ToolResultPartSchema,
  ReasoningPartSchema,
]);
export type ContentPart = z.infer<typeof ContentPartSchema>;

export const RoleSchema = z.enum(['user', 'assistant', 'tool']);
export type Role = z.infer<typeof RoleSchema>;

export const MessageSchema = z.object({
  id: z.string().min(1),
  role: RoleSchema,
  content: z.array(ContentPartSchema),
  createdAt: z.iso.datetime(),
  /** Usage attributed to producing this (assistant) message. */
  usage: UsageSchema.optional(),
  /** `provider/model` that produced this (assistant) message, used to price its usage. */
  model: z.string().optional(),
  /** Marks a synthetic summary produced by context compaction. */
  isSummary: z.boolean().optional(),
});
export type Message = z.infer<typeof MessageSchema>;

/* ------------------------------------------------------------------ */
/* Tools                                                               */
/* ------------------------------------------------------------------ */

/** JSON Schema object describing tool input (as sent to providers). */
export const JsonSchemaObjectSchema = z
  .object({
    type: z.literal('object'),
    properties: z.record(z.string(), z.unknown()).optional(),
    required: z.array(z.string()).optional(),
  })
  .catchall(z.unknown());
export type JsonSchemaObject = z.infer<typeof JsonSchemaObjectSchema>;

export const ToolDefinitionSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z0-9_-]+$/, 'Tool names may only contain letters, digits, _ and -'),
  description: z.string(),
  inputSchema: JsonSchemaObjectSchema,
});
export type ToolDefinition = z.infer<typeof ToolDefinitionSchema>;

/* ------------------------------------------------------------------ */
/* Permissions                                                         */
/* ------------------------------------------------------------------ */

/** `plan` is read-only: the agent investigates and proposes a plan without changing anything. */
export const PermissionModeSchema = z.enum(['plan', 'ask', 'auto-edit', 'full-auto']);
export type PermissionMode = z.infer<typeof PermissionModeSchema>;

export const PermissionDecisionSchema = z.enum(['allow_once', 'allow_always', 'deny']);
export type PermissionDecision = z.infer<typeof PermissionDecisionSchema>;

/* ------------------------------------------------------------------ */
/* Sessions                                                            */
/* ------------------------------------------------------------------ */

export const SessionSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  /** Absolute path of the workspace root the session operates in. */
  cwd: z.string().min(1),
  providerId: ProviderIdSchema,
  modelId: z.string().min(1),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  messageCount: z.number().int().nonnegative().default(0),
  usage: UsageSchema.optional(),
  /** Set when the session works in its own git worktree (`cwd`) of the project at `parent`. */
  worktree: z.object({ parent: z.string().min(1), branch: z.string().min(1) }).optional(),
});
export type Session = z.infer<typeof SessionSchema>;
