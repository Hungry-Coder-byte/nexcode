/**
 * Typed contract between the Electron main process and the renderer. The preload script exposes
 * exactly this surface as `window.nexcode`; nothing else from Node/Electron reaches the renderer.
 */
import type {
  AgentEvent,
  McpServerConfig,
  McpServerStatus,
  PermissionRequest,
  Settings,
  SettingsInput,
  TodoItem,
} from '@nexcode/core';
import type { ProviderSummary } from '@nexcode/providers';
import type {
  ContentPart,
  Message,
  ModelInfo,
  PermissionDecision,
  PermissionMode,
  ProviderId,
  Session,
  Usage,
  CustomCommand,
} from '@nexcode/shared';
import type { PreviewKind } from './preview.js';

export interface AppInfo {
  version: string;
  platform: NodeJS.Platform;
  arch: string;
  electron: string;
  chrome: string;
  node: string;
  userData: string;
  dataDir: string;
  logsDir: string;
  isPackaged: boolean;
  updatesConfigured: boolean;
}

export interface ProviderState extends ProviderSummary {
  keyStored: boolean;
  baseUrl?: string | undefined;
}

export interface Project {
  path: string;
  name: string;
  addedAt: string;
}

export interface SessionView {
  session: Session;
  messages: Message[];
  running: boolean;
  todos: TodoItem[];
  usage: Usage;
  mode: PermissionMode;
  model: ModelInfo;
  mcp: McpServerStatus[];
  turns: { turnId: string; text: string; createdAt: string }[];
  /** Project settings ignored because the project is not trusted. */
  ignoredProjectKeys: string[];
}

/** Git state for a session's project, for the Diff panel's commit dialog. */
export interface GitState {
  /** False when the project folder is not inside a git repository. */
  repo: boolean;
  branch?: string | undefined;
  /** Files this session changed that git also sees as changed (absolute paths). */
  changed: string[];
  /** Branch name proposed for this session's work. */
  suggestedBranch: string;
}

/** A file a turn produced, shown as a card in the chat. */
export interface PreviewFile {
  /** Relative to the project, with forward slashes. */
  path: string;
  kind: PreviewKind;
  size: number;
  mtimeMs: number;
}

export interface ChangedFile {
  path: string;
  absPath: string;
  before: string;
  after: string;
  existedBefore: boolean;
  existsNow: boolean;
  binary: boolean;
  reviewed: boolean;
}

export interface DirEntry {
  name: string;
  path: string;
  type: 'file' | 'dir';
}

export interface PermissionPrompt extends PermissionRequest {
  requestId: string;
  sessionId: string;
}

export type UpdateStatus =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'available'; version: string }
  | { state: 'not-available' }
  | { state: 'downloading'; percent: number }
  | { state: 'downloaded'; version: string }
  | { state: 'error'; message: string }
  | { state: 'disabled'; reason: string };

export interface NexcodeApi {
  app: {
    info(): Promise<AppInfo>;
    copyDiagnostics(): Promise<void>;
    openPath(path: string): Promise<void>;
    openExternal(url: string): Promise<void>;
    checkForUpdates(): Promise<UpdateStatus>;
    updateStatus(): Promise<UpdateStatus>;
    installUpdate(): Promise<void>;
    onUpdateStatus(cb: (s: UpdateStatus) => void): () => void;
    onError(cb: (message: string) => void): () => void;
  };
  settings: {
    get(): Promise<{ global: SettingsInput; merged: Settings }>;
    updateGlobal(patch: SettingsInput): Promise<Settings>;
  };
  providers: {
    list(): Promise<ProviderState[]>;
    setKey(id: ProviderId, key: string): Promise<{ ok: boolean; error?: string }>;
    deleteKey(id: ProviderId): Promise<void>;
    setBaseUrl(id: ProviderId, baseUrl: string | null): Promise<{ ok: boolean; error?: string }>;
    validate(id: ProviderId): Promise<{ ok: boolean; error?: string }>;
    listModels(id: ProviderId): Promise<ModelInfo[]>;
    detectOllama(): Promise<{ running: boolean; models: ModelInfo[] }>;
  };
  projects: {
    list(): Promise<Project[]>;
    pick(): Promise<Project | undefined>;
    remove(path: string): Promise<void>;
    trust(path: string): Promise<void>;
  };
  sessions: {
    list(filter?: { cwd?: string; query?: string }): Promise<Session[]>;
    create(input: {
      cwd: string;
      providerId: ProviderId;
      modelId: string;
      /** Start in a new git worktree of `cwd`, named after this text. */
      worktree?: string | undefined;
    }): Promise<SessionView>;
    /** Merges a worktree session's branch into its project's current branch. */
    mergeWorktree(sessionId: string): Promise<{ into: string }>;
    /** Removes a worktree session's folder (optionally its branch) and the session. */
    removeWorktree(
      sessionId: string,
      opts: { force: boolean; deleteBranch: boolean },
    ): Promise<void>;
    open(id: string): Promise<SessionView>;
    rename(id: string, title: string): Promise<Session>;
    delete(id: string): Promise<void>;
    exportMarkdown(id: string): Promise<string | undefined>;
    running(): Promise<string[]>;
  };
  agent: {
    send(sessionId: string, content: ContentPart[]): Promise<void>;
    stop(sessionId: string): Promise<void>;
    undo(
      sessionId: string,
      turnId: string,
    ): Promise<{ restoredFiles: string[]; removedMessages: number }>;
    setModel(sessionId: string, providerId: ProviderId, modelId: string): Promise<SessionView>;
    setMode(sessionId: string, mode: PermissionMode): Promise<void>;
    compact(sessionId: string): Promise<number>;
    respondPermission(requestId: string, decision: PermissionDecision): Promise<void>;
    onEvent(cb: (sessionId: string, event: AgentEvent) => void): () => void;
    onPermission(cb: (prompt: PermissionPrompt) => void): () => void;
    onPermissionResolved(cb: (requestId: string) => void): () => void;
  };
  files: {
    list(cwd: string, rel: string): Promise<DirEntry[]>;
    /** Workspace paths matching an @-mention query (folders end with `/`), best first. */
    search(cwd: string, query: string): Promise<string[]>;
    read(cwd: string, rel: string): Promise<{ content: string; binary: boolean; size: number }>;
    changed(sessionId: string): Promise<ChangedFile[]>;
    revert(sessionId: string, absPath: string): Promise<void>;
    accept(sessionId: string, absPath: string): Promise<void>;
  };
  preview: {
    /** Which of these files exist (and, if only mentioned, changed during the turn). */
    files(
      cwd: string,
      input: { written: string[]; mentioned: string[]; since: number; until?: number | undefined },
    ): Promise<PreviewFile[]>;
    /** Small picture as a data URL; undefined when there is none. */
    thumbnail(cwd: string, path: string): Promise<string | undefined>;
    image(cwd: string, path: string): Promise<string>;
    /** Address of a live HTML page, for a sandboxed frame. */
    url(cwd: string, path: string): Promise<string>;
    open(cwd: string, path: string): Promise<void>;
    reveal(cwd: string, path: string): Promise<void>;
  };
  commands: {
    /** Custom slash commands (.nexcode/commands/*.md) for a project, plus global ones. */
    list(cwd: string): Promise<CustomCommand[]>;
  };
  git: {
    state(sessionId: string): Promise<GitState>;
    /** Drafts a commit message for the given files with the session's model. */
    draftMessage(sessionId: string, absPaths: string[]): Promise<string>;
    /** Commits exactly these files, optionally on a new branch first. */
    commit(
      sessionId: string,
      input: { absPaths: string[]; message: string; branch?: string | undefined },
    ): Promise<{ hash: string; branch: string | undefined }>;
  };
  terminal: {
    create(cwd: string, cols: number, rows: number): Promise<string>;
    write(id: string, data: string): void;
    resize(id: string, cols: number, rows: number): void;
    kill(id: string): Promise<void>;
    onData(cb: (id: string, data: string) => void): () => void;
    onExit(cb: (id: string, code: number) => void): () => void;
  };
  mcp: {
    test(
      name: string,
      config: McpServerConfig,
    ): Promise<{ ok: true; tools: string[] } | { ok: false; error: string }>;
  };
}

/** Event channels pushed from main to the renderer. */
export const EVENTS = {
  agentEvent: 'agent:event',
  permission: 'agent:permission',
  permissionResolved: 'agent:permission-resolved',
  terminalData: 'terminal:data',
  terminalExit: 'terminal:exit',
  updateStatus: 'app:update-status',
  error: 'app:error',
} as const;
