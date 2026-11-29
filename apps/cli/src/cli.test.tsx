import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { render } from 'ink-testing-library';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { colorizeDiff, formatTokens, oneLine, renderMarkdown } from './render.js';
import { SelectList } from './tui/SelectList.js';
import { SLASH_COMMANDS } from './tui/App.js';

const run = promisify(execFile);
const cliEntry = fileURLToPath(new URL('./cli.ts', import.meta.url));
// Run tsx's CLI with node directly: node_modules/.bin/tsx is a shell shim that Windows can't spawn.
const tsxCli = fileURLToPath(new URL('../../../node_modules/tsx/dist/cli.mjs', import.meta.url));

const tick = () => new Promise((r) => setTimeout(r, 30));

describe('render helpers', () => {
  it('renders markdown with formatting', () => {
    const out = renderMarkdown('# Title\n\nSome **bold** text\n\n```js\nconst x = 1;\n```', 80);
    expect(out).toContain('Title');
    expect(out).toContain('bold');
    expect(out).toContain('const x = 1');
  });

  it('colorizes diffs and truncates long ones', () => {
    const diff = [
      '--- a/x',
      '+++ b/x',
      '@@ -1 +1 @@',
      '-old',
      '+new',
      ...Array.from({ length: 100 }, () => ' ctx'),
    ].join('\n');
    const out = colorizeDiff(diff, 10);
    expect(out).toContain('-old');
    expect(out).toContain('+new');
    expect(out).toContain('more diff lines');
  });

  it('formats tokens and single lines', () => {
    expect(formatTokens(999)).toBe('999');
    expect(formatTokens(12_345)).toBe('12.3k');
    expect(formatTokens(2_500_000)).toBe('2.50M');
    expect(oneLine('a\n  b   c', 100)).toBe('a b c');
    expect(oneLine('x'.repeat(50), 10)).toHaveLength(10);
  });
});

describe('SelectList', () => {
  it('navigates, skips disabled items and selects', async () => {
    let chosen: string | undefined;
    const { lastFrame, stdin } = render(
      <SelectList
        title="Pick"
        items={[
          { label: 'Alpha', value: 'a' },
          { label: 'Beta', value: 'b', disabled: true, hint: 'Coming soon' },
          { label: 'Gamma', value: 'c' },
        ]}
        onSelect={(v) => (chosen = v)}
      />,
    );
    expect(lastFrame()).toContain('❯ Alpha');
    expect(lastFrame()).toContain('Coming soon');
    await tick();
    stdin.write('\u001B[B'); // down arrow skips the disabled item
    await tick();
    expect(lastFrame()).toContain('❯ Gamma');
    stdin.write('\r');
    await tick();
    expect(chosen).toBe('c');
  });

  it('cancels with Escape', async () => {
    let cancelled = false;
    const { stdin } = render(
      <SelectList
        title="Pick"
        items={[{ label: 'A', value: 1 }]}
        onSelect={() => undefined}
        onCancel={() => (cancelled = true)}
      />,
    );
    await tick();
    stdin.write('\u001B');
    await new Promise((r) => setTimeout(r, 100));
    expect(cancelled).toBe(true);
  });
});

describe('slash commands', () => {
  it('includes every required command', () => {
    const names = SLASH_COMMANDS.map((c) => c.name);
    for (const n of [
      '/model',
      '/provider',
      '/login',
      '/clear',
      '/compact',
      '/resume',
      '/undo',
      '/permissions',
      '/mcp',
      '/help',
      '/exit',
    ]) {
      expect(names).toContain(n);
    }
  });
});

describe('nexcode config (subprocess)', () => {
  let home: string;
  beforeAll(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), 'nexcode-cli-'));
  });
  afterAll(async () => rm(home, { recursive: true, force: true }));
  const cli = (...args: string[]) =>
    run(process.execPath, [tsxCli, '--conditions=nexcode-source', cliEntry, ...args], {
      env: { ...process.env, NEXCODE_HOME: home },
      cwd: home,
    });

  it('sets, gets and unsets settings in the global file', async () => {
    await cli('config', 'set', 'permissions.mode', 'auto-edit');
    await cli('config', 'set', 'maxTurns', '30');
    const { stdout } = await cli('config', 'get', 'permissions.mode');
    expect(stdout.trim()).toBe('auto-edit');
    const file = JSON.parse(
      await readFile(path.join(home, '.nexcode', 'settings.json'), 'utf8'),
    ) as { maxTurns: number };
    expect(file.maxTurns).toBe(30);
    await cli('config', 'unset', 'maxTurns');
    expect((await cli('config', 'get', 'maxTurns')).stdout.trim()).toBe('50');
  }, 30_000);

  it('refuses to write API keys into settings and rejects invalid values', async () => {
    await expect(cli('config', 'set', 'providers.openai.apiKey', 'sk-x')).rejects.toMatchObject({
      stderr: expect.stringContaining('keychain'),
    });
    await expect(cli('config', 'set', 'maxTurns', '"lots"')).rejects.toMatchObject({
      stderr: expect.stringContaining('Invalid settings'),
    });
  }, 30_000);

  it('-p exits non-zero for unusable providers', async () => {
    await expect(cli('-p', 'hi', '--provider', 'bedrock')).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('coming soon'),
    });
  }, 30_000);
});
