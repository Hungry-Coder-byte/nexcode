// TEMPORARY diagnostics for the Windows CI shell hang. Remove once understood.
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { shellTool } from './tools/index.js';
import { toolContext } from './test-helpers.js';

function probe(command: string, cwd: string): Promise<string> {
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
        windowsHide: true,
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
      at('GAVE UP after 20s');
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      resolve(`${command}\n  ${log.join('\n  ')}`);
    }, 20_000);
    child.on('close', (c) => {
      at(`close ${String(c)}`);
      clearTimeout(timer);
      resolve(`${command}\n  ${log.join('\n  ')}`);
    });
  });
}

describe.runIf(process.platform === 'win32')('windows shell diagnostics', () => {
  it('probes powershell', { timeout: 200_000 }, async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'nx-diag-'));
    const out: string[] = [];
    for (const c of [
      'echo hello',
      'echo hello; pwd',
      'pwd',
      'sleep 1; echo slow',
      "[Console]::Error.WriteLine('oops'); exit 3",
      'echo hello; exit 0',
    ]) {
      out.push(await probe(c, dir));
    }
    const ctx = await toolContext(dir, { onOutput: () => undefined });
    const t0 = Date.now();
    const res = await shellTool.execute({ command: 'echo hello; pwd', timeout_ms: 20_000 }, ctx);
    out.push(`shellTool(echo hello; pwd) in ${String(Date.now() - t0)}ms:\n${res.content}`);
    console.log(`\n===== WINDOWS SHELL DIAG =====\n${out.join('\n')}\n===== END DIAG =====`);
    expect(true).toBe(true);
  });
});
