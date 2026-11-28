import os from 'node:os';
import path from 'node:path';
import { app } from 'electron';

/**
 * Optional overrides (used for portable installs and isolated end-to-end tests):
 * - NEXCODE_USER_DATA: Electron userData dir (window state, projects list, logs)
 * - NEXCODE_HOME: home directory holding `.nexcode/` (settings + sessions, shared with the CLI)
 */
export function applyPathOverrides(): void {
  const userData = process.env.NEXCODE_USER_DATA;
  if (userData) app.setPath('userData', path.resolve(userData));
}

export function homeDir(): string {
  return process.env.NEXCODE_HOME ? path.resolve(process.env.NEXCODE_HOME) : os.homedir();
}

/** Sessions and checkpoints live with the CLI's data so both apps see the same history. */
export function dataDir(): string {
  return path.join(homeDir(), '.nexcode');
}

export function logsDir(): string {
  return path.join(app.getPath('userData'), 'logs');
}
