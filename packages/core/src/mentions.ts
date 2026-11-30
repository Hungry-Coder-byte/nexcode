import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { ContentPart } from '@nexcode/shared';
import { isBinary, runRipgrep } from './tools/fs-tools.js';
import { displayPath, resolveInWorkspace, type Workspace } from './workspace.js';

/** Largest file attached by an @-mention; bigger files are cut with a note. */
export const MENTION_MAX_FILE_CHARS = 100_000;
/** Most entries listed for an @-mentioned folder. */
export const MENTION_MAX_DIR_ENTRIES = 300;
/** Most @-mentions expanded per message. */
export const MENTION_MAX_COUNT = 20;

// `@` at the start or after whitespace (so emails don't match), then a path without spaces.
const MENTION_RE = /(?:^|(?<=\s))@([^\s@`"'<>]+)/g;

/** Unique @-mentioned paths in a message, with trailing punctuation removed. */
export function findMentions(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(MENTION_RE)) {
    const p = (m[1] ?? '').replace(/[.,;:!?)\]}]+$/, '');
    if (p) out.add(p);
  }
  return [...out].slice(0, MENTION_MAX_COUNT);
}

/** Lists workspace files (gitignore-aware), as forward-slash paths relative to `root`. */
export async function listWorkspaceFiles(
  root: string,
  signal: AbortSignal = new AbortController().signal,
  maxDepth?: number,
): Promise<string[]> {
  const args = ['--files', '--hidden', '--glob', '!.git', '--path-separator', '/'];
  if (maxDepth) args.push('--max-depth', String(maxDepth));
  const { stdout } = await runRipgrep(args, root, signal);
  return stdout
    .split('\n')
    .filter(Boolean)
    .map((f) => (f.startsWith('./') ? f.slice(2) : f))
    .sort();
}

async function attachFile(abs: string, rel: string): Promise<ContentPart | undefined> {
  const buf = await readFile(abs);
  if (isBinary(buf)) return undefined;
  let text = buf.toString('utf8');
  let note = '';
  if (text.length > MENTION_MAX_FILE_CHARS) {
    text = text.slice(0, MENTION_MAX_FILE_CHARS);
    note = `\n… truncated: the file is longer than ${String(MENTION_MAX_FILE_CHARS)} characters; use read_file for the rest.`;
  }
  return {
    type: 'text',
    text: `<mentioned-file path="${rel}">\n${text}${note}\n</mentioned-file>`,
    attachment: rel,
  };
}

async function attachDirectory(abs: string, rel: string): Promise<ContentPart> {
  const files = await listWorkspaceFiles(abs, undefined, 2);
  const shown = files.slice(0, MENTION_MAX_DIR_ENTRIES);
  const more =
    files.length > shown.length ? `\n… ${String(files.length - shown.length)} more files` : '';
  const dir = rel === '.' ? './' : `${rel.replace(/\/$/, '')}/`;
  return {
    type: 'text',
    text: `<mentioned-directory path="${dir}">\n${shown.join('\n') || '(empty)'}${more}\n</mentioned-directory>`,
    attachment: dir,
  };
}

/**
 * Attaches every @-mentioned file (its contents) or folder (a two-level listing) that exists in
 * the workspace, as extra text parts after the user's own content. Mentions that don't resolve to
 * something in the workspace (a username, a typo, a path outside it) are left as plain text.
 */
export async function expandMentions(
  input: string | ContentPart[],
  workspace: Workspace,
): Promise<ContentPart[]> {
  const parts: ContentPart[] = typeof input === 'string' ? [{ type: 'text', text: input }] : input;
  const text = parts
    .filter((p): p is Extract<ContentPart, { type: 'text' }> => p.type === 'text' && !p.attachment)
    .map((p) => p.text)
    .join('\n');
  if (!text.includes('@')) return parts;
  const attached: ContentPart[] = [];
  for (const mention of findMentions(text)) {
    try {
      const abs = await resolveInWorkspace(workspace, mention);
      const info = await stat(abs);
      const rel = displayPath(workspace, abs).split(path.sep).join('/');
      const part = info.isDirectory()
        ? await attachDirectory(abs, rel)
        : info.isFile()
          ? await attachFile(abs, rel)
          : undefined;
      if (part) attached.push(part);
    } catch {
      // Not a workspace path: keep it as ordinary text.
    }
  }
  return attached.length ? [...parts, ...attached] : parts;
}

/**
 * Ranks workspace paths (files, plus the folders they live in) for an @-mention query: a
 * case-insensitive subsequence match, preferring matches in the file name, contiguous runs and
 * shorter paths.
 */
export function rankPaths(files: readonly string[], query: string, limit = 50): string[] {
  const dirs = new Set<string>();
  for (const f of files) {
    const parts = f.split('/');
    for (let i = 1; i < parts.length; i++) dirs.add(`${parts.slice(0, i).join('/')}/`);
  }
  const all = [...[...dirs].sort(), ...files];
  const q = query.toLowerCase();
  if (!q) return all.filter((p) => !p.slice(0, -1).includes('/')).slice(0, limit);
  const scored: { p: string; score: number }[] = [];
  for (const p of all) {
    const s = score(p.toLowerCase(), q);
    if (s !== undefined) scored.push({ p, score: s });
  }
  scored.sort((a, b) => b.score - a.score || a.p.length - b.p.length || a.p.localeCompare(b.p));
  return scored.slice(0, limit).map((s) => s.p);
}

function score(p: string, q: string): number | undefined {
  const base = p.replace(/\/$/, '').split('/').pop() ?? p;
  if (base.startsWith(q)) return 1000 - p.length;
  if (base.includes(q)) return 800 - p.length;
  if (p.includes(q)) return 600 - p.length;
  let i = 0;
  let run = 0;
  let best = 0;
  let last = -2;
  for (let j = 0; j < p.length && i < q.length; j++) {
    if (p[j] === q[i]) {
      run = j === last + 1 ? run + 1 : 1;
      best = Math.max(best, run);
      last = j;
      i++;
    }
  }
  return i === q.length ? 100 + best * 10 - p.length : undefined;
}
