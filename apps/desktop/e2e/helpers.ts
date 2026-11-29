import { mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export interface Launched {
  app: ElectronApplication;
  page: Page;
  home: string;
  userData: string;
  cleanup: () => Promise<void>;
}

/** Launches the built app (out/) with isolated settings, sessions and app data. */
export async function launch(opts: { executablePath?: string } = {}): Promise<Launched> {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), 'nexcode-e2e-home-')));
  const userData = await realpath(await mkdtemp(path.join(os.tmpdir(), 'nexcode-e2e-data-')));
  const app = await electron.launch({
    ...(opts.executablePath
      ? { executablePath: opts.executablePath, args: [] }
      : { args: [path.join(appDir, 'out/main/index.js')] }),
    cwd: appDir,
    env: {
      ...process.env,
      NEXCODE_HOME: home,
      NEXCODE_USER_DATA: userData,
      NODE_ENV: 'production',
      NEXCODE_KEYCHAIN_SERVICE: 'nexcode-e2e',
    },
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return {
    app,
    page,
    home,
    userData,
    cleanup: async () => {
      await app.close().catch(() => undefined);
      await rm(home, { recursive: true, force: true });
      await rm(userData, { recursive: true, force: true });
    },
  };
}

/** Replaces the native folder picker (which Playwright cannot drive) with a fixed answer. */
export async function stubFolderDialog(app: ElectronApplication, dir: string): Promise<void> {
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [folder] });
  }, dir);
}

export async function ollamaModel(): Promise<string | undefined> {
  const base = (process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434').replace(/\/+$/, '');
  try {
    const res = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(2_000) });
    const tags = (await res.json()) as { models: { name: string }[] };
    const wanted = process.env.OLLAMA_MODEL ?? 'gemma4:latest';
    return tags.models.some((m) => m.name === wanted) ? wanted : undefined;
  } catch {
    return undefined;
  }
}
