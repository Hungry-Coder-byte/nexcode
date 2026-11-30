import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ContentPart } from '@nexcode/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  expandMentions,
  findMentions,
  listWorkspaceFiles,
  MENTION_MAX_FILE_CHARS,
  rankPaths,
} from './mentions.js';
import { tempDir } from './test-helpers.js';
import { createWorkspace, type Workspace } from './workspace.js';

describe('findMentions', () => {
  it('finds @paths at word starts, ignoring emails and trailing punctuation', () => {
    expect(
      findMentions('Look at @src/a.ts, and @lib/ (also @src/a.ts). Mail me at dev@example.com'),
    ).toEqual(['src/a.ts', 'lib/']);
    expect(findMentions('@README.md')).toEqual(['README.md']);
    expect(findMentions('no mentions here')).toEqual([]);
  });
});

describe('expandMentions', () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  let ws: Workspace;
  beforeAll(async () => {
    ({ dir, cleanup } = await tempDir());
    await mkdir(path.join(dir, 'src', 'deep'), { recursive: true });
    await writeFile(path.join(dir, 'src', 'a.ts'), 'export const a = 1;\n');
    await writeFile(path.join(dir, 'src', 'deep', 'b.ts'), 'export const b = 2;\n');
    await writeFile(path.join(dir, 'big.txt'), 'x'.repeat(MENTION_MAX_FILE_CHARS + 10));
    await writeFile(path.join(dir, 'blob.bin'), Buffer.from([0, 1, 2, 0, 3]));
    ws = await createWorkspace(dir);
  });
  afterAll(() => cleanup());

  const attachments = (parts: ContentPart[]) =>
    parts.flatMap((p) => (p.type === 'text' && p.attachment ? [p.attachment] : []));

  it('attaches mentioned files and folders after the user text', async () => {
    const parts = await expandMentions('Explain @src/a.ts using @src/', ws);
    expect(parts[0]).toEqual({ type: 'text', text: 'Explain @src/a.ts using @src/' });
    expect(attachments(parts)).toEqual(['src/a.ts', 'src/']);
    const file = parts[1];
    expect(file?.type === 'text' && file.text).toContain('export const a = 1;');
    const folder = parts[2];
    expect(folder?.type === 'text' && folder.text).toContain('deep/b.ts');
  });

  it('leaves unknown, outside, binary and email mentions as plain text', async () => {
    const input = 'Ping @alice about @../etc/passwd, @blob.bin and me@src/a.ts';
    const parts = await expandMentions(input, ws);
    expect(parts).toEqual([{ type: 'text', text: input }]);
  });

  it('truncates very large files with a note', async () => {
    const parts = await expandMentions('see @big.txt', ws);
    const big = parts[1];
    expect(big?.type === 'text' && big.text).toContain('truncated');
    expect(big?.type === 'text' && big.text.length).toBeLessThan(MENTION_MAX_FILE_CHARS + 500);
  });

  it('keeps images and other parts, expanding only text', async () => {
    const parts = await expandMentions(
      [
        { type: 'image', mediaType: 'image/png', data: 'AA==' },
        { type: 'text', text: 'what is in @src/a.ts?' },
      ],
      ws,
    );
    expect(parts.map((p) => p.type)).toEqual(['image', 'text', 'text']);
    expect(attachments(parts)).toEqual(['src/a.ts']);
  });

  it('lists workspace files with forward slashes', async () => {
    expect(await listWorkspaceFiles(dir)).toEqual([
      'big.txt',
      'blob.bin',
      'src/a.ts',
      'src/deep/b.ts',
    ]);
  });
});

describe('rankPaths', () => {
  const files = ['README.md', 'src/app/Chat.tsx', 'src/app/chat-utils.ts', 'docs/chat.md'];

  it('prefers file-name matches and includes folders', () => {
    const ranked = rankPaths(files, 'chat');
    expect(ranked.slice(0, 3)).toEqual([
      'docs/chat.md',
      'src/app/Chat.tsx',
      'src/app/chat-utils.ts',
    ]);
    expect(rankPaths(files, 'app')).toContain('src/app/');
  });

  it('matches subsequences and lists the top level for an empty query', () => {
    expect(rankPaths(files, 'cht')).toContain('src/app/Chat.tsx');
    expect(rankPaths(files, '')).toEqual(['docs/', 'src/', 'README.md']);
    expect(rankPaths(files, 'zzz')).toEqual([]);
  });
});
