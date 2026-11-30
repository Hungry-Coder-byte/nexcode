import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import {
  bundlePathFromExe,
  INSTALL_SCRIPT,
  isAdhocSignature,
  isTranslocated,
  pickMacZip,
  releaseAssetUrl,
  sha512Base64,
} from './mac-update-helpers.js';

const run = promisify(execFile);

describe('mac update helpers', () => {
  const files = [
    { url: 'Nexcode-0.1.3-mac-x64.zip', sha512: 'a' },
    { url: 'Nexcode-0.1.3-mac-arm64.zip', sha512: 'b' },
    { url: 'Nexcode-0.1.3-mac-arm64.dmg', sha512: 'c' },
  ];

  it('picks the zip for the running CPU', () => {
    expect(pickMacZip(files, 'arm64')?.sha512).toBe('b');
    expect(pickMacZip(files, 'x64')?.sha512).toBe('a');
    expect(pickMacZip(files, 'ia32')).toBeUndefined();
  });

  it('builds GitHub release download URLs', () => {
    expect(releaseAssetUrl('o/r', '0.1.3', 'Nexcode-0.1.3-mac-arm64.zip')).toBe(
      'https://github.com/o/r/releases/download/v0.1.3/Nexcode-0.1.3-mac-arm64.zip',
    );
    expect(releaseAssetUrl('o/r', '0.1.3', 'https://cdn.example/x.zip')).toBe(
      'https://cdn.example/x.zip',
    );
  });

  it('recognises ad-hoc and Developer ID signatures', () => {
    expect(isAdhocSignature('Executable=/A.app\nSignature=adhoc\nTeamIdentifier=not set')).toBe(
      true,
    );
    expect(
      isAdhocSignature(
        'Authority=Developer ID Application: Example (ABC123)\nAuthority=Apple Root CA\nTeamIdentifier=ABC123',
      ),
    ).toBe(false);
  });

  it('derives the bundle path and spots translocated apps', () => {
    expect(bundlePathFromExe('/Applications/Nexcode.app/Contents/MacOS/Nexcode')).toBe(
      '/Applications/Nexcode.app',
    );
    expect(isTranslocated('/private/var/folders/x/AppTranslocation/ABC/d/Nexcode.app')).toBe(true);
    expect(isTranslocated('/Applications/Nexcode.app')).toBe(false);
  });

  it('hashes files as base64 sha512 like latest-mac.yml', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'nx-hash-'));
    try {
      const f = path.join(dir, 'f');
      await writeFile(f, 'nexcode');
      expect(await sha512Base64(f)).toBe(createHash('sha512').update('nexcode').digest('base64'));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe.runIf(process.platform === 'darwin')('install script', () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  async function fakeApp(at: string, version: string): Promise<void> {
    await mkdir(path.join(at, 'Contents'), { recursive: true });
    await writeFile(path.join(at, 'Contents', 'version'), version);
  }

  async function runScript(args: string[]): Promise<string> {
    const script = path.join(dir ?? '', 'install.sh');
    await writeFile(script, INSTALL_SCRIPT, { mode: 0o700 });
    try {
      return (await run('/bin/bash', [script, ...args])).stdout;
    } catch (e: unknown) {
      return (e as { stdout: string }).stdout;
    }
  }

  it('swaps the installed bundle for the new one once the app has exited', async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'nx-install-'));
    const installed = path.join(dir, 'Applications', 'Nexcode.app');
    const update = path.join(dir, 'update', 'Nexcode.app');
    await fakeApp(installed, '0.1.2');
    await fakeApp(update, '0.1.3');
    // A pid that has already exited, like Nexcode after it quits.
    const exited = String(99_999_999);
    const out = await runScript([exited, update, installed, '0']);
    expect(out).toContain('updated');
    expect(await readFile(path.join(installed, 'Contents', 'version'), 'utf8')).toBe('0.1.3');
    await expect(stat(`${installed}.nexcode-previous`)).rejects.toThrow();
    await expect(stat(update)).rejects.toThrow();
  });

  it('refuses paths that are not app bundles', async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'nx-install-'));
    const target = path.join(dir, 'Applications');
    await mkdir(target, { recursive: true });
    const out = await runScript(['99999999', path.join(dir, 'x.app'), target, '0']);
    expect(out).toContain('refusing');
    expect((await stat(target)).isDirectory()).toBe(true);
  });
});
