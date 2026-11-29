import { spawn } from 'node:child_process';
import { mkdir, open, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { rgPath as rawRgPath } from '@vscode/ripgrep';

/** In packaged Electron apps the binary lives in app.asar.unpacked, not inside the archive. */
const rgPath = rawRgPath.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
import { truncateMiddle } from '@nexcode/shared';
import { createTwoFilesPatch } from 'diff';
import { z } from 'zod';
import { displayPath, resolveInWorkspace, type Workspace } from '../workspace.js';
import { defineTool, ToolError, type ToolDisplay } from './types.js';

export const MAX_READ_BYTES = 10 * 1024 * 1024;
export const DEFAULT_READ_LINES = 2_000;
const MAX_LINE_CHARS = 2_000;
export const MAX_TOOL_OUTPUT_CHARS = 30_000;

/** Heuristic binary detection: NUL bytes or a high ratio of control characters in the head. */
export function isBinary(buf: Buffer): boolean {
  const sample = buf.subarray(0, 8_192);
  if (sample.length === 0) return false;
  let suspicious = 0;
  for (const byte of sample) {
    if (byte === 0) return true;
    if (byte < 7 || (byte > 13 && byte < 32)) suspicious++;
  }
  return suspicious / sample.length > 0.3;
}

export function unifiedDiff(
  file: string,
  before: string,
  after: string,
): ToolDisplay & { kind: 'diff' } {
  const diff = createTwoFilesPatch(`a/${file}`, `b/${file}`, before, after, undefined, undefined, {
    context: 3,
  });
  let additions = 0;
  let deletions = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) additions++;
    else if (line.startsWith('-') && !line.startsWith('---')) deletions++;
  }
  return {
    kind: 'diff',
    path: file,
    diff,
    created: before === '' && after !== '',
    additions,
    deletions,
  };
}

async function readTextFile(abs: string, rel: string): Promise<string> {
  const info = await stat(abs).catch(() => undefined);
  if (!info) throw new ToolError(`File not found: ${rel}`);
  if (info.isDirectory()) throw new ToolError(`${rel} is a directory. Use list_dir instead.`);
  if (info.size > MAX_READ_BYTES)
    throw new ToolError(`${rel} is ${String(info.size)} bytes; files over 10 MB cannot be read.`);
  const buf = await readFile(abs);
  if (isBinary(buf)) throw new ToolError(`${rel} appears to be a binary file.`);
  return buf.toString('utf8');
}

const pathField = z
  .string()
  .min(1)
  .describe('File path, relative to the workspace root or absolute.');

export const readFileTool = defineTool({
  name: 'read_file',
  description:
    'Read a text file from the workspace. Returns lines prefixed with line numbers. Use offset/limit to read a range of a large file.',
  kind: 'read',
  schema: z.object({
    path: pathField,
    offset: z.number().int().min(1).optional().describe('1-based line number to start at.'),
    limit: z.number().int().min(1).max(10_000).optional().describe('Maximum number of lines.'),
  }),
  describe: (i) => `Read ${i.path}${i.offset ? ` from line ${String(i.offset)}` : ''}`,
  ruleSubject: (i) => i.path,
  async execute(input, ctx) {
    const abs = await resolveInWorkspace(ctx.workspace, input.path);
    const rel = displayPath(ctx.workspace, abs);
    const text = await readTextFile(abs, rel);
    if (text === '') return { content: `${rel} is empty.` };
    const lines = text.split(/\r?\n/);
    if (lines.at(-1) === '') lines.pop();
    const start = (input.offset ?? 1) - 1;
    if (start >= lines.length)
      throw new ToolError(`${rel} has only ${String(lines.length)} lines.`);
    const end = Math.min(lines.length, start + (input.limit ?? DEFAULT_READ_LINES));
    const width = String(end).length;
    const body = lines
      .slice(start, end)
      .map((l, i) => {
        const line =
          l.length > MAX_LINE_CHARS ? `${l.slice(0, MAX_LINE_CHARS)}… [line truncated]` : l;
        return `${String(start + i + 1).padStart(width)}\t${line}`;
      })
      .join('\n');
    const more =
      end < lines.length
        ? `\n\n[Showing lines ${String(start + 1)}-${String(end)} of ${String(lines.length)}. Use offset to read more.]`
        : '';
    return { content: truncateMiddle(body, MAX_TOOL_OUTPUT_CHARS * 4) + more };
  },
});

export const writeFileTool = defineTool({
  name: 'write_file',
  description:
    'Create a new file or completely overwrite an existing one. Parent directories are created. Prefer edit_file for small changes to existing files.',
  kind: 'edit',
  schema: z.object({
    path: pathField,
    content: z.string().describe('Full file content to write.'),
  }),
  describe: (i) => `Write ${i.path} (${String(i.content.split('\n').length)} lines)`,
  ruleSubject: (i) => i.path,
  async execute(input, ctx) {
    const abs = await resolveInWorkspace(ctx.workspace, input.path);
    const rel = displayPath(ctx.workspace, abs);
    const existing = await stat(abs).catch(() => undefined);
    if (existing?.isDirectory()) throw new ToolError(`${rel} is a directory.`);
    const before = existing ? await readTextFile(abs, rel) : '';
    await ctx.beforeFileChange?.(abs);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, input.content, 'utf8');
    const display = unifiedDiff(rel, before, input.content);
    return {
      content: existing
        ? `Overwrote ${rel} (+${String(display.additions)} -${String(display.deletions)}).`
        : `Created ${rel} (${String(input.content.length)} bytes).`,
      display,
    };
  },
});

function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + needle.length))
    count++;
  return count;
}

export const editFileTool = defineTool({
  name: 'edit_file',
  description:
    'Replace an exact string in a file. old_string must match the file content exactly (including whitespace) and be unique unless replace_all is true. Returns a unified diff.',
  kind: 'edit',
  schema: z.object({
    path: pathField,
    old_string: z.string().min(1).describe('Exact text to replace.'),
    new_string: z.string().describe('Replacement text.'),
    replace_all: z
      .boolean()
      .optional()
      .describe('Replace every occurrence instead of exactly one.'),
  }),
  describe: (i) => `Edit ${i.path}`,
  ruleSubject: (i) => i.path,
  async execute(input, ctx) {
    if (input.old_string === input.new_string)
      throw new ToolError('old_string and new_string are identical; nothing to change.');
    const abs = await resolveInWorkspace(ctx.workspace, input.path);
    const rel = displayPath(ctx.workspace, abs);
    const before = await readTextFile(abs, rel);
    const count = countOccurrences(before, input.old_string);
    if (count === 0)
      throw new ToolError(
        `old_string was not found in ${rel}. Read the file again and copy the text exactly.`,
      );
    if (count > 1 && !input.replace_all)
      throw new ToolError(
        `old_string occurs ${String(count)} times in ${rel}. Include more surrounding context to make it unique, or set replace_all.`,
      );
    const after = input.replace_all
      ? before.split(input.old_string).join(input.new_string)
      : before.replace(input.old_string, () => input.new_string);
    await ctx.beforeFileChange?.(abs);
    await writeFile(abs, after, 'utf8');
    const display = unifiedDiff(rel, before, after);
    return { content: truncateMiddle(display.diff, MAX_TOOL_OUTPUT_CHARS), display };
  },
});

export const listDirTool = defineTool({
  name: 'list_dir',
  description: 'List the entries of a directory (non-recursive) with their type and size.',
  kind: 'read',
  schema: z.object({
    path: z.string().optional().describe('Directory path; defaults to the workspace root.'),
  }),
  describe: (i) => `List ${i.path ?? '.'}`,
  ruleSubject: (i) => i.path ?? '.',
  async execute(input, ctx) {
    const abs = await resolveInWorkspace(ctx.workspace, input.path ?? '.');
    const rel = displayPath(ctx.workspace, abs);
    const entries = await readdir(abs, { withFileTypes: true }).catch((err: unknown) => {
      const code = (err as NodeJS.ErrnoException).code;
      throw new ToolError(
        code === 'ENOTDIR' ? `${rel} is not a directory.` : `Cannot list ${rel}: ${String(code)}`,
      );
    });
    entries.sort((a, b) =>
      a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1,
    );
    const LIMIT = 1_000;
    const lines = await Promise.all(
      entries.slice(0, LIMIT).map(async (e) => {
        if (e.isDirectory()) return `${e.name}/`;
        if (e.isSymbolicLink()) return `${e.name}@`;
        const s = await stat(path.join(abs, e.name)).catch(() => undefined);
        return s ? `${e.name}\t${String(s.size)} B` : e.name;
      }),
    );
    if (entries.length > LIMIT) lines.push(`… ${String(entries.length - LIMIT)} more entries`);
    return { content: lines.length ? `${rel}/\n${lines.join('\n')}` : `${rel}/ is empty.` };
  },
});

/** Runs ripgrep and collects stdout (capped). Exit code 1 (no matches) is not an error. */
export function runRipgrep(
  args: string[],
  cwd: string,
  signal: AbortSignal,
  maxBytes = 2 * 1024 * 1024,
): Promise<{ stdout: string; truncated: boolean }> {
  return new Promise((resolve, reject) => {
    const child = spawn(rgPath, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], signal });
    let stdout = '';
    let stderr = '';
    let truncated = false;
    child.stdout.on('data', (b: Buffer) => {
      if (truncated) return;
      stdout += b.toString('utf8');
      if (stdout.length > maxBytes) {
        truncated = true;
        stdout = stdout.slice(0, maxBytes);
        child.kill();
      }
    });
    child.stderr.on('data', (b: Buffer) => (stderr += b.toString('utf8')));
    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (code === 0 || code === 1 || truncated) resolve({ stdout, truncated });
      else reject(new ToolError(`ripgrep failed (${String(code)}): ${stderr.trim()}`));
    });
  });
}

async function searchRoot(
  ws: Workspace,
  p: string | undefined,
): Promise<{ abs: string; rel: string }> {
  const abs = await resolveInWorkspace(ws, p ?? '.');
  return { abs, rel: displayPath(ws, abs) };
}

export const globTool = defineTool({
  name: 'glob',
  description:
    'Find files by glob pattern (e.g. "src/**/*.ts"). Respects .gitignore. Returns paths relative to the workspace, most recently modified first.',
  kind: 'read',
  schema: z.object({
    pattern: z.string().min(1).describe('Glob pattern, e.g. "**/*.test.ts".'),
    path: z.string().optional().describe('Directory to search in; defaults to the workspace root.'),
    limit: z.number().int().min(1).max(5_000).optional(),
  }),
  describe: (i) => `Find files matching ${i.pattern}`,
  ruleSubject: (i) => i.path ?? '.',
  async execute(input, ctx) {
    const { abs } = await searchRoot(ctx.workspace, input.path);
    const { stdout, truncated } = await runRipgrep(
      ['--files', '--hidden', '--glob', '!.git', '--glob', input.pattern, '--sortr', 'modified'],
      abs,
      ctx.signal,
    );
    const limit = input.limit ?? 500;
    const files = stdout.split('\n').filter(Boolean);
    const shown = files
      .slice(0, limit)
      .map((f) => displayPath(ctx.workspace, path.resolve(abs, f)));
    if (shown.length === 0) return { content: `No files match ${input.pattern}.` };
    const extra =
      files.length > limit || truncated
        ? `\n… more results omitted (showing ${String(limit)})`
        : '';
    return { content: shown.join('\n') + extra };
  },
});

export const grepTool = defineTool({
  name: 'grep',
  description:
    'Search file contents with a regular expression (ripgrep syntax). Respects .gitignore. Use glob to filter files and output_mode to choose matching lines, file names or counts.',
  kind: 'read',
  schema: z.object({
    pattern: z.string().min(1).describe('Regular expression to search for.'),
    path: z
      .string()
      .optional()
      .describe('File or directory to search; defaults to the workspace root.'),
    glob: z.string().optional().describe('Only search files matching this glob, e.g. "*.ts".'),
    case_insensitive: z.boolean().optional(),
    output_mode: z.enum(['content', 'files_with_matches', 'count']).optional(),
    context: z
      .number()
      .int()
      .min(0)
      .max(20)
      .optional()
      .describe('Lines of context around matches.'),
    max_results: z.number().int().min(1).max(2_000).optional(),
  }),
  describe: (i) => `Search for /${i.pattern}/${i.glob ? ` in ${i.glob}` : ''}`,
  ruleSubject: (i) => i.path ?? '.',
  async execute(input, ctx) {
    const { abs } = await searchRoot(ctx.workspace, input.path);
    const mode = input.output_mode ?? 'content';
    const args = [
      '--hidden',
      '--glob',
      '!.git',
      '--no-heading',
      '--color',
      'never',
      '--max-columns',
      '500',
      // Forward slashes on every platform (Windows would print `.\src\index.ts`).
      '--path-separator',
      '/',
    ];
    if (input.case_insensitive) args.push('-i');
    if (input.glob) args.push('--glob', input.glob);
    if (mode === 'files_with_matches') args.push('-l');
    else if (mode === 'count') args.push('-c');
    else {
      args.push('-n');
      if (input.context) args.push('-C', String(input.context));
    }
    args.push('--regexp', input.pattern, '.');
    const { stdout, truncated } = await runRipgrep(args, abs, ctx.signal);
    const max = input.max_results ?? 200;
    const lines = stdout.split('\n').filter(Boolean);
    if (lines.length === 0) return { content: `No matches for /${input.pattern}/.` };
    const rebased = lines.slice(0, max).map((l) => (l.startsWith('./') ? l.slice(2) : l));
    const extra =
      lines.length > max || truncated
        ? `\n… ${String(lines.length - max)}+ more lines omitted`
        : '';
    return { content: truncateMiddle(rebased.join('\n'), MAX_TOOL_OUTPUT_CHARS) + extra };
  },
});

/** Reads up to `bytes` from the start of a file (used by checkpoints and tests). */
export async function readHead(abs: string, bytes: number): Promise<Buffer> {
  const fh = await open(abs, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await fh.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}
