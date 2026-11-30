import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  branchNameFrom,
  changedPaths,
  commitFiles,
  createBranch,
  createWorktree,
  diffFor,
  gitInfo,
  mergeBranch,
  recentSubjects,
  removeWorktree,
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
    // Keep file contents byte-for-byte on Windows runners (no CRLF conversion).
    await sh(dir, 'config', 'core.autocrlf', 'false');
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

  // ~20 git commands: slow on Windows runners, so a longer timeout than the 5 s default.
  it(
    'creates worktrees on unique branches outside the repo, merges and removes them',
    { timeout: 30_000 },
    async () => {
      const data = await tempDir('nexcode-wt-data-');
      try {
        const a = await createWorktree(dir, data.dir, 'Add login form');
        const b = await createWorktree(dir, data.dir, 'Add login form');
        expect(a.branch).toBe('nexcode/add-login-form');
        expect(b.branch).toBe('nexcode/add-login-form-2');
        expect(a.path.startsWith(data.dir)).toBe(true);
        expect((await gitInfo(a.path))?.branch).toBe(a.branch);

        // Work in the worktree, commit, merge back into main.
        await writeFile(path.join(a.path, 'login.txt'), 'form\n');
        await commitFiles(a.path, ['login.txt'], 'Add login form');
        expect(await mergeBranch(dir, a.branch)).toBe('main');
        expect(await readFile(path.join(dir, 'login.txt'), 'utf8')).toBe('form\n');

        // A conflicting change is aborted and reported, leaving main untouched.
        await writeFile(path.join(b.path, 'a.txt'), 'from worktree\n');
        await commitFiles(b.path, ['a.txt'], 'Change a in worktree');
        await writeFile(path.join(dir, 'a.txt'), 'from main\n');
        await commitFiles(dir, ['a.txt'], 'Change a on main');
        await expect(mergeBranch(dir, b.branch)).rejects.toThrow(/conflicts in a\.txt/);
        expect(await sh(dir, 'status', '--porcelain')).toBe('');
        expect(await readFile(path.join(dir, 'a.txt'), 'utf8')).toBe('from main\n');

        // Removing refuses uncommitted work unless forced.
        await writeFile(path.join(b.path, 'wip.txt'), 'wip');
        await expect(removeWorktree(dir, b.path)).rejects.toThrow();
        await removeWorktree(dir, b.path, { force: true, deleteBranch: b.branch });
        await removeWorktree(dir, a.path, { deleteBranch: a.branch });
        expect(await sh(dir, 'worktree', 'list', '--porcelain')).not.toContain('nexcode/');
        expect(await sh(dir, 'branch', '--list', 'nexcode/*')).toBe('');
      } finally {
        await data.cleanup();
      }
    },
  );
});
