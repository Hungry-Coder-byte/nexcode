import { useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import type { AgentEvent, Settings, SettingsInput, TodoItem, ToolDisplay } from '@nexcode/core';
import type {
  ContentPart,
  Message,
  ModelInfo,
  PermissionDecision,
  PermissionMode,
  ProviderId,
  Session,
  Usage,
} from '@nexcode/shared';
import type {
  AppInfo,
  PermissionPrompt,
  Project,
  ProviderState,
  SessionView,
  UpdateStatus,
} from '../../../shared/ipc';
import { errorText } from './utils';

export interface ToolResultState {
  content: string;
  isError: boolean;
  display?: ToolDisplay | undefined;
  durationMs: number;
  /** Project checks that ran after this edit (report also appended to `content`). */
  checks?: { report: string; problems: number } | undefined;
}

export interface LiveToolCall {
  id: string;
  name: string;
  description: string;
}

export interface SessionState {
  id: string;
  cwd: string;
  messages: Message[];
  running: boolean;
  liveText: string;
  thinking: boolean;
  liveTools: LiveToolCall[];
  descriptions: Record<string, string>;
  results: Record<string, ToolResultState>;
  toolOutput: Record<string, string>;
  agentLog: string;
  todos: TodoItem[];
  usage: Usage;
  lastUsage?: Usage | undefined;
  mode: PermissionMode;
  model: ModelInfo;
  turns: SessionView['turns'];
  mcp: SessionView['mcp'];
  /** Bumped whenever files may have changed, so the Diff panel refreshes. */
  fileVersion: number;
}

export interface State {
  ready: boolean;
  info?: AppInfo | undefined;
  settings?: Settings | undefined;
  globalSettings: SettingsInput;
  providers: ProviderState[];
  projects: Project[];
  sessions: Session[];
  activeId?: string | undefined;
  activeProject?: string | undefined;
  states: Record<string, SessionState>;
  permissions: PermissionPrompt[];
  rightPanel: boolean;
  settingsOpen: boolean;
  settingsTab: string;
  update: UpdateStatus;
}

let state: State = {
  ready: false,
  globalSettings: {},
  providers: [],
  projects: [],
  sessions: [],
  states: {},
  permissions: [],
  rightPanel: true,
  settingsOpen: false,
  settingsTab: 'providers',
  update: { state: 'idle' },
};

const listeners = new Set<() => void>();

export function getState(): State {
  return state;
}

export function setState(patch: Partial<State> | ((s: State) => Partial<State>)): void {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  for (const l of listeners) l();
}

export function useStore<T>(selector: (s: State) => T): T {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => selector(state),
  );
}

const api = (): Window['nexcode'] => window.nexcode;

function toSessionState(v: SessionView): SessionState {
  const results: Record<string, ToolResultState> = {};
  for (const m of v.messages) {
    for (const p of m.content) {
      if (p.type === 'tool_result')
        results[p.toolCallId] = { content: p.content, isError: p.isError, durationMs: 0 };
    }
  }
  return {
    id: v.session.id,
    cwd: v.session.cwd,
    messages: v.messages,
    running: v.running,
    liveText: '',
    thinking: false,
    liveTools: [],
    descriptions: {},
    results,
    toolOutput: {},
    agentLog: '',
    todos: v.todos,
    usage: v.usage,
    mode: v.mode,
    model: v.model,
    turns: v.turns,
    mcp: v.mcp,
    fileVersion: 0,
  };
}

function patchSession(id: string, fn: (s: SessionState) => Partial<SessionState>): void {
  setState((st) => {
    const cur = st.states[id];
    if (!cur) return {};
    return { states: { ...st.states, [id]: { ...cur, ...fn(cur) } } };
  });
}

/* ------------------------------------------------------------------ */
/* Event reducer                                                       */
/* ------------------------------------------------------------------ */

let pendingText: Record<string, string> = {};
let flushScheduled = false;

function flushText(): void {
  flushScheduled = false;
  const batch = pendingText;
  pendingText = {};
  for (const [id, text] of Object.entries(batch))
    patchSession(id, (s) => ({ liveText: s.liveText + text, thinking: false }));
}

export function applyEvent(sessionId: string, e: AgentEvent): void {
  if (e.type === 'text_delta') {
    pendingText[sessionId] = (pendingText[sessionId] ?? '') + e.text;
    if (!flushScheduled) {
      flushScheduled = true;
      requestAnimationFrame(flushText);
    }
    return;
  }
  flushText();
  switch (e.type) {
    case 'turn_start':
      patchSession(sessionId, () => ({ running: true, liveText: '', liveTools: [] }));
      break;
    case 'request_start':
      patchSession(sessionId, () => ({ thinking: true }));
      break;
    case 'reasoning_delta':
      patchSession(sessionId, () => ({ thinking: true }));
      break;
    case 'tool_call':
      patchSession(sessionId, (s) => ({
        thinking: false,
        liveTools: [
          ...s.liveTools.filter((t) => t.id !== e.toolCall.id),
          { id: e.toolCall.id, name: e.toolCall.name, description: e.description },
        ],
        descriptions: { ...s.descriptions, [e.toolCall.id]: e.description },
      }));
      break;
    case 'tool_output':
      patchSession(sessionId, (s) => ({
        toolOutput: {
          ...s.toolOutput,
          [e.toolCallId]: ((s.toolOutput[e.toolCallId] ?? '') + e.chunk).slice(-20_000),
        },
        agentLog: (s.agentLog + e.chunk).slice(-200_000),
      }));
      break;
    case 'hook':
      if (e.blocked) toast(`${e.event} hook`, { description: e.message });
      else toast.warning(e.message);
      break;
    case 'checks':
      patchSession(sessionId, (s) => {
        const prev = s.results[e.toolCallId];
        if (!prev) return {};
        return {
          results: {
            ...s.results,
            [e.toolCallId]: {
              ...prev,
              content: `${prev.content}\n\n${e.report}`,
              checks: { report: e.report, problems: e.problems },
            },
          },
        };
      });
      break;
    case 'tool_result':
      patchSession(sessionId, (s) => ({
        results: {
          ...s.results,
          [e.toolCallId]: {
            content: e.content,
            isError: e.isError,
            display: e.display,
            durationMs: e.durationMs,
          },
        },
        fileVersion: e.display?.kind === 'diff' ? s.fileVersion + 1 : s.fileVersion,
        agentLog:
          e.toolName === 'shell' && e.display?.kind === 'shell'
            ? `${s.agentLog}\r\n\x1b[2m$ ${e.display.command} → exit ${String(e.display.exitCode)}\x1b[0m\r\n`
            : s.agentLog,
      }));
      break;
    case 'message':
      patchSession(sessionId, (s) => ({
        messages: [...s.messages, e.message],
        ...(e.message.role === 'assistant' ? { liveText: '', liveTools: [] } : {}),
      }));
      break;
    case 'todos':
      patchSession(sessionId, () => ({ todos: e.todos }));
      break;
    case 'usage':
      patchSession(sessionId, () => ({ usage: e.total, lastUsage: e.usage }));
      break;
    case 'compaction':
      toast.info(`Compacted ${String(e.summarizedMessages)} older messages to free context.`);
      void reloadSession(sessionId);
      break;
    case 'error':
      if (e.code !== 'aborted') toast.error(e.message);
      break;
    case 'done':
      patchSession(sessionId, (s) => ({
        running: false,
        thinking: false,
        liveText: '',
        liveTools: [],
        fileVersion: s.fileVersion + 1,
      }));
      void refreshSessions();
      void reloadSession(sessionId, true);
      break;
    default:
      break;
  }
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

export async function guard<T>(p: Promise<T>, message?: string): Promise<T | undefined> {
  try {
    return await p;
  } catch (err) {
    toast.error(message ? `${message}: ${errorText(err)}` : errorText(err));
    return undefined;
  }
}

export async function refreshProviders(): Promise<void> {
  const providers = await guard(api().providers.list());
  if (providers) setState({ providers });
}

export async function refreshSettings(): Promise<void> {
  const s = await guard(api().settings.get());
  if (s) setState({ settings: s.merged, globalSettings: s.global });
}

export async function updateSettings(patch: SettingsInput): Promise<void> {
  const merged = await guard(api().settings.updateGlobal(patch));
  if (merged) {
    setState({ settings: merged });
    await refreshSettings();
  }
}

/** Collapses or expands the sidebar now and saves the choice to global settings. */
export function toggleSidebar(): void {
  const cur = state.settings;
  if (!cur) return;
  const next = !cur.sidebarCollapsed;
  setState({ settings: { ...cur, sidebarCollapsed: next } });
  void updateSettings({ sidebarCollapsed: next });
}

export async function refreshSessions(): Promise<void> {
  const sessions = await guard(api().sessions.list());
  if (sessions) setState({ sessions });
}

export async function refreshProjects(): Promise<void> {
  const projects = await guard(api().projects.list());
  if (projects) setState({ projects });
}

export async function init(): Promise<void> {
  const [info] = await Promise.all([
    guard(api().app.info()),
    refreshSettings(),
    refreshProviders(),
    refreshProjects(),
    refreshSessions(),
  ]);
  const projects = getState().projects;
  setState({ info, ready: true, activeProject: projects[0]?.path });
}

async function reloadSession(id: string, keepLive = false): Promise<void> {
  const v = await guard(api().sessions.open(id));
  if (!v) return;
  warnUntrusted(v);
  setState((st) => {
    const prev = st.states[id];
    const next = toSessionState(v);
    if (prev && keepLive) {
      next.results = { ...prev.results, ...next.results };
      for (const [k, r] of Object.entries(prev.results))
        if (r.display) next.results[k] = { ...next.results[k], ...r };
      next.descriptions = prev.descriptions;
      next.toolOutput = prev.toolOutput;
      next.agentLog = prev.agentLog;
      next.fileVersion = prev.fileVersion;
      next.lastUsage = prev.lastUsage;
    }
    return { states: { ...st.states, [id]: next } };
  });
}

const warnedProjects = new Set<string>();

function warnUntrusted(v: SessionView): void {
  if (!v.ignoredProjectKeys.length || warnedProjects.has(v.session.cwd)) return;
  warnedProjects.add(v.session.cwd);
  toast.warning(
    `This project's .nexcode/settings.json sets ${v.ignoredProjectKeys.join(', ')}. It is ignored until you trust the project.`,
    {
      duration: 20_000,
      action: {
        label: 'Trust project',
        onClick: () =>
          void guard(api().projects.trust(v.session.cwd)).then(() =>
            toast.success('Project trusted. New sessions will use its settings.'),
          ),
      },
    },
  );
}

export async function openSession(id: string): Promise<void> {
  if (!getState().states[id]) await reloadSession(id);
  const s = getState().states[id];
  setState({ activeId: id, activeProject: s?.cwd ?? getState().activeProject });
}

export async function newSession(
  cwd: string,
  providerId?: ProviderId,
  modelId?: string,
  worktree?: string,
): Promise<string | undefined> {
  const st = getState();
  const pid = providerId ?? st.settings?.defaultProvider;
  const mid = modelId ?? st.settings?.defaultModel;
  if (!pid || !mid) {
    toast.error('Choose a default provider and model in Settings first.');
    setState({ settingsOpen: true, settingsTab: 'providers' });
    return undefined;
  }
  const v = await guard(
    api().sessions.create({ cwd, providerId: pid, modelId: mid, worktree }),
    'Could not start a session',
  );
  if (!v) return undefined;
  setState((s) => ({
    states: { ...s.states, [v.session.id]: toSessionState(v) },
    activeId: v.session.id,
    activeProject: cwd,
  }));
  await refreshSessions();
  await refreshProjects();
  return v.session.id;
}

export async function send(sessionId: string, content: ContentPart[]): Promise<void> {
  patchSession(sessionId, () => ({ running: true, thinking: true }));
  const ok = await guard(
    api()
      .agent.send(sessionId, content)
      .then(() => true),
  );
  if (!ok) patchSession(sessionId, () => ({ running: false, thinking: false }));
}

export function stop(sessionId: string): void {
  void guard(api().agent.stop(sessionId));
}

export async function undoTurn(sessionId: string, turnId: string): Promise<void> {
  const res = await guard(api().agent.undo(sessionId, turnId), 'Undo failed');
  if (!res) return;
  toast.success(
    `Undone — restored ${String(res.restoredFiles.length)} file${res.restoredFiles.length === 1 ? '' : 's'}.`,
  );
  await reloadSession(sessionId);
  patchSession(sessionId, (s) => ({ fileVersion: s.fileVersion + 1 }));
}

export async function setMode(sessionId: string, mode: PermissionMode): Promise<void> {
  await guard(api().agent.setMode(sessionId, mode));
  patchSession(sessionId, () => ({ mode }));
}

export async function setModel(
  sessionId: string,
  providerId: ProviderId,
  modelId: string,
): Promise<void> {
  const v = await guard(
    api().agent.setModel(sessionId, providerId, modelId),
    'Could not switch model',
  );
  if (v) {
    patchSession(sessionId, () => ({ model: v.model }));
    await updateSettings({ defaultProvider: providerId, defaultModel: modelId });
    await refreshSessions();
  }
}

export async function respondPermission(
  requestId: string,
  decision: PermissionDecision,
): Promise<void> {
  setState((s) => ({ permissions: s.permissions.filter((p) => p.requestId !== requestId) }));
  await guard(api().agent.respondPermission(requestId, decision));
}

export async function deleteSession(id: string): Promise<void> {
  await guard(api().sessions.delete(id));
  setState((s) => {
    const states = Object.fromEntries(Object.entries(s.states).filter(([k]) => k !== id));
    return { states, activeId: s.activeId === id ? undefined : s.activeId };
  });
  await refreshSessions();
}

export async function mergeWorktree(id: string): Promise<void> {
  const r = await guard(api().sessions.mergeWorktree(id), 'Could not merge');
  if (r) toast.success(`Merged into ${r.into}`);
}

export async function removeWorktree(
  id: string,
  opts: { force: boolean; deleteBranch: boolean },
): Promise<boolean> {
  try {
    await api().sessions.removeWorktree(id, opts);
  } catch (err) {
    toast.error(errorText(err));
    return false;
  }
  setState((s) => {
    const states = Object.fromEntries(Object.entries(s.states).filter(([k]) => k !== id));
    return { states, activeId: s.activeId === id ? undefined : s.activeId };
  });
  await refreshSessions();
  return true;
}

export async function renameSession(id: string, title: string): Promise<void> {
  await guard(api().sessions.rename(id, title));
  await refreshSessions();
}

let offeredUpdate: string | undefined;
let updating = false;
const UPDATE_TOAST = 'nexcode-update';

/** Starts the download the user asked for; Nexcode restarts into the new version when done. */
export function startUpdate(): void {
  updating = true;
  toast.loading('Downloading the update…', { id: UPDATE_TOAST, duration: Infinity });
  void api().app.installUpdate();
}

/**
 * Tracks update status. A new version is offered once per version and session; nothing downloads
 * until the user picks "Update", after which progress and errors are shown in the same notice.
 */
function applyUpdate(update: UpdateStatus): void {
  setState({ update });
  if (update.state === 'available' && !updating && offeredUpdate !== update.version) {
    offeredUpdate = update.version;
    toast(`Nexcode ${update.version} is available`, {
      id: UPDATE_TOAST,
      description: 'Download and install it now? Nexcode restarts when the update is ready.',
      duration: Infinity,
      action: { label: 'Update', onClick: startUpdate },
      cancel: { label: 'Later', onClick: () => undefined },
    });
    return;
  }
  if (!updating) return;
  if (update.state === 'downloading')
    toast.loading(`Downloading the update… ${String(update.percent)}%`, {
      id: UPDATE_TOAST,
      duration: Infinity,
    });
  else if (update.state === 'downloaded')
    toast.loading(`Restarting into Nexcode ${update.version}…`, {
      id: UPDATE_TOAST,
      duration: Infinity,
    });
  else if (update.state === 'error') {
    updating = false;
    toast.error(`The update failed: ${update.message}`, { id: UPDATE_TOAST, duration: 10_000 });
  }
}

export function subscribeToMain(): () => void {
  void api()
    .app.updateStatus()
    .then(applyUpdate, () => undefined);
  const offs = [
    api().agent.onEvent((sid, e) => applyEvent(sid, e)),
    api().agent.onPermission((p) => setState((s) => ({ permissions: [...s.permissions, p] }))),
    api().agent.onPermissionResolved((rid) =>
      setState((s) => ({ permissions: s.permissions.filter((p) => p.requestId !== rid) })),
    ),
    api().app.onError((m) => toast.error(m)),
    api().app.onUpdateStatus(applyUpdate),
  ];
  return () => offs.forEach((off) => off());
}
