import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  shell,
  type IpcMainInvokeEvent,
} from 'electron';
import {
  createWorkspace,
  displayPath,
  globalSettingsPath,
  isBinary,
  listCustomCommands,
  listWorkspaceFiles,
  McpManager,
  McpServerSchema,
  readSettingsFile,
  resolveInWorkspace,
  rankPaths,
  resolveProviderConfig,
  SettingsSchema,
  trustProject,
  updateSettingsFile,
  type SettingsInput,
} from '@nexcode/core';
import { detectOllama, getProvider, providerSummaries } from '@nexcode/providers';
import {
  ContentPartSchema,
  errorMessage,
  PermissionDecisionSchema,
  PermissionModeSchema,
  ProviderIdSchema,
  type ProviderId,
} from '@nexcode/shared';
import { z } from 'zod';
import type { AppInfo, DirEntry, NexcodeApi, ProviderState } from '../shared/ipc.js';
import type { Engine } from './engine.js';
import { logger, recentLog } from './logger.js';
import { dataDir, homeDir, logsDir } from './paths.js';
import { addProject, listProjects, removeProject } from './projects.js';
import type { Terminals } from './terminal.js';
import type { Previews } from './preview.js';
import type { Updater } from './updater.js';

type Handler<A extends unknown[], R> = (...args: A) => Promise<R> | R;

/** Only our own renderer (file:// in production, the dev server in development) may call IPC. */
function trustedSender(e: IpcMainInvokeEvent | Electron.IpcMainEvent): boolean {
  const url = e.senderFrame?.url ?? '';
  const dev = process.env.ELECTRON_RENDERER_URL;
  return url.startsWith('file://') || (dev !== undefined && url.startsWith(dev));
}

function handle<S extends z.ZodTuple, R>(
  channel: string,
  schema: S,
  fn: Handler<z.infer<S>, R>,
): void {
  ipcMain.handle(channel, async (e, ...raw: unknown[]) => {
    if (!trustedSender(e)) throw new Error('Untrusted IPC sender');
    const parsed = schema.safeParse(raw);
    if (!parsed.success)
      throw new Error(`Invalid arguments for ${channel}: ${z.prettifyError(parsed.error)}`);
    try {
      return await fn(...parsed.data);
    } catch (err) {
      logger.warn(`ipc ${channel} failed: ${errorMessage(err)}`);
      throw err instanceof Error ? err : new Error(errorMessage(err));
    }
  });
}

const id = z.string().min(1).max(200);
const str = z.string().max(100_000);
const provider = ProviderIdSchema;
const none = z.tuple([]);

async function updateGlobal(patch: SettingsInput) {
  await updateSettingsFile(globalSettingsPath(homeDir()), (s) => ({ ...s, ...patch }));
}

export function registerIpc(deps: {
  engine: Engine;
  terminals: Terminals;
  updater: Updater;
  previews: Previews;
  window: () => BrowserWindow | undefined;
}): void {
  const { engine, terminals, updater, previews } = deps;

  const info = (): AppInfo => ({
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    userData: app.getPath('userData'),
    dataDir: dataDir(),
    logsDir: logsDir(),
    isPackaged: app.isPackaged,
    updatesConfigured: updater.configured,
  });

  // ---- app ----
  handle('app:info', none, info);
  handle('app:copy-diagnostics', none, async () => {
    const settings = await readSettingsFile(globalSettingsPath(homeDir())).catch((e: unknown) => ({
      error: errorMessage(e),
    }));
    const providers = await Promise.all(
      providerSummaries()
        .filter((p) => p.status === 'available')
        .map(
          async (p) =>
            `${p.id}: ${(await engine.secrets.get(p.id).catch(() => undefined)) ? 'key stored' : 'no key'}`,
        ),
    );
    const text = [
      `Nexcode ${app.getVersion()} (${app.isPackaged ? 'packaged' : 'development'})`,
      `OS: ${os.type()} ${os.release()} ${process.arch}`,
      `Electron ${process.versions.electron} · Chrome ${process.versions.chrome} · Node ${process.versions.node}`,
      `userData: ${app.getPath('userData')}`,
      `data: ${dataDir()}`,
      `Running sessions: ${String(engine.running().length)}`,
      `Providers: ${providers.join(', ')}`,
      `Global settings (no secrets are stored here):\n${JSON.stringify(settings, null, 2)}`,
      `Recent log:\n${await recentLog(150)}`,
    ].join('\n');
    await Promise.resolve(clipboard.writeText(text));
  });
  handle('app:open-path', z.tuple([z.string().min(1)]), async (p) => {
    const allowed = [
      app.getPath('userData'),
      dataDir(),
      ...(await listProjects()).map((x) => x.path),
    ];
    const real = path.resolve(p);
    if (!allowed.some((a) => real === a || real.startsWith(a + path.sep)))
      throw new Error('Path not allowed.');
    const err = await shell.openPath(real);
    if (err) throw new Error(err);
  });
  handle('app:open-external', z.tuple([z.url({ protocol: /^https?$/ })]), (url) =>
    shell.openExternal(url),
  );
  handle('app:check-updates', none, () => updater.check());
  handle('app:update-status', none, () => updater.status);
  handle('app:install-update', none, () => updater.downloadAndInstall());

  // ---- settings ----
  handle('settings:get', none, async () => ({
    global: await readSettingsFile(globalSettingsPath(homeDir())),
    merged: await engine.settings(),
  }));
  handle('settings:update-global', z.tuple([SettingsSchema.partial()]), async (patch) => {
    await updateGlobal(patch);
    return engine.settings();
  });

  // ---- providers ----
  handle('providers:list', none, async (): Promise<ProviderState[]> => {
    const settings = await engine.settings();
    return Promise.all(
      providerSummaries().map(async (p) => ({
        ...p,
        keyStored:
          p.status === 'available'
            ? Boolean(await engine.secrets.get(p.id).catch(() => undefined))
            : false,
        baseUrl: settings.providers[p.id]?.baseUrl,
      })),
    );
  });
  handle(
    'providers:set-key',
    z.tuple([provider, z.string().min(1).max(4_000)]),
    async (pid, key) => {
      const p = getProvider(pid);
      const settings = await engine.settings();
      const result = await p.validate({
        apiKey: key.trim(),
        baseUrl: settings.providers[pid]?.baseUrl,
      });
      if (!result.ok) return result;
      await engine.secrets.set(pid, key.trim());
      return { ok: true };
    },
  );
  handle('providers:delete-key', z.tuple([provider]), (pid) => engine.secrets.delete(pid));
  handle(
    'providers:set-base-url',
    z.tuple([provider, z.url().nullable()]),
    async (pid, baseUrl) => {
      const current = await readSettingsFile(globalSettingsPath(homeDir()));
      const providers = { ...current.providers };
      if (baseUrl) providers[pid] = { ...providers[pid], baseUrl };
      else if (providers[pid]) providers[pid] = { ...providers[pid], baseUrl: undefined };
      await updateGlobal({ providers });
      const config = await resolveProviderConfig(pid, await engine.settings(), engine.secrets);
      return getProvider(pid).validate(config);
    },
  );
  handle('providers:validate', z.tuple([provider]), async (pid) => {
    const config = await resolveProviderConfig(pid, await engine.settings(), engine.secrets);
    return getProvider(pid).validate(config);
  });
  handle('providers:list-models', z.tuple([provider]), async (pid: ProviderId) => {
    const config = await resolveProviderConfig(pid, await engine.settings(), engine.secrets);
    return getProvider(pid).listModels(config);
  });
  handle('providers:detect-ollama', none, async () => {
    const settings = await engine.settings();
    const config = { baseUrl: settings.providers.ollama?.baseUrl };
    const running = await detectOllama(config);
    return {
      running,
      models: running
        ? await getProvider('ollama')
            .listModels(config)
            .catch(() => [])
        : [],
    };
  });

  // ---- projects ----
  handle('projects:list', none, () => listProjects());
  handle('projects:pick', none, async () => {
    const win = deps.window();
    const opts: Electron.OpenDialogOptions = {
      title: 'Open a project folder',
      properties: ['openDirectory', 'createDirectory'],
    };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    const dir = res.filePaths[0];
    if (res.canceled || !dir) return undefined;
    return addProject(dir);
  });
  handle('projects:remove', z.tuple([z.string().min(1)]), (p) => removeProject(p));
  handle('projects:trust', z.tuple([z.string().min(1)]), async (p) => {
    if (!(await listProjects()).some((x) => x.path === p)) throw new Error('Unknown project.');
    await trustProject(p, homeDir());
  });

  // ---- sessions ----
  handle(
    'sessions:list',
    z.tuple([
      z.object({ cwd: z.string().optional(), query: z.string().max(200).optional() }).optional(),
    ]),
    (f) => engine.store.list(f ?? {}),
  );
  handle(
    'sessions:create',
    z.tuple([
      z.object({
        cwd: z.string().min(1),
        providerId: provider,
        modelId: z.string().min(1),
        worktree: z.string().min(1).max(200).optional(),
      }),
    ]),
    async (input) => {
      if (!(await listProjects()).some((p) => p.path === input.cwd)) await addProject(input.cwd);
      return engine.create(input);
    },
  );
  handle('sessions:open', z.tuple([id]), (sid) => engine.open(sid));
  handle('sessions:merge-worktree', z.tuple([id]), (sid) => engine.mergeWorktree(sid));
  handle(
    'sessions:remove-worktree',
    z.tuple([id, z.object({ force: z.boolean(), deleteBranch: z.boolean() })]),
    (sid, opts) => engine.removeWorktree(sid, opts),
  );
  handle('sessions:rename', z.tuple([id, z.string().min(1).max(200)]), (sid, t) =>
    engine.rename(sid, t),
  );
  handle('sessions:delete', z.tuple([id]), (sid) => engine.delete(sid));
  handle('sessions:running', none, () => engine.running());
  handle('sessions:export', z.tuple([id]), async (sid) => {
    const md = await engine.store.exportMarkdown(sid);
    const s = await engine.store.get(sid);
    const win = deps.window();
    const opts: Electron.SaveDialogOptions = {
      title: 'Export session',
      defaultPath: `${(s?.title ?? 'session').replace(/[^\w.-]+/g, '-').slice(0, 60)}.md`,
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    };
    const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (res.canceled || !res.filePath) return undefined;
    await writeFile(res.filePath, md, 'utf8');
    return res.filePath;
  });

  // ---- agent ----
  handle('agent:send', z.tuple([id, z.array(ContentPartSchema).min(1).max(20)]), (sid, content) =>
    engine.send(sid, content),
  );
  handle('agent:stop', z.tuple([id]), (sid) => engine.stop(sid));
  handle('agent:undo', z.tuple([id, id]), (sid, turn) => engine.undo(sid, turn));
  handle('agent:set-model', z.tuple([id, provider, z.string().min(1)]), (sid, pid, mid) =>
    engine.setModel(sid, pid, mid),
  );
  handle('agent:set-mode', z.tuple([id, PermissionModeSchema]), (sid, mode) =>
    engine.setMode(sid, mode),
  );
  handle('agent:compact', z.tuple([id]), (sid) => engine.compact(sid));
  handle('agent:respond-permission', z.tuple([id, PermissionDecisionSchema]), (rid, d) =>
    engine.respondPermission(rid, d),
  );

  // ---- files (confined to the project folder) ----
  handle('files:list', z.tuple([z.string().min(1), str]), async (cwd, rel): Promise<DirEntry[]> => {
    const ws = await createWorkspace(cwd);
    const abs = await resolveInWorkspace(ws, rel || '.');
    const entries = await readdir(abs, { withFileTypes: true });
    return entries
      .filter((e) => e.name !== '.git' && e.name !== 'node_modules' && e.name !== '.DS_Store')
      .map((e) => ({
        name: e.name,
        path: displayPath(ws, path.join(abs, e.name)),
        type: e.isDirectory() ? ('dir' as const) : ('file' as const),
      }))
      .sort((a, b) =>
        a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1,
      );
  });
  // @-mention picker: ranked workspace paths. The file list is cached briefly per folder so
  // typing stays fast in large repositories.
  const fileLists = new Map<string, { at: number; files: Promise<string[]> }>();
  handle('files:search', z.tuple([z.string().min(1), str]), async (cwd, query) => {
    const ws = await createWorkspace(cwd);
    let hit = fileLists.get(ws.root);
    if (!hit || Date.now() - hit.at > 10_000) {
      hit = { at: Date.now(), files: listWorkspaceFiles(ws.root) };
      fileLists.set(ws.root, hit);
      hit.files.catch(() => fileLists.delete(ws.root));
    }
    return rankPaths(await hit.files, query, 30);
  });
  handle('files:read', z.tuple([z.string().min(1), str]), async (cwd, rel) => {
    const ws = await createWorkspace(cwd);
    const abs = await resolveInWorkspace(ws, rel);
    const s = await stat(abs);
    if (s.size > 2 * 1024 * 1024) return { content: '', binary: true, size: s.size };
    const buf = await readFile(abs);
    const binary = isBinary(buf);
    return { content: binary ? '' : buf.toString('utf8'), binary, size: s.size };
  });
  handle('files:changed', z.tuple([id]), (sid) => engine.changedFiles(sid));
  handle('files:revert', z.tuple([id, z.string().min(1)]), (sid, p) => engine.revertFile(sid, p));
  handle('files:accept', z.tuple([id, z.string().min(1)]), (sid, p) => engine.acceptFile(sid, p));

  // ---- previews of files a turn produced (confined to the project folder) ----
  const filePath = z.tuple([z.string().min(1), z.string().min(1).max(4_000)]);
  const paths = z.array(z.string().min(1).max(4_000)).max(500);
  handle(
    'preview:files',
    z.tuple([
      z.string().min(1),
      z.object({
        written: paths,
        mentioned: paths,
        since: z.number(),
        until: z.number().optional(),
      }),
    ]),
    (cwd, input) => previews.files(cwd, input),
  );
  handle('preview:thumbnail', filePath, (cwd, p) => previews.thumbnail(cwd, p));
  handle('preview:image', filePath, (cwd, p) => previews.image(cwd, p));
  handle('preview:url', filePath, (cwd, p) => previews.url(cwd, p));
  handle('preview:open', filePath, (cwd, p) => previews.open(cwd, p));
  handle('preview:reveal', filePath, (cwd, p) => previews.reveal(cwd, p));

  // ---- custom slash commands ----
  handle('commands:list', z.tuple([z.string().min(1)]), (cwd) =>
    listCustomCommands(cwd, homeDir()),
  );

  // ---- git (only files the session changed; the user confirms every commit) ----
  handle('git:state', z.tuple([id]), (sid) => engine.gitState(sid));
  handle('git:draft-message', z.tuple([id, z.array(z.string().min(1)).max(500)]), (sid, files) =>
    engine.draftCommitMessage(sid, files),
  );
  handle(
    'git:commit',
    z.tuple([
      id,
      z.object({
        absPaths: z.array(z.string().min(1)).min(1).max(500),
        message: z.string().min(1).max(20_000),
        branch: z.string().min(1).max(200).optional(),
      }),
    ]),
    (sid, input) => engine.commit(sid, input),
  );

  // ---- terminal ----
  handle(
    'terminal:create',
    z.tuple([z.string().min(1), z.number().int().positive(), z.number().int().positive()]),
    async (cwd, cols, rows) => {
      if (!(await listProjects()).some((p) => p.path === cwd))
        throw new Error('Open the folder as a project first.');
      return terminals.create(cwd, cols, rows);
    },
  );
  handle('terminal:kill', z.tuple([id]), (tid) => terminals.kill(tid));
  ipcMain.on('terminal:write', (e, tid: unknown, data: unknown) => {
    if (trustedSender(e) && typeof tid === 'string' && typeof data === 'string')
      terminals.write(tid, data);
  });
  ipcMain.on('terminal:resize', (e, tid: unknown, cols: unknown, rows: unknown) => {
    if (
      trustedSender(e) &&
      typeof tid === 'string' &&
      typeof cols === 'number' &&
      typeof rows === 'number'
    )
      terminals.resize(tid, cols, rows);
  });

  // ---- mcp ----
  handle('mcp:test', z.tuple([z.string().min(1).max(100), McpServerSchema]), (name, config) =>
    McpManager.test(name, config),
  );
}

export type { NexcodeApi };
