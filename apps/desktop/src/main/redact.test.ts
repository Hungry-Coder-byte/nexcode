import { mkdtemp, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { redact } from './redact.js';
// @ts-expect-error -- plain ESM build script without type declarations
import { fixSpawnHelpers } from '../../scripts/fix-node-pty.mjs';

describe('redact', () => {
  it('removes API keys from log text', () => {
    const line =
      'calling with sk-ant-api03-abcdefghijklmnopqrstuv and sk-proj-1234567890abcdefgh, AIzaSyA1234567890abcdefghijklmnop';
    const out = redact(line);
    expect(out).not.toMatch(/sk-ant-api03|sk-proj-123|AIzaSy/);
    expect(out).toContain('[redacted]');
    expect(redact('{"apiKey": "secret-value-123"}')).toBe('{"apiKey": "[redacted]"}');
    expect(redact('Authorization: Bearer abc.def.ghi')).toBe('Authorization: Bearer [redacted]');
    expect(redact('nothing secret here')).toBe('nothing secret here');
  });
});

describe('fixSpawnHelpers', () => {
  // Windows has no POSIX executable bit (and the postinstall script exits early there).
  it.skipIf(process.platform === 'win32')(
    'restores the executable bit on node-pty spawn-helper files',
    async () => {
      const dir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-pty-'));
      try {
        await mkdir(path.join(dir, 'prebuilds', 'darwin-arm64'), { recursive: true });
        const helper = path.join(dir, 'prebuilds', 'darwin-arm64', 'spawn-helper');
        await writeFile(helper, 'x', { mode: 0o644 });
        const fixed = (fixSpawnHelpers as (d: string) => string[])(dir);
        expect(fixed).toEqual([helper]);
        expect((await stat(helper)).mode & 0o111).not.toBe(0);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );
});
