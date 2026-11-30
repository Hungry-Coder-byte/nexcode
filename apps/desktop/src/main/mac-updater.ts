import { execFile, spawn } from 'node:child_process';
import { createWriteStream, openSync } from 'node:fs';
import { access, constants, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { app, net } from 'electron';
import {
  bundlePathFromExe,
  INSTALL_SCRIPT,
  isAdhocSignature,
  isTranslocated,
  pickMacZip,
  releaseAssetUrl,
  sha512Base64,
  type ReleaseFile,
} from './mac-update-helpers.js';
import { logger } from './logger.js';
import { logsDir } from './paths.js';

const run = promisify(execFile);

/** Whether the running macOS app is ad-hoc signed, i.e. Squirrel.Mac cannot install updates. */
export async function needsSelfUpdate(): Promise<boolean> {
  if (process.platform !== 'darwin') return false;
  try {
    // codesign prints the details on stderr.
    const { stderr } = await run('codesign', ['-dv', '--verbose=2', bundlePath()]);
    return isAdhocSignature(stderr);
  } catch (err) {
    logger.warn('codesign check failed; assuming an unsigned build', err);
    return true;
  }
}

function bundlePath(): string {
  return bundlePathFromExe(app.getPath('exe'));
}

/** Downloads, verifies and installs macOS updates without Squirrel.Mac (see mac-update-helpers). */
export class MacSelfUpdater {
  private ready: { version: string; app: string } | undefined;
  private installing = false;

  constructor(private readonly repo: string) {}

  /** Throws with a user-facing message when this copy of Nexcode cannot replace itself. */
  async assertUpdatable(): Promise<void> {
    const target = bundlePath();
    if (isTranslocated(target))
      throw new Error(
        'Move Nexcode to the Applications folder and reopen it to enable automatic updates.',
      );
    try {
      await access(path.dirname(target), constants.W_OK);
      await access(target, constants.W_OK);
    } catch {
      throw new Error(`Nexcode can't update itself: no write access to ${target}.`);
    }
  }

  readyVersion(): string | undefined {
    return this.ready?.version;
  }

  async download(
    version: string,
    files: readonly ReleaseFile[],
    onProgress: (percent: number) => void,
  ): Promise<void> {
    if (this.ready?.version === version) return;
    await this.assertUpdatable();
    const file = pickMacZip(files, process.arch);
    if (!file) throw new Error(`Release ${version} has no macOS ${process.arch} zip.`);
    const url = releaseAssetUrl(this.repo, version, file.url);
    const work = await mkdtemp(path.join(os.tmpdir(), 'nexcode-update-'));
    try {
      const zip = path.join(work, 'update.zip');
      logger.info(`self-update: downloading ${url}`);
      await this.fetchTo(url, zip, file.size, onProgress);
      const actual = await sha512Base64(zip);
      if (actual !== file.sha512) throw new Error('The downloaded update failed its checksum.');
      const out = path.join(work, 'app');
      await mkdir(out);
      await run('ditto', ['-x', '-k', zip, out]);
      await rm(zip, { force: true });
      const name = (await readdir(out)).find((n) => n.endsWith('.app'));
      if (!name) throw new Error('The update archive does not contain an app.');
      const newApp = path.join(out, name);
      await run('codesign', ['--verify', '--deep', '--strict', newApp]);
      const { stdout } = await run('plutil', [
        '-extract',
        'CFBundleShortVersionString',
        'raw',
        path.join(newApp, 'Contents', 'Info.plist'),
      ]);
      if (stdout.trim() !== version)
        throw new Error(`The update contains version ${stdout.trim()}, expected ${version}.`);
      await run('xattr', ['-cr', newApp]);
      this.ready = { version, app: newApp };
      logger.info(`self-update: ${version} ready at ${newApp}`);
    } catch (err) {
      await rm(work, { recursive: true, force: true });
      throw err;
    }
  }

  /**
   * Starts the detached helper that swaps the bundle once this process exits. Returns false
   * when nothing is ready. The caller quits the app afterwards.
   */
  async install(relaunch: boolean): Promise<boolean> {
    if (!this.ready || this.installing) return false;
    this.installing = true;
    const script = path.join(os.tmpdir(), `nexcode-install-${String(process.pid)}.sh`);
    await writeFile(script, INSTALL_SCRIPT, { mode: 0o700 });
    await mkdir(logsDir(), { recursive: true });
    const log = openSync(path.join(logsDir(), 'update-install.log'), 'a');
    const child = spawn(
      '/bin/bash',
      [script, String(process.pid), this.ready.app, bundlePath(), relaunch ? '1' : '0'],
      { detached: true, stdio: ['ignore', log, log] },
    );
    child.unref();
    logger.info(
      `self-update: installing ${this.ready.version} after quit (relaunch=${String(relaunch)})`,
    );
    return true;
  }

  private async fetchTo(
    url: string,
    dest: string,
    expectedSize: number | undefined,
    onProgress: (percent: number) => void,
  ): Promise<void> {
    const res = await net.fetch(url);
    if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${String(res.status)}).`);
    const total = Number(res.headers.get('content-length')) || expectedSize || 0;
    const outStream = createWriteStream(dest);
    const reader = res.body.getReader();
    let received = 0;
    let lastPercent = -1;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        if (!outStream.write(value))
          await new Promise<void>((r) => outStream.once('drain', () => r()));
        if (total) {
          const percent = Math.min(100, Math.floor((received / total) * 100));
          if (percent !== lastPercent) onProgress((lastPercent = percent));
        }
      }
    } finally {
      await new Promise<void>((resolve, reject) =>
        outStream.end((err?: Error | null) => (err ? reject(err) : resolve())),
      );
    }
  }
}
