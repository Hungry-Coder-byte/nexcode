import { app } from 'electron';
import electronUpdater from 'electron-updater';
import type { UpdateStatus } from '../shared/ipc.js';
import { logger } from './logger.js';

const { autoUpdater } = electronUpdater;

/**
 * Auto-update from GitHub Releases. The feed (owner/repo) is baked into app-update.yml by
 * electron-builder from NEXCODE_GITHUB_REPO at build time; dev builds and builds without a
 * configured repo report "disabled".
 */
export class Updater {
  status: UpdateStatus = { state: 'idle' };

  constructor(private readonly emit: (s: UpdateStatus) => void) {
    autoUpdater.logger = logger;
    autoUpdater.autoDownload = true;
    autoUpdater.on('checking-for-update', () => this.set({ state: 'checking' }));
    autoUpdater.on('update-available', (i) => this.set({ state: 'available', version: i.version }));
    autoUpdater.on('update-not-available', () => this.set({ state: 'not-available' }));
    autoUpdater.on('download-progress', (p) =>
      this.set({ state: 'downloading', percent: Math.round(p.percent) }),
    );
    autoUpdater.on('update-downloaded', (i) =>
      this.set({ state: 'downloaded', version: i.version }),
    );
    autoUpdater.on('error', (e) => this.set({ state: 'error', message: e.message }));
  }

  get configured(): boolean {
    return app.isPackaged && __NEXCODE_UPDATES__;
  }

  private set(s: UpdateStatus): void {
    this.status = s;
    this.emit(s);
  }

  async check(): Promise<UpdateStatus> {
    if (!app.isPackaged)
      return { state: 'disabled', reason: 'Updates are only available in installed builds.' };
    if (!__NEXCODE_UPDATES__)
      return {
        state: 'disabled',
        reason: 'This build has no update feed (NEXCODE_GITHUB_REPO was not set at build time).',
      };
    try {
      await autoUpdater.checkForUpdates();
    } catch (err) {
      this.set({ state: 'error', message: err instanceof Error ? err.message : String(err) });
    }
    return this.status;
  }

  install(): void {
    if (this.status.state === 'downloaded') autoUpdater.quitAndInstall();
  }
}
