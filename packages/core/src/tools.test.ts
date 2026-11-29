import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempDir, toolContext } from './test-helpers.js';
import {
  builtinTools,
  editFileTool,
  globTool,
  grepTool,
  isBinary,
  listDirTool,
  readFileTool,
  shellKillTool,
  shellOutputTool,
  shellTool,
  todoWriteTool,
  toToolDefinition,
  webFetchTool,
  writeFileTool,
} from './tools/index.js';
import { detectShell } from './tools/process-manager.js';
import { createWorkspace, PathOutsideWorkspaceError, resolveInWorkspace } from './workspace.js';

let dir: string;
let cleanup: () => Promise<void>;
beforeEach(async () => {
  ({ dir, cleanup } = await tempDir());
});
afterEach(async () => cleanup());

describe('workspace confinement', () => {
  it('rejects .. traversal and absolute paths outside the root', async () => {
    const ws = await createWorkspace(dir);
    await expect(resolveInWorkspace(ws, '../etc/passwd')).rejects.toBeInstanceOf(
      PathOutsideWorkspaceError,
    );
    await expect(resolveInWorkspace(ws, '/etc/passwd')).rejects.toBeInstanceOf(
      PathOutsideWorkspaceError,
    );
    await expect(resolveInWorkspace(ws, 'a/../../x')).rejects.toBeInstanceOf(
      PathOutsideWorkspaceError,
    );
    expect(await resolveInWorkspace(ws, 'src/new/file.ts')).toBe(path.join(dir, 'src/new/file.ts'));
  });

  it('rejects symlinks that escape the workspace', async () => {
    const outside = await tempDir();
    try {
      await writeFile(path.join(outside.dir, 'secret.txt'), 'nope');
      await symlink(outside.dir, path.join(dir, 'link'));
      const ws = await createWorkspace(dir);
      await expect(resolveInWorkspace(ws, 'link/secret.txt')).rejects.toBeInstanceOf(
        PathOutsideWorkspaceError,
      );
      // Explicitly allowed additional directories are accessible.
      const ws2 = await createWorkspace(dir, [outside.dir]);
      expect(await resolveInWorkspace(ws2, 'link/secret.txt')).toBe(
        path.join(outside.dir, 'secret.txt'),
      );
    } finally {
      await outside.cleanup();
    }
  });

  it('rejects NUL bytes', async () => {
    const ws = await createWorkspace(dir);
    await expect(resolveInWorkspace(ws, 'a\0b')).rejects.toThrow(/NUL/);
  });
});

describe('read_file', () => {
  it('reads with line numbers and ranges', async () => {
    await writeFile(path.join(dir, 'a.txt'), 'one\ntwo\nthree\nfour\n');
    const ctx = await toolContext(dir);
    const all = await readFileTool.execute({ path: 'a.txt' }, ctx);
    expect(all.content).toBe('1\tone\n2\ttwo\n3\tthree\n4\tfour');
    const range = await readFileTool.execute({ path: 'a.txt', offset: 2, limit: 2 }, ctx);
    expect(range.content).toContain('2\ttwo\n3\tthree');
    expect(range.content).toContain('Showing lines 2-3 of 4');
  });

  it('detects binary files and missing files', async () => {
    await writeFile(path.join(dir, 'bin.dat'), Buffer.from([0x89, 0x50, 0x00, 0x01, 0x02]));
    const ctx = await toolContext(dir);
    await expect(readFileTool.execute({ path: 'bin.dat' }, ctx)).rejects.toThrow(/binary/);
    await expect(readFileTool.execute({ path: 'nope.txt' }, ctx)).rejects.toThrow(/not found/);
    expect(isBinary(Buffer.from('hello world'))).toBe(false);
  });

  it('refuses paths outside the workspace', async () => {
    const ctx = await toolContext(dir);
    await expect(readFileTool.execute({ path: '../../etc/hosts' }, ctx)).rejects.toBeInstanceOf(
      PathOutsideWorkspaceError,
    );
  });
});

describe('write_file and edit_file', () => {
  it('creates files with parent directories and reports a diff on overwrite', async () => {
    const snapshots: string[] = [];
    const ctx = await toolContext(dir, {
      beforeFileChange: (p) => (snapshots.push(p), Promise.resolve()),
    });
    const created = await writeFileTool.execute({ path: 'deep/nested/x.ts', content: 'a\n' }, ctx);
    expect(created.content).toMatch(/Created deep\/nested\/x.ts/);
    expect(await readFile(path.join(dir, 'deep/nested/x.ts'), 'utf8')).toBe('a\n');
    const over = await writeFileTool.execute({ path: 'deep/nested/x.ts', content: 'b\n' }, ctx);
    expect(over.display).toMatchObject({ kind: 'diff', additions: 1, deletions: 1 });
    expect(snapshots).toEqual([
      path.join(dir, 'deep/nested/x.ts'),
      path.join(dir, 'deep/nested/x.ts'),
    ]);
  });

  it('replaces a unique string and returns a unified diff', async () => {
    await writeFile(path.join(dir, 'f.ts'), 'const a = 1;\nconst b = 2;\n');
    const ctx = await toolContext(dir);
    const res = await editFileTool.execute(
      { path: 'f.ts', old_string: 'const b = 2;', new_string: 'const b = 3;' },
      ctx,
    );
    expect(await readFile(path.join(dir, 'f.ts'), 'utf8')).toBe('const a = 1;\nconst b = 3;\n');
    expect(res.content).toContain('-const b = 2;');
    expect(res.content).toContain('+const b = 3;');
    expect(res.content).toContain('--- a/f.ts');
  });

  it('rejects ambiguous and missing matches; supports replace_all; keeps $ literal', async () => {
    await writeFile(path.join(dir, 'g.txt'), 'x x x');
    const ctx = await toolContext(dir);
    await expect(
      editFileTool.execute({ path: 'g.txt', old_string: 'x', new_string: 'y' }, ctx),
    ).rejects.toThrow(/occurs 3 times/);
    await expect(
      editFileTool.execute({ path: 'g.txt', old_string: 'z', new_string: 'y' }, ctx),
    ).rejects.toThrow(/not found/);
    await editFileTool.execute(
      { path: 'g.txt', old_string: 'x', new_string: '$&y', replace_all: true },
      ctx,
    );
    expect(await readFile(path.join(dir, 'g.txt'), 'utf8')).toBe('$&y $&y $&y');
  });
});

describe('list_dir, glob, grep', () => {
  beforeEach(async () => {
    await mkdir(path.join(dir, 'src/lib'), { recursive: true });
    await writeFile(path.join(dir, 'src/index.ts'), 'export const hello = "world";\n');
    await writeFile(path.join(dir, 'src/lib/util.ts'), 'export function helper() { return 42; }\n');
    await writeFile(path.join(dir, 'README.md'), '# Hello\n');
    await writeFile(path.join(dir, '.gitignore'), 'ignored/\n');
    await mkdir(path.join(dir, 'ignored'));
    await writeFile(path.join(dir, 'ignored/skip.ts'), 'export const hello = 1;\n');
    // ripgrep only honors .gitignore inside a git repository.
    await mkdir(path.join(dir, '.git'));
  });

  it('lists directories first', async () => {
    const res = await listDirTool.execute({}, await toolContext(dir));
    const lines = res.content.split('\n');
    expect(lines[0]).toBe('./');
    expect(lines.indexOf('src/')).toBeLessThan(lines.findIndex((l) => l.startsWith('README.md')));
  });

  it('globs files respecting .gitignore', async () => {
    const res = await globTool.execute({ pattern: '**/*.ts' }, await toolContext(dir));
    const files = res.content.split('\n').sort();
    expect(files).toEqual(['src/index.ts', 'src/lib/util.ts']);
  });

  it('greps contents with modes', async () => {
    const ctx = await toolContext(dir);
    const content = await grepTool.execute({ pattern: 'hello' }, ctx);
    expect(content.content).toContain('src/index.ts:1:export const hello');
    expect(content.content).not.toContain('ignored');
    const files = await grepTool.execute(
      { pattern: 'export', output_mode: 'files_with_matches' },
      ctx,
    );
    expect(files.content.split('\n').sort()).toEqual(['src/index.ts', 'src/lib/util.ts']);
    const none = await grepTool.execute({ pattern: 'zzz_not_here' }, ctx);
    expect(none.content).toMatch(/No matches/);
    const ci = await grepTool.execute(
      { pattern: 'HELPER', case_insensitive: true, glob: '*.ts' },
      ctx,
    );
    expect(ci.content).toContain('util.ts');
  });
});

// The shell tool runs bash/zsh on macOS and Linux and Windows PowerShell 5.1 on Windows, which
// has no `&&` or `>&2`; tests stick to syntax both understand or pick per platform.
const stderrAndExit3 =
  process.platform === 'win32'
    ? "[Console]::Error.WriteLine('oops'); exit 3"
    : 'echo oops >&2; exit 3';

describe('shell', () => {
  it('starts Windows PowerShell so it exits after the command', () => {
    const ps = detectShell('win32');
    expect(ps.file).toBe('powershell.exe');
    expect(ps.args('echo hi')).toEqual(
      expect.arrayContaining(['-NonInteractive', '-InputFormat', 'None', '-Command', 'echo hi']),
    );
  });

  it('runs commands in the workspace and streams output', async () => {
    const chunks: string[] = [];
    const ctx = await toolContext(dir, { onOutput: (c) => chunks.push(c) });
    const res = await shellTool.execute({ command: 'echo hello; pwd' }, ctx);
    expect(res.content).toContain('hello');
    expect(res.content).toContain(dir);
    expect(res.content).toContain('[exit code: 0]');
    expect(res.isError).toBe(false);
    expect(chunks.join('')).toContain('hello');
  });

  it('reports non-zero exit codes and timeouts', async () => {
    const ctx = await toolContext(dir);
    const fail = await shellTool.execute({ command: stderrAndExit3 }, ctx);
    expect(fail.isError).toBe(true);
    expect(fail.content).toContain('oops');
    expect(fail.content).toContain('[exit code: 3]');
    const slow = await shellTool.execute({ command: 'sleep 10', timeout_ms: 1_000 }, ctx);
    expect(slow.content).toContain('timed out');
    expect(slow.isError).toBe(true);
  });

  // A child that outlives the shell keeps stdout open; the command must still finish when the
  // shell exits (on Windows the first powershell.exe start can leave such a helper behind).
  it.skipIf(process.platform === 'win32')(
    'finishes when the shell exits even if a child still holds its output open',
    async () => {
      const ctx = await toolContext(dir);
      const started = Date.now();
      const res = await shellTool.execute({ command: 'sleep 5 & echo done' }, ctx);
      expect(res.content).toContain('done');
      expect(res.content).toContain('[exit code: 0]');
      expect(Date.now() - started).toBeLessThan(3_000);
    },
  );

  it('cancels a running command when aborted', async () => {
    const ac = new AbortController();
    const ctx = await toolContext(dir, { signal: ac.signal });
    const started = Date.now();
    setTimeout(() => ac.abort(), 300);
    await shellTool.execute({ command: 'sleep 20' }, ctx);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('manages background processes', async () => {
    const ctx = await toolContext(dir);
    const res = await shellTool.execute(
      { command: 'echo started; sleep 30', background: true },
      ctx,
    );
    const id = /proc_\d+/.exec(res.content)?.[0];
    expect(id).toBeDefined();
    const status = await shellOutputTool.execute({ id: id ?? '' }, ctx);
    expect(status.content).toContain('status: running');
    expect(status.content).toContain('started');
    const killed = await shellKillTool.execute({ id: id ?? '' }, ctx);
    expect(killed.content).toContain('Killed');
    expect(ctx.processes.get(id ?? '')?.running).toBe(false);
  });

  it('refuses a cwd outside the workspace', async () => {
    const ctx = await toolContext(dir);
    await expect(shellTool.execute({ command: 'ls', cwd: '..' }, ctx)).rejects.toBeInstanceOf(
      PathOutsideWorkspaceError,
    );
  });
});

describe('web_fetch', () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/page') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(
        '<html><head><style>x{}</style><script>alert(1)</script></head><body><h1>Title</h1><p>Some <b>bold</b> text</p></body></html>',
      );
    } else if (req.url === '/img') {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(Buffer.from([1, 2, 3]));
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  const base = new Promise<string>((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve(`http://127.0.0.1:${String((server.address() as AddressInfo).port)}`),
    ),
  );
  afterAll(() => server.close());

  it('converts HTML to markdown and strips scripts', async () => {
    const res = await webFetchTool.execute({ url: `${await base}/page` }, await toolContext(dir));
    expect(res.content).toContain('# Title');
    expect(res.content).toContain('Some **bold** text');
    expect(res.content).not.toContain('alert');
  });

  it('rejects binary content and HTTP errors', async () => {
    const ctx = await toolContext(dir);
    await expect(webFetchTool.execute({ url: `${await base}/img` }, ctx)).rejects.toThrow(
      /Unsupported content type/,
    );
    await expect(webFetchTool.execute({ url: `${await base}/missing` }, ctx)).rejects.toThrow(
      /HTTP 404/,
    );
  });

  it('only accepts http(s) URLs', () => {
    expect(webFetchTool.schema.safeParse({ url: 'file:///etc/passwd' }).success).toBe(false);
  });
});

describe('todo_write and definitions', () => {
  it('updates the todo list', async () => {
    const ctx = await toolContext(dir);
    const res = await todoWriteTool.execute(
      {
        todos: [
          { id: '1', content: 'Plan', status: 'completed' },
          { id: '2', content: 'Build', status: 'in_progress' },
        ],
      },
      ctx,
    );
    expect(res.content).toContain('1/2 completed');
    expect(ctx.todoState).toHaveLength(2);
  });

  it('produces valid JSON-schema tool definitions', () => {
    for (const tool of builtinTools()) {
      const def = toToolDefinition(tool);
      expect(def.inputSchema.type).toBe('object');
      expect(def.inputSchema).not.toHaveProperty('$schema');
      expect(def.description.length).toBeGreaterThan(10);
    }
    const edit = toToolDefinition(editFileTool);
    expect(edit.inputSchema.required).toEqual(['path', 'old_string', 'new_string']);
  });
});
