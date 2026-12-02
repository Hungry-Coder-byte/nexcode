import { describe, expect, it } from 'vitest';
import type { Message } from '@nexcode/shared';
import { fileKind, turnFiles } from '../shared/preview.js';
import { isOpenable, isServable, previewCsp, previewHeaders } from './preview-policy.js';

describe('preview policy', () => {
  it('never serves hidden files, dependencies or unknown types', () => {
    expect(['index.html', 'a/b.css', 'img\\x.png'].every(isServable)).toBe(true);
    for (const p of [
      '',
      '.env',
      '.git/config',
      'a/.secret/x.js',
      'node_modules/x/i.js',
      'x.ts',
      'id_rsa',
      'a.pem',
    ])
      expect(isServable(p), p).toBe(false);
  });
  it('blocks connections always, and the network for automatic thumbnails', () => {
    for (const offline of [true, false]) {
      expect(previewCsp(offline)).toContain("connect-src 'none'");
      expect(previewCsp(offline)).toContain("form-action 'none'");
    }
    expect(previewCsp(true)).not.toContain('https:');
  });
  it('shares scripts, styles and fonts with opaque origins, but not data', () => {
    const cors = (f: string) => 'access-control-allow-origin' in previewHeaders(f, false);
    expect([cors('a.js'), cors('a.css'), cors('a.woff2')]).toEqual([true, true, true]);
    expect([cors('a.json'), cors('a.html'), cors('a.png')]).toEqual([false, false, false]);
  });
  it('opens documents, never scripts', () => {
    expect(isOpenable('a.html')).toBe(true);
    for (const f of ['a.sh', 'a.command', 'a.exe', 'a.js', 'a']) expect(isOpenable(f)).toBe(false);
  });
});

describe('turnFiles', () => {
  const at = '2026-01-01T00:00:00.000Z';
  const msg = (id: string, role: Message['role'], content: Message['content']): Message => ({
    id,
    role,
    content,
    createdAt: at,
  });
  const write = (id: string, path: string, name = 'write_file') =>
    ({ type: 'tool_call', id, name, input: { path } }) as const;
  it('groups files by turn, skipping failed edits', () => {
    const t = turnFiles(
      [
        msg('u1', 'user', [{ type: 'text', text: 'make site.html' }]),
        msg('a1', 'assistant', [write('c1', './site/index.html'), write('c2', 'bad.html')]),
        msg('r1', 'user', [
          {
            type: 'tool_result',
            toolCallId: 'c1',
            toolName: 'write_file',
            isError: false,
            content: 'ok',
          },
        ]),
        msg('a2', 'assistant', [
          {
            type: 'text',
            text: 'See `site/index.html`, `out/chart.png` and https://x.com/logo.png',
          },
        ]),
        msg('u2', 'user', [{ type: 'text', text: 'thanks' }]),
        msg('a3', 'assistant', [{ type: 'text', text: 'Welcome' }]),
      ],
      (id) => id === 'c2',
    );
    expect([...t.keys()]).toEqual(['a2']);
    expect(t.get('a2')).toMatchObject({
      written: ['site/index.html'],
      mentioned: ['out/chart.png'],
    });
  });
  it('classifies files', () => {
    expect(['a.HTML', 'a.svg', 'a.md', 'a.pdf', 'Makefile'].map(fileKind)).toEqual([
      'html',
      'image',
      'markdown',
      'document',
      'code',
    ]);
  });
});
