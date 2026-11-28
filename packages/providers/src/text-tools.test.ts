import { createMessage } from '@nexcode/shared';
import { describe, expect, it } from 'vitest';
import {
  TextToolCallParser,
  messagesToTextProtocol,
  parseToolCallBlock,
  textToolProtocolPrompt,
  type TextToolChunk,
} from './text-tools.js';

function feed(chunks: string[]): TextToolChunk[] {
  const p = new TextToolCallParser();
  const out = chunks.flatMap((c) => p.push(c));
  out.push(...p.finish());
  // merge adjacent text for easier assertions
  const merged: TextToolChunk[] = [];
  for (const c of out) {
    const last = merged[merged.length - 1];
    if (c.type === 'text' && last?.type === 'text') last.text += c.text;
    else merged.push(c.type === 'text' ? { ...c } : c);
  }
  return merged;
}

describe('TextToolCallParser', () => {
  it('passes plain text through', () => {
    expect(feed(['Hello ', 'world'])).toEqual([{ type: 'text', text: 'Hello world' }]);
  });

  it('extracts a tool call split across arbitrary chunk boundaries', () => {
    const full =
      'Let me look.<tool_call>{"name": "read_file", "arguments": {"path": "a.txt"}}</tool_call>Done';
    for (let size = 1; size <= 7; size++) {
      const chunks: string[] = [];
      for (let i = 0; i < full.length; i += size) chunks.push(full.slice(i, i + size));
      expect(feed(chunks)).toEqual([
        { type: 'text', text: 'Let me look.' },
        { type: 'tool_call', call: { name: 'read_file', arguments: { path: 'a.txt' } } },
        { type: 'text', text: 'Done' },
      ]);
    }
  });

  it('handles multiple calls and fenced JSON', () => {
    const out = feed([
      '<tool_call>```json\n{"name":"a","arguments":{}}\n```</tool_call>',
      '<tool_call>{"name":"b","arguments":{"x":1}}</tool_call>',
    ]);
    expect(out).toEqual([
      { type: 'tool_call', call: { name: 'a', arguments: {} } },
      { type: 'tool_call', call: { name: 'b', arguments: { x: 1 } } },
    ]);
  });

  it('does not swallow text that merely resembles the tag', () => {
    expect(feed(['a < b and <tool', 'box> ok'])).toEqual([
      { type: 'text', text: 'a < b and <toolbox> ok' },
    ]);
  });

  it('reports invalid JSON and parses unterminated calls at end of stream', () => {
    const bad = feed(['<tool_call>{"name": "x", "arguments": {oops}</tool_call>']);
    expect(bad[0]).toMatchObject({
      type: 'tool_call',
      call: { name: 'x', invalid: expect.any(String) },
    });
    const unterminated = feed(['<tool_call>{"name":"y","arguments":{"k":"v"}}']);
    expect(unterminated).toEqual([
      { type: 'tool_call', call: { name: 'y', arguments: { k: 'v' } } },
    ]);
  });

  it('accepts alternative argument keys', () => {
    expect(parseToolCallBlock('{"name":"t","parameters":{"a":1}}')).toEqual({
      name: 't',
      arguments: { a: 1 },
    });
  });
});

describe('text protocol conversion', () => {
  it('describes tools in the prompt', () => {
    const prompt = textToolProtocolPrompt([
      { name: 'read_file', description: 'Read a file', inputSchema: { type: 'object' } },
    ]);
    expect(prompt).toContain('<tool_call>');
    expect(prompt).toContain('### read_file');
  });

  it('rewrites tool calls and results as text', () => {
    const msgs = messagesToTextProtocol([
      createMessage('assistant', [
        { type: 'tool_call', id: 'c1', name: 'read_file', input: { path: 'a' } },
      ]),
      createMessage('tool', [
        {
          type: 'tool_result',
          toolCallId: 'c1',
          toolName: 'read_file',
          content: 'hi',
          isError: false,
        },
      ]),
    ]);
    expect(msgs[0]?.content[0]).toEqual({
      type: 'text',
      text: '<tool_call>{"name":"read_file","arguments":{"path":"a"}}</tool_call>',
    });
    expect(msgs[1]?.role).toBe('user');
    expect(msgs[1]?.content[0]).toMatchObject({ type: 'text' });
    expect((msgs[1]?.content[0] as { text: string }).text).toContain(
      '<tool_result name="read_file" id="c1">',
    );
  });
});
