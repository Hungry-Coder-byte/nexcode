// TEMPORARY diagnostics for the Windows CI shell hang. Remove once understood.
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

function probe(command: string, cwd: string, limitMs = 20_000, hide = true): Promise<string> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const log: string[] = [];
    const at = (m: string) => log.push(`${String(Date.now() - t0)}ms ${m}`);
    const child = spawn(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-InputFormat', 'None', '-Command', command],
      {
        cwd,
        env: { ...process.env, NEXCODE: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: hide,
      },
    );
    at(`spawned pid ${String(child.pid)}`);
    child.stdout.on('data', (b: Buffer) => at(`stdout ${JSON.stringify(b.toString())}`));
    child.stderr.on('data', (b: Buffer) => at(`stderr ${JSON.stringify(b.toString())}`));
    child.stdout.on('end', () => at('stdout end'));
    child.stderr.on('end', () => at('stderr end'));
    child.on('exit', (c, s) => at(`exit ${String(c)} ${String(s)}`));
    child.on('error', (e) => at(`error ${e.message}`));
    const timer = setTimeout(() => {
      at(`GAVE UP after ${String(limitMs)}ms`);
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      resolve(`${command}\n  ${log.join('\n  ')}`);
    }, limitMs);
    child.on('close', (c) => {
      at(`close ${String(c)}`);
      clearTimeout(timer);
      resolve(`${command}\n  ${log.join('\n  ')}`);
    });
  });
}

describe.runIf(process.platform === 'win32')('windows shell diagnostics', () => {
  it('probes powershell', { timeout: 400_000 }, async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'nx-diag-'));
    const out: string[] = [];
    for (const c of [
      "[Console]::Out.WriteLine('hello')",
      '$PSVersionTable.PSVersion.ToString(); [Console]::Out.Flush()',
      'Microsoft.PowerShell.Utility\\Write-Output hello',
    ]) {
      out.push(await probe(c, dir));
    }
    out.push(await probe('echo hello', dir, 20_000, false));
    out.push(await probe('echo hello', dir, 150_000));
    out.push(await probe('echo again', dir));
    out.push(
      await probe(
        '[Console]::Out.WriteLine($env:PSModulePath); [Console]::Out.WriteLine((Get-ExecutionPolicy -List | Out-String))',
        dir,
      ),
    );
    console.log(`\n===== WINDOWS SHELL DIAG =====\n${out.join('\n')}\n===== END DIAG =====`);
    expect(true).toBe(true);
  });
});
