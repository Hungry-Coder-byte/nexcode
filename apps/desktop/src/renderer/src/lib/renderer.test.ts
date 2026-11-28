import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SessionView } from '../../../shared/ipc';
import { matches } from './shortcuts';

describe('shortcuts', () => {
  const ev = (key: string, mods: Partial<KeyboardEvent> = {}) =>
    ({
      key,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      ...mods,
    }) as KeyboardEvent;
  const mod = navigator.userAgent.includes('Mac') ? { metaKey: true } : { ctrlKey: true };
  it('matches mod/shift accelerators', () => {
    expect(matches(ev('n', mod), 'mod+n')).toBe(true);
    expect(matches(ev('n'), 'mod+n')).toBe(false);
    expect(matches(ev('N', { ...mod, shiftKey: true }), 'mod+shift+n')).toBe(true);
    expect(matches(ev('n', mod), 'mod+shift+n')).toBe(false);
    expect(matches(ev(',', mod), 'mod+,')).toBe(true);
  });
});

describe('store event reducer', () => {
  const view: SessionView = {
    session: {
      id: 's1',
      title: 'T',
      cwd: '/p',
      providerId: 'ollama',
      modelId: 'm',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      messageCount: 0,
    },
    messages: [],
    running: false,
    todos: [],
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
    mode: 'ask',
    model: {
      id: 'm',
      providerId: 'ollama',
      contextWindow: 1000,
      supportsTools: true,
      supportsVision: false,
      supportsStreaming: true,
    },
    mcp: [],
    turns: [],
    ignoredProjectKeys: [],
  };
  beforeAll(() => {
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => setTimeout(cb, 0));
    vi.stubGlobal('window', {
      nexcode: {
        sessions: { open: () => Promise.resolve(view), list: () => Promise.resolve([]) },
        agent: { send: () => Promise.resolve() },
      },
    });
  });
  afterAll(() => vi.unstubAllGlobals());

  it('tracks streaming text, tool calls, results and usage', async () => {
    const store = await import('./store');
    await store.openSession('s1');
    expect(store.getState().activeId).toBe('s1');
    store.applyEvent('s1', { type: 'turn_start', turnId: 't1' });
    store.applyEvent('s1', { type: 'text_delta', text: 'Hel' });
    store.applyEvent('s1', { type: 'text_delta', text: 'lo' });
    await new Promise((r) => setTimeout(r, 5));
    expect(store.getState().states.s1?.liveText).toBe('Hello');
    store.applyEvent('s1', {
      type: 'tool_call',
      toolCall: { id: 'c1', name: 'shell', input: { command: 'ls' } },
      description: 'Run: ls',
      kind: 'execute',
    });
    store.applyEvent('s1', { type: 'tool_output', toolCallId: 'c1', chunk: 'a.txt\n' });
    store.applyEvent('s1', {
      type: 'tool_result',
      toolCallId: 'c1',
      toolName: 'shell',
      content: 'a.txt',
      isError: false,
      durationMs: 5,
      display: { kind: 'shell', command: 'ls', exitCode: 0, background: false },
    });
    store.applyEvent('s1', {
      type: 'usage',
      usage: { inputTokens: 5, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 },
      total: { inputTokens: 5, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 },
    });
    const s = store.getState().states.s1;
    expect(s?.running).toBe(true);
    expect(s?.descriptions.c1).toBe('Run: ls');
    expect(s?.toolOutput.c1).toBe('a.txt\n');
    expect(s?.results.c1?.content).toBe('a.txt');
    expect(s?.agentLog).toContain('a.txt');
    expect(s?.usage.inputTokens).toBe(5);
  });
});
