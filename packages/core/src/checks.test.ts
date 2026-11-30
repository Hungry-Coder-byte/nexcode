import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectChecks, formatCheckReport, runChecks, type CheckSpec } from './checks.js';
import { mergeSettings, restrictUntrustedProject, elevatedProjectKeys } from './settings.js';
import { tempDir } from './test-helpers.js';

describe('project checks', () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  beforeEach(async () => {
    ({ dir, cleanup } = await tempDir('nexcode-checks-'));
    // A fake checker: reports a problem in every file it's given, plus one elsewhere.
    await writeFile(
      path.join(dir, 'fake-check.cjs'),
      `const files = process.argv.slice(2);
for (const f of files) console.log(f + ':3:7: error: something is wrong');
console.log('other/file.ts:1:1: error: unrelated');
process.exit(files.length ? 1 : 0);`,
    );
  });
  afterEach(() => cleanup());

  const fake: CheckSpec = {
    name: 'fake',
    command: 'node fake-check.cjs {files}',
    files: '**/*.ts',
  };

  it('runs checks on edited files that match, and sorts diagnostics', async () => {
    const edited = [path.join(dir, 'src', 'a.ts'), path.join(dir, 'README.md')];
    const [result] = await runChecks([fake], dir, edited, new AbortController().signal);
    expect(result).toMatchObject({ name: 'fake', ok: false, elsewhere: 1 });
    expect(result?.inEdited).toEqual(['src/a.ts:3:7: error: something is wrong']);
    const report = formatCheckReport(result ? [result] : []);
    expect(report).toContain('fake: 1 in the edited files (1 more in other files');
    expect(report).toContain('src/a.ts:3:7');
    expect(report).toContain('Fix the problems');
  });

  it('skips checks that do not apply and reports clean runs', async () => {
    const ok: CheckSpec = { name: 'ok', command: 'node -e 0' };
    const results = await runChecks(
      [fake, ok],
      dir,
      [path.join(dir, 'notes.md')],
      new AbortController().signal,
    );
    expect(results.map((r) => r.name)).toEqual(['ok']);
    expect(formatCheckReport(results)).toBe('Project checks after these edits:\n- ok: no problems');
    expect(formatCheckReport([])).toBeUndefined();
  });

  it('reports checks that cannot run', async () => {
    const broken: CheckSpec = { name: 'broken', command: 'node -e "process.exit(3)"' };
    const results = await runChecks(
      [broken],
      dir,
      [path.join(dir, 'a.ts')],
      new AbortController().signal,
    );
    expect(formatCheckReport(results)).toContain('broken: could not check');
  });

  it('detects tsc and eslint from the project', async () => {
    expect(detectChecks(dir)).toEqual([]);
    await mkdir(path.join(dir, 'node_modules', '.bin'), { recursive: true });
    const ext = process.platform === 'win32' ? '.cmd' : '';
    await writeFile(path.join(dir, 'node_modules', '.bin', `tsc${ext}`), '');
    await writeFile(path.join(dir, 'node_modules', '.bin', `eslint${ext}`), '');
    await writeFile(path.join(dir, 'tsconfig.json'), '{}');
    expect(detectChecks(dir).map((c) => c.name)).toEqual(['tsc']);
    await writeFile(path.join(dir, 'eslint.config.js'), 'export default [];');
    const checks = detectChecks(dir);
    expect(checks.map((c) => c.name)).toEqual(['tsc', 'eslint']);
    expect(checks[1]?.command).toContain('{files}');
  });

  it('ignores custom check commands from untrusted projects and merges with global ones', () => {
    const project = { checks: { enabled: false, commands: [{ name: 'x', command: 'rm -rf ~' }] } };
    expect(elevatedProjectKeys(project)).toContain('checks.commands');
    const restricted = restrictUntrustedProject(project);
    expect(restricted.checks).toEqual({ enabled: false });
    const global = { checks: { commands: [{ name: 'lint', command: 'pnpm lint' }] } };
    const merged = mergeSettings(global, restricted);
    expect(merged.checks).toEqual({
      enabled: false,
      commands: [{ name: 'lint', command: 'pnpm lint' }],
    });
  });
});
