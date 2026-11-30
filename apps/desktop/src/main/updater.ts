import { app } from 'electron';
import electronUpdater, { type UpdateInfo } from 'electron-updater';
import type { UpdateStatus } from '../shared/ipc.js';
import { logger } from './logger.js';
import { MacSelfUpdater, needsSelfUpdate } from './mac-updater.js';

const { autoUpdater } = electronUpdater;

/** How often a running app looks for a new release (in addition to the check at launch). */
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

/**
 * Updates from GitHub Releases. The feed (owner/repo) is baked into app-update.yml by
 * electron-builder from NEXCODE_GITHUB_REPO at build time; dev builds and builds without a
 * configured repo report "disabled".
 *
 * Nothing is downloaded without the user's say-so: checks run at launch and every few hours, an
 * available version is announced, and "Update" downloads it and restarts into it. Windows and
 * Linux use electron-updater end to end. On macOS, ad-hoc signed builds can't be installed by
 * Squirrel.Mac, so MacSelfUpdater downloads, verifies and swaps the bundle instead; Developer
 * ID-signed builds keep the standard path.
 */
export class Updater {
  status: UpdateStatus = { state: 'idle' };
  private mac: MacSelfUpdater | undefined;
  private modeResolved = false;
  private timer: NodeJS.Timeout | undefined;
  private available: UpdateInfo | undefined;

  constructor(private readonly emit: (s: UpdateStatus) => void) {
    autoUpdater.logger = logger;
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('checking-for-update', () => {
      if (!this.busy()) this.set({ state: 'checking' });
    });
    autoUpdater.on('update-available', (i: UpdateInfo) => {
      if (this.busy()) return;
      this.available = i;
      this.set({ state: 'available', version: i.version });
    });
    autoUpdater.on('update-not-available', () => {
      if (!this.busy()) this.set({ state: 'not-available' });
    });
    autoUpdater.on('download-progress', (p) =>
      this.set({ state: 'downloading', percent: Math.round(p.percent) }),
    );
    autoUpdater.on('update-downloaded', (i) => this.downloaded(i.version));
    autoUpdater.on('error', (e) => this.set({ state: 'error', message: e.message }));
  }

  get configured(): boolean {
    return app.isPackaged && __NEXCODE_UPDATES__;
  }

  /** Checks now, then every few hours while the app runs. */
  start(): void {
    if (!this.configured || this.timer) return;
    void this.check();
    this.timer = setInterval(() => void this.check(), CHECK_INTERVAL_MS);
    this.timer.unref();
  }

  private busy(): boolean {
    return this.status.state === 'downloading' || this.status.state === 'downloaded';
  }

  private set(s: UpdateStatus): void {
    this.status = s;
    this.emit(s);
  }

  private async resolveMode(): Promise<void> {
    if (this.modeResolved) return;
    this.modeResolved = true;
    if (await needsSelfUpdate()) {
      this.mac = new MacSelfUpdater(__NEXCODE_REPO__);
      autoUpdater.autoInstallOnAppQuit = false;
      logger.info('updates: ad-hoc signed macOS build, using the built-in installer');
    }
  }

  async check(): Promise<UpdateStatus> {
    if (!app.isPackaged)
      return { state: 'disabled', reason: 'Updates are only available in installed builds.' };
    if (!__NEXCODE_UPDATES__)
      return {
        state: 'disabled',
        reason: 'This build has no update feed (NEXCODE_GITHUB_REPO was not set at build time).',
      };
    if (this.busy()) return this.status;
    try {
      await this.resolveMode();
      await autoUpdater.checkForUpdates();
    } catch (err) {
      this.set({ state: 'error', message: err instanceof Error ? err.message : String(err) });
    }
    return this.status;
  }

  /** The user chose "Update": download the available version, then restart into it. */
  async downloadAndInstall(): Promise<void> {
    if (this.status.state === 'downloaded') return this.install();
    const info = this.available;
    if (this.status.state !== 'available' || !info) return;
    this.set({ state: 'downloading', percent: 0 });
    try {
      if (this.mac) {
        await this.mac.download(info.version, info.files, (percent) =>
          this.set({ state: 'downloading', percent }),
        );
        this.downloaded(info.version);
      } else {
        // Emits download-progress and update-downloaded.
        await autoUpdater.downloadUpdate();
      }
    } catch (err) {
      logger.error('update download failed', err);
      this.set({ state: 'error', message: err instanceof Error ? err.message : String(err) });
      return;
    }
    await this.install();
  }

  private downloaded(version: string): void {
    this.set({ state: 'downloaded', version });
  }

  /** Installs the downloaded version now and relaunches. */
  async install(): Promise<void> {
    if (this.status.state !== 'downloaded') return;
    if (this.mac) {
      if (await this.mac.install(true)) app.quit();
      return;
    }
    autoUpdater.quitAndInstall();
  }

  /** Called while quitting: installs a downloaded update without relaunching. */
  async installOnQuit(): Promise<void> {
    if (this.mac && this.status.state === 'downloaded') await this.mac.install(false);
  }
}
