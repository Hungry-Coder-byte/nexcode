/**
 * Performance checks (opt-in: `pnpm --filter @nexcode/core test:perf`).
 * - glob/grep on a 100k-file repository
 * - session store with 1,000 messages
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createMessage } from '@nexcode/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SessionStore } from './sessions.js';
import { tempDir, toolContext } from './test-helpers.js';
import { globTool, grepTool } from './tools/index.js';

const FILES = 100_000;
let dir: string;
let cleanup: () => Promise<void>;

beforeAll(async () => {
  ({ dir, cleanup } = await tempDir('nexcode-perf-'));
  await mkdir(path.join(dir, '.git'));
  const writes: Promise<void>[] = [];
  for (let d = 0; d < 1_000; d++) {
    const sub = path.join(dir, 'src', `module${String(d)}`);
    await mkdir(sub, { recursive: true });
    for (let f = 0; f < FILES / 1_000; f++) {
      const body = `export const value${String(f)} = ${String(d * 100 + f)};\n${d === 777 && f === 42 ? 'export const NEEDLE_MARKER = true;\n' : ''}`;
      writes.push(writeFile(path.join(sub, `file${String(f)}.ts`), body));
    }
    if (writes.length > 5_000) await Promise.all(writes.splice(0));
  }
  await Promise.all(writes);
}, 600_000);
afterAll(async () => cleanup());

describe('performance', () => {
  it(`globs ${String(FILES)} files quickly`, async () => {
    const ctx = await toolContext(dir);
    const t = performance.now();
    const res = await globTool.execute({ pattern: '**/file42.ts', limit: 5_000 }, ctx);
    const ms = performance.now() - t;
    console.log(`glob over ${String(FILES)} files: ${ms.toFixed(0)} ms`);
    expect(res.content.split('\n')).toHaveLength(1_000);
    expect(ms).toBeLessThan(5_000);
  }, 60_000);

  it(`greps ${String(FILES)} files quickly`, async () => {
    const ctx = await toolContext(dir);
    const t = performance.now();
    const res = await grepTool.execute({ pattern: 'NEEDLE_MARKER' }, ctx);
    const ms = performance.now() - t;
    console.log(`grep over ${String(FILES)} files: ${ms.toFixed(0)} ms`);
    expect(res.content).toContain('src/module777/file42.ts');
    expect(ms).toBeLessThan(5_000);
  }, 60_000);

  it('appends and loads a 1,000-message session quickly', async () => {
    const store = new SessionStore(path.join(dir, '.data'));
    const s = await store.create({ cwd: dir, providerId: 'ollama', modelId: 'm' });
    const t = performance.now();
    for (let i = 0; i < 1_000; i++) {
      await store.appendMessages(s.id, [
        createMessage(i % 2 ? 'assistant' : 'user', `message ${String(i)} `.repeat(40)),
      ]);
    }
    const appendMs = performance.now() - t;
    const t2 = performance.now();
    const loaded = await new SessionStore(path.join(dir, '.data')).load(s.id);
    const loadMs = performance.now() - t2;
    console.log(`1,000 appends: ${appendMs.toFixed(0)} ms; load: ${loadMs.toFixed(0)} ms`);
    expect(loaded.messages).toHaveLength(1_000);
    expect(loadMs).toBeLessThan(1_000);
  }, 120_000);
});
