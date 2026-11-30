import { randomUUID } from 'node:crypto';
import type { ContentPart, Message, Role, Usage } from './schemas.js';

export const EMPTY_USAGE: Readonly<Usage> = Object.freeze({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
});

export function addUsage(a: Usage, b: Partial<Usage>): Usage {
  return {
    inputTokens: a.inputTokens + (b.inputTokens ?? 0),
    outputTokens: a.outputTokens + (b.outputTokens ?? 0),
    cacheReadTokens: a.cacheReadTokens + (b.cacheReadTokens ?? 0),
    cacheWriteTokens: a.cacheWriteTokens + (b.cacheWriteTokens ?? 0),
  };
}

export function newId(prefix?: string): string {
  const id = randomUUID();
  return prefix ? `${prefix}_${id}` : id;
}

export function createMessage(role: Role, content: ContentPart[] | string): Message {
  return {
    id: newId('msg'),
    role,
    content: typeof content === 'string' ? [{ type: 'text', text: content }] : content,
    createdAt: new Date().toISOString(),
  };
}

/** Concatenate the text parts of a message (what was typed, not @-mention attachments). */
export function messageText(message: Pick<Message, 'content'>): string {
  return message.content
    .filter((p): p is Extract<ContentPart, { type: 'text' }> => p.type === 'text' && !p.attachment)
    .map((p) => p.text)
    .join('');
}

/** Exhaustiveness helper for discriminated unions. */
export function assertNever(value: never, message = 'Unexpected value'): never {
  throw new Error(`${message}: ${JSON.stringify(value)}`);
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

/** Truncate a string to roughly maxChars, keeping head and tail. */
export function truncateMiddle(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const keep = Math.max(0, maxChars - 80);
  const head = Math.ceil(keep * 0.6);
  const tail = keep - head;
  const omitted = text.length - head - tail;
  return `${text.slice(0, head)}\n\n… [${omitted} characters truncated] …\n\n${tail > 0 ? text.slice(-tail) : ''}`;
}

export const APP_NAME = 'Nexcode';
export const APP_ID = 'com.nexcode.desktop';
export const CLI_NAME = 'nexcode';
export const GLOBAL_CONFIG_DIRNAME = '.nexcode';
export const PROJECT_CONFIG_DIRNAME = '.nexcode';
export const PROJECT_INSTRUCTIONS_FILE = 'NEXCODE.md';
export const KEYCHAIN_SERVICE = 'nexcode';
