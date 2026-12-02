/**
 * Preload bridge (sandboxed, context-isolated). Exposes a minimal, typed API to the renderer;
 * every call is an ipcRenderer.invoke to a validated handler in the main process.
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { EVENTS, type NexcodeApi } from '../shared/ipc.js';

const invoke =
  (channel: string) =>
  (...args: unknown[]): Promise<never> =>
    ipcRenderer.invoke(channel, ...args) as Promise<never>;

// Payloads are produced by our own main process with the types declared in shared/ipc.ts.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- callback arity varies per channel
function subscribe(channel: string, cb: (...args: any[]) => void): () => void {
  const listener = (_e: IpcRendererEvent, ...args: unknown[]): void => cb(...args);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api: NexcodeApi = {
  app: {
    info: invoke('app:info'),
    copyDiagnostics: invoke('app:copy-diagnostics'),
    openPath: invoke('app:open-path'),
    openExternal: invoke('app:open-external'),
    checkForUpdates: invoke('app:check-updates'),
    updateStatus: invoke('app:update-status'),
    installUpdate: invoke('app:install-update'),
    onUpdateStatus: (cb) => subscribe(EVENTS.updateStatus, cb),
    onError: (cb) => subscribe(EVENTS.error, cb),
  },
  settings: {
    get: invoke('settings:get'),
    updateGlobal: invoke('settings:update-global'),
  },
  providers: {
    list: invoke('providers:list'),
    setKey: invoke('providers:set-key'),
    deleteKey: invoke('providers:delete-key'),
    setBaseUrl: invoke('providers:set-base-url'),
    validate: invoke('providers:validate'),
    listModels: invoke('providers:list-models'),
    detectOllama: invoke('providers:detect-ollama'),
  },
  projects: {
    list: invoke('projects:list'),
    pick: invoke('projects:pick'),
    remove: invoke('projects:remove'),
    trust: invoke('projects:trust'),
  },
  sessions: {
    mergeWorktree: invoke('sessions:merge-worktree'),
    removeWorktree: invoke('sessions:remove-worktree'),
    list: invoke('sessions:list'),
    create: invoke('sessions:create'),
    open: invoke('sessions:open'),
    rename: invoke('sessions:rename'),
    delete: invoke('sessions:delete'),
    exportMarkdown: invoke('sessions:export'),
    running: invoke('sessions:running'),
  },
  agent: {
    send: invoke('agent:send'),
    stop: invoke('agent:stop'),
    undo: invoke('agent:undo'),
    setModel: invoke('agent:set-model'),
    setMode: invoke('agent:set-mode'),
    compact: invoke('agent:compact'),
    respondPermission: invoke('agent:respond-permission'),
    onEvent: (cb) => subscribe(EVENTS.agentEvent, cb),
    onPermission: (cb) => subscribe(EVENTS.permission, cb),
    onPermissionResolved: (cb) => subscribe(EVENTS.permissionResolved, cb),
  },
  files: {
    list: invoke('files:list'),
    search: invoke('files:search'),
    read: invoke('files:read'),
    changed: invoke('files:changed'),
    revert: invoke('files:revert'),
    accept: invoke('files:accept'),
  },
  preview: {
    files: invoke('preview:files'),
    thumbnail: invoke('preview:thumbnail'),
    image: invoke('preview:image'),
    url: invoke('preview:url'),
    open: invoke('preview:open'),
    reveal: invoke('preview:reveal'),
  },
  commands: {
    list: invoke('commands:list'),
  },
  git: {
    state: invoke('git:state'),
    draftMessage: invoke('git:draft-message'),
    commit: invoke('git:commit'),
  },
  terminal: {
    create: invoke('terminal:create'),
    write: (id, data) => ipcRenderer.send('terminal:write', id, data),
    resize: (id, cols, rows) => ipcRenderer.send('terminal:resize', id, cols, rows),
    kill: invoke('terminal:kill'),
    onData: (cb) => subscribe(EVENTS.terminalData, cb),
    onExit: (cb) => subscribe(EVENTS.terminalExit, cb),
  },
  mcp: {
    test: invoke('mcp:test'),
  },
};

contextBridge.exposeInMainWorld('nexcode', api);
