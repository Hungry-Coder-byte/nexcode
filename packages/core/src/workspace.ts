import { realpath } from 'node:fs/promises';
import path from 'node:path';

export class PathOutsideWorkspaceError extends Error {
  constructor(
    readonly requested: string,
    readonly root: string,
  ) {
    super(
      `Path "${requested}" is outside the workspace (${root}). Add the directory to ` +
        `permissions.additionalDirectories to allow access.`,
    );
    this.name = 'PathOutsideWorkspaceError';
  }
}

function isWithin(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** Resolves the real path of the longest existing prefix of `p` (follows symlinks). */
async function realpathOfExistingPrefix(p: string): Promise<string> {
  let current = p;
  const tail: string[] = [];
  for (;;) {
    try {
      const real = await realpath(current);
      return tail.length ? path.join(real, ...tail.reverse()) : real;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw err;
      const parent = path.dirname(current);
      if (parent === current) return p;
      tail.push(path.basename(current));
      current = parent;
    }
  }
}

export interface Workspace {
  /** Absolute, real path of the workspace root. */
  root: string;
  /** Additional absolute directories the agent may access. */
  additionalDirectories: string[];
}

export async function createWorkspace(
  root: string,
  additionalDirectories: string[] = [],
): Promise<Workspace> {
  const realRoot = await realpath(path.resolve(root));
  const extras = await Promise.all(
    additionalDirectories.map((d) => realpathOfExistingPrefix(path.resolve(d))),
  );
  return { root: realRoot, additionalDirectories: extras };
}

/**
 * Resolves a user/model-supplied path against the workspace and rejects anything that escapes
 * it — including via `..` segments and symlinks pointing outside.
 */
export async function resolveInWorkspace(ws: Workspace, requested: string): Promise<string> {
  if (requested.includes('\0')) throw new Error('Invalid path (contains NUL byte).');
  const abs = path.resolve(ws.root, requested);
  const real = await realpathOfExistingPrefix(abs);
  const allowed = [ws.root, ...ws.additionalDirectories];
  if (!allowed.some((dir) => isWithin(real, dir))) {
    throw new PathOutsideWorkspaceError(requested, ws.root);
  }
  return real;
}

/** Workspace-relative display path (POSIX separators). */
export function displayPath(ws: Workspace, abs: string): string {
  const rel = path.relative(ws.root, abs);
  if (rel === '') return '.';
  if (rel.startsWith('..') || path.isAbsolute(rel)) return abs;
  return rel.split(path.sep).join('/');
}
