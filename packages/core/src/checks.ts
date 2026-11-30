import { exec } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import picomatch from 'picomatch';
import { z } from 'zod';
import { truncateMiddle } from '@nexcode/shared';

/** A project check (type checker, linter) run after the agent edits files. */
export const CheckSpecSchema = z.object({
  /** Short name shown to the user and the model, e.g. "tsc". */
  name: z.string().min(1),
  /**
   * Shell command run in the workspace root. `{files}` is replaced by the edited files that match
   * `files` (quoted, relative); without it the command checks the whole project.
   */
  command: z.string().min(1),
  /** Glob of files this check applies to; the check is skipped when no edited file matches. */
  files: z.string().optional(),
  timeoutMs: z.number().int().positive().max(600_000).optional(),
});
export type CheckSpec = z.infer<typeof CheckSpecSchema>;

const DEFAULT_TIMEOUT_MS = 90_000;
const MAX_REPORT_CHARS = 6_000;
const MAX_LINES_PER_CHECK = 40;

function bin(root: string, name: string): string | undefined {
  const base = path.join(root, 'node_modules', '.bin', name);
  if (existsSync(base)) return base;
  if (process.platform === 'win32' && existsSync(`${base}.cmd`)) return `${base}.cmd`;
  return undefined;
}

function onPath(name: string): boolean {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  return (process.env.PATH ?? '')
    .split(path.delimiter)
    .some((dir) => dir && exts.some((e) => existsSync(path.join(dir, name + e))));
}

const quote = (s: string): string =>
  process.platform === 'win32' ? `"${s.replace(/"/g, '""')}"` : `'${s.replace(/'/g, `'\\''`)}'`;

/** Checks Nexcode can run for this project without configuration. */
export function detectChecks(root: string): CheckSpec[] {
  const has = (...files: string[]): boolean => files.some((f) => existsSync(path.join(root, f)));
  const checks: CheckSpec[] = [];
  const tsc = bin(root, 'tsc');
  if (tsc && has('tsconfig.json'))
    checks.push({
      name: 'tsc',
      command: `${quote(tsc)} --noEmit --pretty false -p tsconfig.json`,
      files: '**/*.{ts,tsx,mts,cts}',
    });
  const eslint = bin(root, 'eslint');
  if (
    eslint &&
    has(
      'eslint.config.js',
      'eslint.config.mjs',
      'eslint.config.cjs',
      'eslint.config.ts',
      '.eslintrc',
      '.eslintrc.js',
      '.eslintrc.cjs',
      '.eslintrc.json',
      '.eslintrc.yml',
    )
  )
    checks.push({
      name: 'eslint',
      command: `${quote(eslint)} --no-warn-ignored --format unix {files}`,
      files: '**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}',
    });
  if (
    has('pyproject.toml', 'ruff.toml', '.ruff.toml', 'setup.cfg', 'requirements.txt') &&
    onPath('ruff')
  )
    checks.push({
      name: 'ruff',
      command: 'ruff check --output-format concise {files}',
      files: '**/*.py',
    });
  if (has('go.mod') && onPath('go'))
    checks.push({ name: 'go vet', command: 'go vet ./...', files: '**/*.go' });
  return checks;
}

export interface CheckResult {
  name: string;
  ok: boolean;
  /** Diagnostic lines that mention an edited file. */
  inEdited: string[];
  /** Number of other diagnostic lines (possibly pre-existing). */
  elsewhere: number;
  /** Set when the command itself could not run or timed out. */
  failure?: string | undefined;
}

const DIAGNOSTIC_LINE = /(:\d+:\d+)|(\(\d+,\d+\))|\berror\b/i;

function runShell(
  command: string,
  cwd: string,
  timeout: number,
  signal: AbortSignal,
): Promise<{ code: number; output: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    exec(
      command,
      { cwd, timeout, maxBuffer: 16 * 1024 * 1024, signal, windowsHide: true },
      (err, stdout, stderr) => {
        const e = err as (Error & { code?: number | string; killed?: boolean }) | null;
        resolve({
          code: e ? (typeof e.code === 'number' ? e.code : 1) : 0,
          output: `${stdout}\n${stderr}`,
          timedOut: Boolean(e?.killed),
        });
      },
    );
  });
}

/**
 * Runs the checks that apply to `edited` (absolute paths) and sorts their diagnostics into those
 * that mention an edited file and the rest.
 */
export async function runChecks(
  specs: readonly CheckSpec[],
  root: string,
  edited: readonly string[],
  signal: AbortSignal,
): Promise<CheckResult[]> {
  const rel = edited.map((f) => path.relative(root, f).split(path.sep).join('/'));
  const results: CheckResult[] = [];
  for (const spec of specs) {
    if (signal.aborted) break;
    const matching = spec.files
      ? rel.filter((f) => picomatch.isMatch(f, spec.files ?? '', { dot: true }))
      : rel;
    if (!matching.length) continue;
    const command = spec.command.replace('{files}', matching.map(quote).join(' '));
    const r = await runShell(command, root, spec.timeoutMs ?? DEFAULT_TIMEOUT_MS, signal);
    if (r.timedOut) {
      results.push({ name: spec.name, ok: true, inEdited: [], elsewhere: 0, failure: 'timed out' });
      continue;
    }
    const lines = r.output
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) => l && DIAGNOSTIC_LINE.test(l));
    const norm = (l: string): string => l.split('\\').join('/');
    const inEdited = lines.filter((l) => matching.some((f) => norm(l).includes(f)));
    const missing = r.code !== 0 && !lines.length;
    results.push({
      name: spec.name,
      ok: r.code === 0,
      inEdited,
      elsewhere: lines.length - inEdited.length,
      failure: missing
        ? truncateMiddle(r.output.trim(), 300) || `exit code ${String(r.code)}`
        : undefined,
    });
  }
  return results;
}

/** Text appended to the edit's tool result for the model; undefined when there's nothing to say. */
export function formatCheckReport(results: readonly CheckResult[]): string | undefined {
  if (!results.length) return undefined;
  const parts = results.map((r) => {
    if (r.failure) return `- ${r.name}: could not check (${r.failure})`;
    if (r.ok || (!r.inEdited.length && !r.elsewhere)) return `- ${r.name}: no problems`;
    const shown = r.inEdited.slice(0, MAX_LINES_PER_CHECK);
    const lines = shown.map((l) => `    ${l}`).join('\n');
    const more =
      r.inEdited.length > shown.length
        ? `\n    … ${String(r.inEdited.length - shown.length)} more`
        : '';
    const other = r.elsewhere
      ? ` (${String(r.elsewhere)} more in other files, possibly pre-existing or caused by this change)`
      : '';
    return `- ${r.name}: ${String(r.inEdited.length)} in the edited files${other}${lines ? `\n${lines}${more}` : ''}`;
  });
  return truncateMiddle(
    `Project checks after these edits:\n${parts.join('\n')}${results.some((r) => r.inEdited.length) ? '\nFix the problems in the edited files before finishing.' : ''}`,
    MAX_REPORT_CHARS,
  );
}
