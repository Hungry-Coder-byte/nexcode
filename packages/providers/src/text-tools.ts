/**
 * Text-based tool-call protocol for models without native function calling.
 *
 * The model is instructed to emit calls as
 *   <tool_call>{"name": "read_file", "arguments": {"path": "a.txt"}}</tool_call>
 * and receives results as
 *   <tool_result name="read_file" id="...">...</tool_result>
 * The streaming parser below separates plain text from tool-call blocks, holding back any
 * partial tag at chunk boundaries so tags are never leaked to the user.
 */
import type { Message, ToolDefinition } from '@nexcode/shared';

export const TOOL_CALL_OPEN = '<tool_call>';
export const TOOL_CALL_CLOSE = '</tool_call>';

export function textToolProtocolPrompt(tools: ToolDefinition[]): string {
  const list = tools
    .map(
      (t) =>
        `### ${t.name}\n${t.description}\nParameters (JSON Schema): ${JSON.stringify(t.inputSchema)}`,
    )
    .join('\n\n');
  return [
    '# Tools',
    'You can call tools. To call a tool, output a block exactly in this format and then STOP and wait for the result:',
    `${TOOL_CALL_OPEN}{"name": "<tool name>", "arguments": { ... }}${TOOL_CALL_CLOSE}`,
    'Rules:',
    '- The block content must be a single valid JSON object with "name" and "arguments".',
    '- You may emit several tool_call blocks in one reply when the calls are independent.',
    '- Tool results arrive in the next user message inside <tool_result> blocks.',
    '- When no tool is needed, answer normally without any tool_call block.',
    '',
    'Available tools:',
    list,
  ].join('\n');
}

export interface ParsedTextToolCall {
  name: string;
  arguments: Record<string, unknown>;
  /** Raw block content when it could not be parsed as a valid call. */
  invalid?: string;
}

export type TextToolChunk =
  { type: 'text'; text: string } | { type: 'tool_call'; call: ParsedTextToolCall };

function stripFences(s: string): string {
  const t = s.trim();
  const m = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(t);
  return m?.[1] ?? t;
}

export function parseToolCallBlock(content: string): ParsedTextToolCall {
  const body = stripFences(content);
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      const name = obj.name ?? obj.tool;
      const args = obj.arguments ?? obj.parameters ?? obj.input ?? {};
      if (typeof name === 'string' && name && typeof args === 'object' && !Array.isArray(args)) {
        return { name, arguments: args as Record<string, unknown> };
      }
    }
  } catch {
    // reported as invalid below
  }
  const nameMatch = /"name"\s*:\s*"([^"]+)"/.exec(body);
  return { name: nameMatch?.[1] ?? 'unknown', arguments: {}, invalid: content };
}

/** Length of the longest suffix of `text` that is a proper prefix of `tag`. */
function partialTagSuffix(text: string, tag: string): number {
  const max = Math.min(text.length, tag.length - 1);
  for (let n = max; n > 0; n--) {
    if (tag.startsWith(text.slice(-n))) return n;
  }
  return 0;
}

export class TextToolCallParser {
  private buffer = '';
  private inCall = false;

  push(chunk: string): TextToolChunk[] {
    this.buffer += chunk;
    const out: TextToolChunk[] = [];
    for (;;) {
      if (!this.inCall) {
        const idx = this.buffer.indexOf(TOOL_CALL_OPEN);
        if (idx === -1) {
          const hold = partialTagSuffix(this.buffer, TOOL_CALL_OPEN);
          const emit = this.buffer.slice(0, this.buffer.length - hold);
          if (emit) out.push({ type: 'text', text: emit });
          this.buffer = this.buffer.slice(this.buffer.length - hold);
          return out;
        }
        const before = this.buffer.slice(0, idx);
        if (before) out.push({ type: 'text', text: before });
        this.buffer = this.buffer.slice(idx + TOOL_CALL_OPEN.length);
        this.inCall = true;
      } else {
        const idx = this.buffer.indexOf(TOOL_CALL_CLOSE);
        if (idx === -1) return out;
        out.push({ type: 'tool_call', call: parseToolCallBlock(this.buffer.slice(0, idx)) });
        this.buffer = this.buffer.slice(idx + TOOL_CALL_CLOSE.length);
        this.inCall = false;
      }
    }
  }

  /** Flushes remaining content at end of stream. An unterminated call is still parsed. */
  finish(): TextToolChunk[] {
    const rest = this.buffer;
    this.buffer = '';
    if (this.inCall) {
      this.inCall = false;
      return rest.trim() ? [{ type: 'tool_call', call: parseToolCallBlock(rest) }] : [];
    }
    return rest ? [{ type: 'text', text: rest }] : [];
  }
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/**
 * Rewrites a conversation so tool calls/results are plain text, for models that are driven
 * through the text protocol.
 */
export function messagesToTextProtocol(messages: Message[]): Message[] {
  return messages.map((m) => {
    if (!m.content.some((p) => p.type === 'tool_call' || p.type === 'tool_result')) return m;
    const content = m.content.map((p) => {
      if (p.type === 'tool_call') {
        return {
          type: 'text' as const,
          text: `${TOOL_CALL_OPEN}${JSON.stringify({ name: p.name, arguments: p.input })}${TOOL_CALL_CLOSE}`,
        };
      }
      if (p.type === 'tool_result') {
        return {
          type: 'text' as const,
          text: `<tool_result name="${escapeAttr(p.toolName)}" id="${escapeAttr(p.toolCallId)}"${p.isError ? ' error="true"' : ''}>\n${p.content}\n</tool_result>`,
        };
      }
      return p;
    });
    return { ...m, role: m.role === 'tool' ? ('user' as const) : m.role, content };
  });
}
