import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempDir } from './test-helpers.js';
import {
  detectShell,
  POWERSHELL_PRELUDE,
  ProcessManager,
  windowsPowerShell,
} from './tools/process-manager.js';

let dir: string;
let cleanup: () => Promise<void>;
beforeEach(async () => {
  ({ dir, cleanup } = await tempDir());
});
afterEach(async () => cleanup());

describe('detectShell on Windows', () => {
  it('prefers pwsh when it is on Path', async () => {
    await writeFile(path.join(dir, 'pwsh.exe'), '');
    const shell = detectShell('win32', { Path: `C:\\nowhere;${dir}` });
    expect(shell.name).toBe('pwsh');
    expect(shell.file).toBe(path.join(dir, 'pwsh.exe'));
  });

  it('falls back to Windows PowerShell', () => {
    const shell = detectShell('win32', { PATH: 'C:\\nowhere' });
    expect(shell.name).toBe('powershell');
    expect(shell.file).toBe('powershell.exe');
  });

  it('searches the built-in module path first before running the command', () => {
    const args = windowsPowerShell().args('echo hi');
    expect(args.at(-2)).toBe('-Command');
    expect(args.at(-1)).toBe(`${POWERSHELL_PRELUDE}echo hi`);
  });
});

// Windows PowerShell 5.1 used to need 20–30 s for the first `echo` on the GitHub runner because
// module auto-loading analysed every module on PSModulePath before reaching the built-in ones.
describe.runIf(process.platform === 'win32')('Windows PowerShell 5.1', () => {
  // The fix itself (the module-path prelude) is pinned by the argument test above. Timing on
  // shared runners varies too much to tell a slow cold start (8-23 s observed) from the old stall,
  // so this only checks that built-in commands complete and print, well before a hang would.
  it('runs built-in commands to completion', { timeout: 90_000 }, async () => {
    const pm = new ProcessManager(windowsPowerShell());
    const started = Date.now();
    const proc = pm.start('echo hello; pwd; sleep 1; Get-ExecutionPolicy -Scope Process', {
      cwd: dir,
    });
    await proc.done;
    expect(proc.output).toContain('hello');
    expect(proc.output).toContain(dir);
    expect(proc.exitCode).toBe(0);
    expect(Date.now() - started).toBeLessThan(60_000);
  });
});
