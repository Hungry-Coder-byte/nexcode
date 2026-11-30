import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  branchNameFrom,
  changedPaths,
  commitFiles,
  createBranch,
  diffFor,
  gitInfo,
  recentSubjects,
} from './git.js';
import { tempDir } from './test-helpers.js';

const run = promisify(execFile);
const sh = async (cwd: string, ...args: string[]) =>
  (await run('git', args, { cwd })).stdout.trim();

describe('git helpers', () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  beforeEach(async () => {
    ({ dir, cleanup } = await tempDir('nexcode-git-'));
    await sh(dir, 'init', '--quiet', '--initial-branch=main');
    await sh(dir, 'config', 'user.email', 'test@example.com');
    await sh(dir, 'config', 'user.name', 'Test');
    await sh(dir, 'config', 'commit.gpgsign', 'false');
    await writeFile(path.join(dir, 'a.txt'), 'a\n');
    await writeFile(path.join(dir, 'b.txt'), 'b\n');
    await sh(dir, 'add', '.');
    await sh(dir, 'commit', '--quiet', '-m', 'feat: initial commit');
  });
  afterEach(() => cleanup());

  it('reports repository info, and nothing outside a repository', async () => {
    expect(await gitInfo(dir)).toEqual({ root: dir, branch: 'main', unborn: false });
    const outside = await tempDir('nexcode-nogit-');
    try {
      expect(await gitInfo(outside.dir)).toBeUndefined();
    } finally {
      await outside.cleanup();
    }
  });

  it('commits only the selected files, including new ones, and leaves the rest alone', async () => {
    await writeFile(path.join(dir, 'a.txt'), 'a2\n');
    await writeFile(path.join(dir, 'b.txt'), 'b2\n');
    await writeFile(path.join(dir, 'new.txt'), 'new\n');
    await sh(dir, 'add', 'b.txt'); // staged by the user, not part of this commit
    expect(await changedPaths(dir, ['a.txt', path.join(dir, 'new.txt'), 'missing.txt'])).toEqual([
      'a.txt',
      'new.txt',
    ]);
    const diff = await diffFor(dir, ['a.txt', 'new.txt']);
    expect(diff).toContain('+a2');
    expect(diff).toContain('+new');
    expect(diff).not.toContain('b2');

    const hash = await commitFiles(dir, ['a.txt', 'new.txt'], 'Update a and add new\n');
    expect(hash).toMatch(/^[0-9a-f]{7,}$/);
    expect(await sh(dir, 'show', '--name-only', '--format=%s', 'HEAD')).toBe(
      'Update a and add new\n\na.txt\nnew.txt',
    );
    // b.txt is still staged and uncommitted.
    expect(await sh(dir, 'status', '--porcelain')).toBe('M  b.txt');
    expect(await recentSubjects(dir)).toEqual(['Update a and add new', 'feat: initial commit']);
  });

  it('refuses empty messages and commits with nothing to commit', async () => {
    await expect(commitFiles(dir, ['a.txt'], ' ')).rejects.toThrow('message is required');
    await expect(commitFiles(dir, ['a.txt'], 'msg')).rejects.toThrow(/no changes|None of/);
  });

  it('creates and switches to a new branch, keeping uncommitted changes', async () => {
    await writeFile(path.join(dir, 'a.txt'), 'wip\n');
    await createBranch(dir, branchNameFrom('Fix: formatCents decimals!'));
    expect((await gitInfo(dir))?.branch).toBe('nexcode/fix-formatcents-decimals');
    expect(await sh(dir, 'status', '--porcelain')).toBe('M a.txt');
    await expect(createBranch(dir, 'bad..name')).rejects.toThrow();
    expect(branchNameFrom('   ')).toBe('nexcode/changes');
  });
});
