import { describe, expect, it } from 'vitest';
import {
  ContentPartSchema,
  MessageSchema,
  ModelInfoSchema,
  PermissionDecisionSchema,
  ProviderIdSchema,
  SessionSchema,
  ToolDefinitionSchema,
  UsageSchema,
} from './schemas.js';
import { addUsage, createMessage, messageText, truncateMiddle, EMPTY_USAGE } from './utils.js';

describe('shared schemas', () => {
  it('parses every content part kind', () => {
    const parts = [
      { type: 'text', text: 'hello' },
      { type: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=' },
      { type: 'tool_call', id: 'call_1', name: 'read_file', input: { path: 'a.txt' } },
      { type: 'tool_result', toolCallId: 'call_1', toolName: 'read_file', content: 'hi' },
    ];
    for (const p of parts) expect(ContentPartSchema.parse(p)).toMatchObject(p);
    expect(ContentPartSchema.parse(parts[3]).type).toBe('tool_result');
  });

  it('rejects unknown content parts', () => {
    expect(() => ContentPartSchema.parse({ type: 'video', url: 'x' })).toThrow();
  });

  it('validates messages created by createMessage', () => {
    const msg = createMessage('user', 'Fix the bug');
    expect(MessageSchema.parse(msg)).toEqual(msg);
    expect(messageText(msg)).toBe('Fix the bug');
  });

  it('validates tool definitions and tool names', () => {
    const def = {
      name: 'read_file',
      description: 'Read a file',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    };
    expect(ToolDefinitionSchema.parse(def).name).toBe('read_file');
    expect(() => ToolDefinitionSchema.parse({ ...def, name: 'bad name!' })).toThrow();
  });

  it('knows available and coming-soon provider ids', () => {
    expect(ProviderIdSchema.parse('ollama')).toBe('ollama');
    expect(ProviderIdSchema.parse('bedrock')).toBe('bedrock');
    expect(() => ProviderIdSchema.parse('nope')).toThrow();
  });

  it('validates model info, usage, session, permission decisions', () => {
    expect(
      ModelInfoSchema.parse({
        id: 'm',
        providerId: 'openai',
        contextWindow: 128000,
        supportsTools: true,
        supportsVision: false,
        supportsStreaming: true,
      }).id,
    ).toBe('m');
    expect(UsageSchema.parse({ inputTokens: 1, outputTokens: 2 })).toEqual({
      inputTokens: 1,
      outputTokens: 2,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
    const now = new Date().toISOString();
    expect(
      SessionSchema.parse({
        id: 's',
        title: 't',
        cwd: '/tmp',
        providerId: 'anthropic',
        modelId: 'x',
        createdAt: now,
        updatedAt: now,
      }).messageCount,
    ).toBe(0);
    expect(PermissionDecisionSchema.options).toEqual(['allow_once', 'allow_always', 'deny']);
  });
});

describe('shared utils', () => {
  it('adds usage', () => {
    expect(addUsage(EMPTY_USAGE, { inputTokens: 3, cacheReadTokens: 1 })).toEqual({
      inputTokens: 3,
      outputTokens: 0,
      cacheReadTokens: 1,
      cacheWriteTokens: 0,
    });
  });

  it('truncates the middle of long strings', () => {
    const s = 'a'.repeat(500) + 'b'.repeat(500);
    const t = truncateMiddle(s, 200);
    expect(t.length).toBeLessThan(260);
    expect(t.startsWith('a')).toBe(true);
    expect(t.endsWith('b')).toBe(true);
    expect(t).toContain('characters truncated');
    expect(truncateMiddle('short', 200)).toBe('short');
  });
});
