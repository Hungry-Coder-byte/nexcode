import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import path from 'node:path';
import {
  createAgentSession,
  displayPath,
  isBinary,
  CachedSecretStore,
  KeychainSecretStore,
  loadSettings,
  resolveModel,
  resolveProviderConfig,
  SessionStore,
  type AgentEvent,
  type AgentSession,
  type TodoItem,
  branchNameFrom,
  changedPaths,
  COMMIT_MESSAGE_INSTRUCTIONS,
  commitFiles,
  createBranch,
  createWorktree,
  diffFor,
  gitInfo,
  mergeBranch,
  recentSubjects,
  removeWorktree,
} from '@nexcode/core';
import { getProvider } from '@nexcode/providers';
import type { ContentPart, PermissionDecision, PermissionMode, ProviderId } from '@nexcode/shared';
import { errorMessage, newId } from '@nexcode/shared';
import type { ChangedFile, GitState, PermissionPrompt, SessionView } from '../shared/ipc.js';
import { logger } from './logger.js';
import { dataDir, homeDir } from './paths.js';

const execFileAsync = promisify(execFile);

export interface EngineSink {
  event(sessionId: string, event: AgentEvent): void;
  permission(prompt: PermissionPrompt): void;
  permissionResolved(requestId: string): void;
}

interface LiveSession {
  s: AgentSession;
  abort?: AbortController | undefined;
  todos: TodoItem[];
  reviewed: Set<string>;
}

/**
 * Hosts agent sessions in the main process. Several sessions (across projects) can run at once;
 * every event is forwarded to the renderer tagged with its session id.
 */
export class Engine {
  /** NEXCODE_KEYCHAIN_SERVICE lets e2e runs use their own keychain items, never the user's keys. */
  readonly secrets = new CachedSecretStore(
    new KeychainSecretStore(process.env.NEXCODE_KEYCHAIN_SERVICE || undefined),
  );
  readonly store = new SessionStore(dataDir());
  private readonly live = new Map<string, LiveSession>();
  private readonly pending = new Map<
    string,
    { resolve: (d: PermissionDecision) => void; sessionId: string }
  >();

  constructor(private readonly sink: EngineSink) {}

  settings(cwd?: string) {
    return loadSettings({ workspaceRoot: cwd, home: homeDir() });
  }

  private requestPermission(sessionId: string) {
    return (
      req: Parameters<Parameters<typeof createAgentSession>[0]['requestPermission']>[0],
      signal: AbortSignal,
    ) =>
      new Promise<PermissionDecision>((resolve) => {
        const requestId = newId('perm');
        const finish = (d: PermissionDecision): void => {
          if (!this.pending.has(requestId)) return;
          this.pending.delete(requestId);
          this.sink.permissionResolved(requestId);
          resolve(d);
        };
        this.pending.set(requestId, { resolve: finish, sessionId });
        signal.addEventListener('abort', () => finish('deny'), { once: true });
        this.sink.permission({ ...req, requestId, sessionId });
      });
  }

  respondPermission(requestId: string, decision: PermissionDecision): void {
    this.pending.get(requestId)?.resolve(decision);
  }

  private async load(sessionId: string): Promise<LiveSession> {
    const existing = this.live.get(sessionId);
    if (existing) return existing;
    const meta = await this.store.get(sessionId);
    if (!meta) throw new Error(`Session not found: ${sessionId}`);
    const s = await createAgentSession({
      workspaceRoot: meta.cwd,
      dataDir: dataDir(),
      home: homeDir(),
      providerId: meta.providerId,
      modelId: meta.modelId,
      secrets: this.secrets,
      sessionId,
      store: this.store,
      worktree: meta.worktree,
      requestPermission: this.requestPermission(sessionId),
    });
    const entry: LiveSession = { s, todos: [], reviewed: new Set() };
    this.live.set(sessionId, entry);
    return entry;
  }

  private view(entry: LiveSession): SessionView {
    const a = entry.s.agent;
    return {
      session: entry.s.session,
      messages: a.messages,
      running: a.isRunning,
      todos: entry.todos,
      usage: a.totalUsage,
      mode: a.permissions.mode,
      model: a.model,
      mcp: entry.s.mcp.status(),
      turns: a.turns(),
      ignoredProjectKeys: entry.s.ignoredProjectKeys,
    };
  }

  async create(input: {
    cwd: string;
    providerId: ProviderId;
    modelId: string;
    /** Work in a new git worktree of `cwd`; the value names it (and its branch). */
    worktree?: string | undefined;
  }): Promise<SessionView> {
    const sessionIdRef = { current: '' };
    const wt = input.worktree
      ? await createWorktree(input.cwd, dataDir(), input.worktree)
      : undefined;
    if (wt) logger.info(`created worktree ${wt.path} on ${wt.branch}`);
    const s = await createAgentSession({
      worktree: wt ? { parent: input.cwd, branch: wt.branch } : undefined,
      title: input.worktree?.trim() || undefined,
      workspaceRoot: wt?.path ?? input.cwd,
      dataDir: dataDir(),
      home: homeDir(),
      providerId: input.providerId,
      modelId: input.modelId,
      secrets: this.secrets,
      store: this.store,
      requestPermission: (req, signal) => this.requestPermission(sessionIdRef.current)(req, signal),
    });
    sessionIdRef.current = s.session.id;
    const entry: LiveSession = { s, todos: [], reviewed: new Set() };
    this.live.set(s.session.id, entry);
    return this.view(entry);
  }

  async open(sessionId: string): Promise<SessionView> {
    return this.view(await this.load(sessionId));
  }

  running(): string[] {
    return [...this.live.entries()].filter(([, e]) => e.s.agent.isRunning).map(([id]) => id);
  }

  async send(sessionId: string, content: ContentPart[]): Promise<void> {
    const entry = await this.load(sessionId);
    if (entry.s.agent.isRunning) throw new Error('This session is already running.');
    const hasImage = content.some((p) => p.type === 'image');
    if (hasImage && !entry.s.agent.model.supportsVision) {
      throw new Error(
        `${entry.s.agent.model.id} does not accept images. Pick a vision model first.`,
      );
    }
    const ac = new AbortController();
    entry.abort = ac;
    // Run in the background; the renderer follows along through events.
    void (async () => {
      try {
        for await (const e of entry.s.agent.run(content, ac.signal)) {
          if (e.type === 'todos') entry.todos = e.todos;
          if (e.type === 'tool_result' && e.display?.kind === 'diff')
            entry.reviewed.delete(e.display.path);
          if (e.type === 'error') logger.warn(`session ${sessionId}: ${e.code}: ${e.message}`);
          this.sink.event(sessionId, e);
        }
      } catch (err) {
        logger.error(`session ${sessionId} crashed`, err);
        this.sink.event(sessionId, { type: 'error', code: 'internal', message: errorMessage(err) });
        this.sink.event(sessionId, { type: 'done', reason: 'error' });
      } finally {
        entry.abort = undefined;
      }
    })();
  }

  async stop(sessionId: string): Promise<void> {
    const entry = this.live.get(sessionId);
    entry?.abort?.abort();
    for (const p of this.pending.values()) if (p.sessionId === sessionId) p.resolve('deny');
    await Promise.resolve();
  }

  async undo(sessionId: string, turnId: string) {
    const entry = await this.load(sessionId);
    const res = await entry.s.agent.undo(turnId);
    entry.reviewed.clear();
    return { restoredFiles: res?.restoredFiles ?? [], removedMessages: res?.removedMessages ?? 0 };
  }

  async setModel(sessionId: string, providerId: ProviderId, modelId: string): Promise<SessionView> {
    const entry = await this.load(sessionId);
    const provider = getProvider(providerId);
    const config = await resolveProviderConfig(
      providerId,
      await this.settings(entry.s.workspace.root),
      this.secrets,
    );
    await entry.s.agent.setModel(provider, config, await resolveModel(provider, config, modelId));
    return this.view(entry);
  }

  async setMode(sessionId: string, mode: PermissionMode): Promise<void> {
    (await this.load(sessionId)).s.agent.permissions.mode = mode;
  }

  async compact(sessionId: string): Promise<number> {
    return (await this.load(sessionId)).s.agent.compact();
  }

  async rename(sessionId: string, title: string) {
    return this.store.rename(sessionId, title);
  }

  /** Merges a worktree session's branch into the branch checked out in its project. */
  async mergeWorktree(sessionId: string): Promise<{ into: string }> {
    const meta = await this.store.get(sessionId);
    if (!meta?.worktree) throw new Error('This session does not use a worktree.');
    if (this.live.get(sessionId)?.s.agent.isRunning)
      throw new Error('Wait for the agent to finish before merging.');
    const pending = await this.worktreeChanges(meta.cwd);
    if (pending.length)
      throw new Error(
        `Commit or revert the changes in the worktree first (${pending.slice(0, 5).join(', ')}${pending.length > 5 ? ', …' : ''}).`,
      );
    const into = await mergeBranch(meta.worktree.parent, meta.worktree.branch);
    logger.info(`merged ${meta.worktree.branch} into ${into}`);
    return { into };
  }

  /** Deletes a worktree session's folder (and optionally its branch), then the session. */
  async removeWorktree(
    sessionId: string,
    opts: { force: boolean; deleteBranch: boolean },
  ): Promise<void> {
    const meta = await this.store.get(sessionId);
    if (!meta?.worktree) throw new Error('This session does not use a worktree.');
    const entry = this.live.get(sessionId);
    if (entry) {
      entry.abort?.abort();
      await entry.s.dispose();
      this.live.delete(sessionId);
    }
    await removeWorktree(meta.worktree.parent, meta.cwd, {
      force: opts.force,
      deleteBranch: opts.deleteBranch ? meta.worktree.branch : undefined,
    });
    await this.store.delete(sessionId);
  }

  /** Every uncommitted path in a worktree (relative), to warn before merging. */
  private async worktreeChanges(root: string): Promise<string[]> {
    const { stdout } = await execFileAsync('git', ['status', '--porcelain', '-z'], { cwd: root });
    return stdout
      .split('\0')
      .filter((e) => e.length > 3)
      .map((e) => e.slice(3));
  }

  async delete(sessionId: string): Promise<void> {
    const entry = this.live.get(sessionId);
    if (entry) {
      entry.abort?.abort();
      await entry.s.dispose();
      this.live.delete(sessionId);
    }
    await this.store.delete(sessionId);
  }

  async changedFiles(sessionId: string): Promise<ChangedFile[]> {
    const entry = await this.load(sessionId);
    const cp = entry.s.agent.checkpoints;
    if (!cp) return [];
    const turns = entry.s.agent.turns().map((t) => t.turnId);
    const files = new Set<string>();
    for (const t of turns) for (const f of await cp.filesChanged(t)) files.add(f);
    const out: ChangedFile[] = [];
    for (const abs of files) {
      const base = await cp.baseline(turns, abs);
      if (!base) continue;
      const now = await stat(abs).then(
        async () => readFile(abs),
        () => undefined,
      );
      const before = base.content ?? Buffer.alloc(0);
      const binary = isBinary(before) || (now ? isBinary(now) : false);
      const rel = displayPath(entry.s.workspace, abs);
      if (now && base.existed && before.equals(now)) continue; // reverted back to the original
      if (!now && !base.existed) continue;
      out.push({
        path: rel,
        absPath: abs,
        before: binary ? '' : before.toString('utf8'),
        after: binary || !now ? '' : now.toString('utf8'),
        existedBefore: base.existed,
        existsNow: now !== undefined,
        binary,
        reviewed: entry.reviewed.has(rel),
      });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  async revertFile(sessionId: string, absPath: string): Promise<void> {
    const entry = await this.load(sessionId);
    const cp = entry.s.agent.checkpoints;
    if (!cp) throw new Error('No checkpoints for this session.');
    if (entry.s.agent.isRunning) throw new Error('Stop the agent before reverting files.');
    const ok = await cp.restoreFile(
      entry.s.agent.turns().map((t) => t.turnId),
      absPath,
    );
    if (!ok) throw new Error('This file has no checkpoint in this session.');
  }

  async gitState(sessionId: string): Promise<GitState> {
    const entry = await this.load(sessionId);
    const info = await gitInfo(entry.s.workspace.root);
    const suggestedBranch = branchNameFrom(entry.s.session.title);
    if (!info) return { repo: false, changed: [], suggestedBranch };
    const files = (await this.changedFiles(sessionId)).map((f) => f.absPath);
    const changed = new Set(await changedPaths(info.root, files));
    return {
      repo: true,
      branch: info.branch,
      changed: files.filter((f) =>
        changed.has(path.relative(info.root, f).split(path.sep).join('/')),
      ),
      suggestedBranch,
    };
  }

  async draftCommitMessage(sessionId: string, absPaths: string[]): Promise<string> {
    const entry = await this.load(sessionId);
    const info = await gitInfo(entry.s.workspace.root);
    if (!info) throw new Error('This project is not a git repository.');
    const [diff, subjects] = await Promise.all([
      diffFor(info.root, await this.sessionFiles(sessionId, absPaths)),
      recentSubjects(info.root),
    ]);
    if (!diff.trim()) throw new Error('There are no changes to describe.');
    const prompt = `${subjects.length ? `Recent commit subjects in this repository:\n${subjects.join('\n')}\n\n` : ''}Diff to describe:\n${diff}`;
    const text = await entry.s.agent.complete(COMMIT_MESSAGE_INSTRUCTIONS, prompt);
    return text.replace(/^```[a-z]*\n?|\n?```$/g, '').trim();
  }

  async commit(
    sessionId: string,
    input: { absPaths: string[]; message: string; branch?: string | undefined },
  ): Promise<{ hash: string; branch: string | undefined }> {
    const entry = await this.load(sessionId);
    if (entry.s.agent.isRunning) throw new Error('Wait for the agent to finish before committing.');
    const info = await gitInfo(entry.s.workspace.root);
    if (!info) throw new Error('This project is not a git repository.');
    const files = await this.sessionFiles(sessionId, input.absPaths);
    if (input.branch && input.branch !== info.branch) await createBranch(info.root, input.branch);
    const hash = await commitFiles(info.root, files, input.message);
    logger.info(`committed ${hash} (${String(files.length)} files) in ${info.root}`);
    return { hash, branch: input.branch ?? info.branch };
  }

  /** Keeps only paths this session changed, so a commit can't reach unrelated files. */
  private async sessionFiles(sessionId: string, absPaths: string[]): Promise<string[]> {
    const own = new Set((await this.changedFiles(sessionId)).map((f) => f.absPath));
    const files = absPaths.filter((p) => own.has(p));
    if (!files.length) throw new Error('Select at least one file changed in this session.');
    return files;
  }

  async acceptFile(sessionId: string, absPath: string): Promise<void> {
    const entry = await this.load(sessionId);
    entry.reviewed.add(displayPath(entry.s.workspace, absPath));
  }

  async disposeAll(): Promise<void> {
    for (const p of this.pending.values()) p.resolve('deny');
    await Promise.all(
      [...this.live.values()].map(async (e) => {
        e.abort?.abort();
        await e.s.dispose();
      }),
    );
    this.live.clear();
  }
}
