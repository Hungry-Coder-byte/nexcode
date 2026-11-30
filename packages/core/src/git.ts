import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { truncateMiddle } from '@nexcode/shared';

const run = promisify(execFile);

async function git(cwd: string, args: string[], timeout = 30_000): Promise<string> {
  try {
    const { stdout } = await run('git', args, {
      cwd,
      timeout,
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', LC_ALL: 'C' },
    });
    return stdout;
  } catch (err) {
    const e = err as { stderr?: string; stdout?: string; code?: number; message: string };
    // `git diff --no-index` exits 1 when the files differ; that's its normal output.
    if (args.includes('--no-index') && e.code === 1 && e.stdout) return e.stdout;
    const detail = (e.stderr ?? '').trim() || e.message;
    throw new Error(`git ${args[0] ?? ''} failed: ${detail}`);
  }
}

export interface GitInfo {
  /** Absolute repository root. */
  root: string;
  /** Current branch, or undefined on a detached HEAD. */
  branch: string | undefined;
  /** True before the first commit. */
  unborn: boolean;
}

/** Repository information for `cwd`, or undefined when it is not inside a git work tree. */
export async function gitInfo(cwd: string): Promise<GitInfo | undefined> {
  let root: string;
  try {
    root = path.resolve((await git(cwd, ['rev-parse', '--show-toplevel'], 5_000)).trim());
  } catch {
    return undefined;
  }
  const branch = (await git(cwd, ['branch', '--show-current'], 5_000)).trim() || undefined;
  const unborn = await git(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD'], 5_000).then(
    () => false,
    () => true,
  );
  return { root, branch, unborn };
}

/** Paths (relative to the repository root) among `files` that have uncommitted changes. */
export async function changedPaths(root: string, files: readonly string[]): Promise<string[]> {
  if (!files.length) return [];
  const rel = files.map((f) => toRepoPath(root, f));
  const out = await git(root, [
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=all',
    '--',
    ...rel,
  ]);
  const changed = new Set<string>();
  const entries = out.split('\0');
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i] ?? '';
    if (e.length < 4) continue;
    changed.add(e.slice(3));
    // Renames are followed by the original path, which we skip.
    if (e[0] === 'R' || e[0] === 'C') i++;
  }
  return rel.filter((p) => changed.has(p));
}

/** Combined diff (staged + unstaged + new files) for `files`, for drafting a commit message. */
export async function diffFor(
  root: string,
  files: readonly string[],
  maxChars = 60_000,
): Promise<string> {
  const rel = files.map((f) => toRepoPath(root, f));
  if (!rel.length) return '';
  const tracked = await git(root, ['diff', 'HEAD', '--no-color', '--', ...rel]).catch(() =>
    git(root, ['diff', '--cached', '--no-color', '--', ...rel]).catch(() => ''),
  );
  const untracked = (
    await git(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', ...rel])
  )
    .split('\0')
    .filter(Boolean);
  const added = await Promise.all(
    untracked.map((f) =>
      git(root, ['diff', '--no-index', '--no-color', '--', '/dev/null', f]).catch((e: unknown) =>
        e instanceof Error ? e.message : '',
      ),
    ),
  );
  return truncateMiddle([tracked, ...added].join('\n'), maxChars);
}

/**
 * Commits exactly `files` (relative or absolute) with `message`, leaving anything else that is
 * staged or modified alone. Returns the new commit's short hash.
 */
export async function commitFiles(
  root: string,
  files: readonly string[],
  message: string,
): Promise<string> {
  if (!message.trim()) throw new Error('A commit message is required.');
  const rel = await changedPaths(root, files);
  if (!rel.length) throw new Error('None of the selected files have changes to commit.');
  await git(root, ['add', '--all', '--', ...rel]);
  await git(root, ['commit', '--quiet', '-m', message.trim(), '--only', '--', ...rel]);
  return (await git(root, ['rev-parse', '--short', 'HEAD'])).trim();
}

/** The last few commit subjects, so drafted messages can follow the repository's style. */
export async function recentSubjects(root: string, count = 10): Promise<string[]> {
  return (await git(root, ['log', `-${String(count)}`, '--format=%s']).catch(() => ''))
    .split('\n')
    .filter(Boolean);
}

/** A valid branch name derived from free text, e.g. a session title. */
export function branchNameFrom(text: string, prefix = 'nexcode/'): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/, '');
  return `${prefix}${slug || 'changes'}`;
}

/** Creates `name` from the current commit and switches to it (uncommitted changes move along). */
export async function createBranch(root: string, name: string): Promise<void> {
  await git(root, ['check-ref-format', '--branch', name]);
  await git(root, ['switch', '--create', name]);
}

function toRepoPath(root: string, file: string): string {
  const abs = path.resolve(root, file);
  return path.relative(root, abs).split(path.sep).join('/');
}

/** System prompt for drafting a commit message from a diff. */
export const COMMIT_MESSAGE_INSTRUCTIONS = `You write git commit messages. Given a diff, reply with only the commit message, no preamble and no code fences:
- A subject line of at most 72 characters in the imperative mood ("Add …", "Fix …"), with no trailing period. If the repository's recent subjects use a convention such as "feat(scope): …", follow it.
- If the change needs explaining, a blank line and then a short body (wrapped at 72 characters) saying what changed and why. Skip the body for small, obvious changes.`;

/** Where Nexcode keeps worktrees for a repository: outside it, under the data directory. */
export function worktreesDir(dataDir: string, repoRoot: string): string {
  const hash = createHash('sha256').update(path.resolve(repoRoot)).digest('hex').slice(0, 8);
  return path.join(dataDir, 'worktrees', `${path.basename(repoRoot)}-${hash}`);
}

/**
 * Creates a worktree on a new branch from the current commit, for a session that works apart
 * from the main checkout. `name` is free text (e.g. the task); the folder and branch get a unique
 * slug from it.
 */
export async function createWorktree(
  repoRoot: string,
  dataDir: string,
  name: string,
): Promise<{ path: string; branch: string }> {
  const info = await gitInfo(repoRoot);
  if (!info) throw new Error('This project is not a git repository.');
  if (info.unborn) throw new Error('Make a first commit before creating a worktree.');
  const base = branchNameFrom(name);
  const existing = new Set(
    (await git(info.root, ['branch', '--list', '--format=%(refname:short)'])).split('\n'),
  );
  let branch = base;
  for (let i = 2; existing.has(branch); i++) branch = `${base}-${String(i)}`;
  const dir = path.join(worktreesDir(dataDir, info.root), branch.replace(/^nexcode\//, ''));
  await mkdir(path.dirname(dir), { recursive: true });
  await git(info.root, ['worktree', 'add', '--quiet', '-b', branch, dir]);
  return { path: await realpath(dir), branch };
}

/** Removes a worktree folder (refusing when it has uncommitted changes unless `force`). */
export async function removeWorktree(
  repoRoot: string,
  worktreePath: string,
  opts: { force?: boolean; deleteBranch?: string } = {},
): Promise<void> {
  await git(repoRoot, ['worktree', 'remove', ...(opts.force ? ['--force'] : []), worktreePath]);
  if (opts.deleteBranch) await git(repoRoot, ['branch', '-D', opts.deleteBranch]);
}

/**
 * Merges `branch` into the branch checked out in `repoRoot`. On conflicts the merge is aborted,
 * leaving the main checkout as it was, and the conflicting files are reported.
 */
export async function mergeBranch(repoRoot: string, branch: string): Promise<string> {
  const into = (await gitInfo(repoRoot))?.branch ?? 'HEAD';
  try {
    await git(repoRoot, [
      'merge',
      '--no-ff',
      '--no-edit',
      '-m',
      `Merge ${branch} into ${into}`,
      branch,
    ]);
  } catch (err) {
    const conflicts = (
      await git(repoRoot, ['diff', '--name-only', '--diff-filter=U']).catch(() => '')
    )
      .split('\n')
      .filter(Boolean);
    if (conflicts.length) {
      await git(repoRoot, ['merge', '--abort']).catch(() => '');
      throw new Error(
        `Merging ${branch} into ${into} conflicts in ${conflicts.join(', ')}. Nothing was changed; resolve it in a terminal with "git merge ${branch}".`,
      );
    }
    throw err;
  }
  return into;
}
