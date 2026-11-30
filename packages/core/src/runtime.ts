import path from 'node:path';
import type { ModelInfo, PermissionDecision, ProviderId, Session } from '@nexcode/shared';
import { getProvider, type LLMProvider, type ProviderConfig } from '@nexcode/providers';
import { Agent } from './agent.js';
import { BrowserSession } from './browser.js';
import { detectChecks } from './checks.js';
import { buildSystemPrompt, gitStatus, readProjectInstructions } from './context.js';
import type { SecretStore } from './credentials.js';
import { McpManager } from './mcp.js';
import { PermissionPolicy, type PermissionRequest } from './permissions.js';
import { CheckpointManager, SessionStore } from './sessions.js';
import {
  elevatedProjectKeys,
  loadSettingsDetailed,
  projectSettingsPath,
  readSettingsFile,
  trustProject,
  updateSettingsFile,
  type Settings,
} from './settings.js';
import { builtinTools } from './tools/index.js';
import { ProcessManager } from './tools/process-manager.js';
import { createWorkspace, type Workspace } from './workspace.js';

/** Builds the runtime provider config from non-secret settings plus the keychain secret. */
export async function resolveProviderConfig(
  providerId: ProviderId,
  settings: Settings,
  secrets: SecretStore,
): Promise<ProviderConfig> {
  const provider = getProvider(providerId);
  const s = settings.providers[providerId];
  const apiKey =
    provider.metadata.requiresApiKey || providerId === 'openai-compatible'
      ? await secrets.get(providerId)
      : undefined;
  // Containers/CI can point at local servers via env; settings always win. (Deliberately no env
  // override for cloud providers' base URLs, which would silently redirect API keys.)
  const envBaseUrl =
    providerId === 'ollama'
      ? process.env.OLLAMA_BASE_URL
      : providerId === 'openai-compatible'
        ? process.env.OPENAI_COMPAT_BASE_URL
        : undefined;
  const baseUrl = s?.baseUrl ?? (envBaseUrl?.trim() || undefined);
  return {
    ...(apiKey ? { apiKey } : {}),
    ...(baseUrl ? { baseUrl } : {}),
    ...(s?.contextLength ? { contextLength: s.contextLength } : {}),
  };
}

/** Finds model metadata from the provider's live model list, with a conservative fallback. */
export async function resolveModel(
  provider: LLMProvider,
  config: ProviderConfig,
  modelId: string,
): Promise<ModelInfo> {
  const models = await provider.listModels(config).catch(() => [] as ModelInfo[]);
  const found = models.find((m) => m.id === modelId);
  if (found) return found;
  return {
    id: modelId,
    providerId: provider.id,
    contextWindow: 128_000,
    supportsTools: true,
    supportsVision: false,
    supportsStreaming: true,
  };
}

export interface AgentSessionOptions {
  workspaceRoot: string;
  /** Directory for sessions/checkpoints (e.g. ~/.nexcode or Electron userData). */
  dataDir: string;
  providerId: ProviderId;
  modelId: string;
  secrets: SecretStore;
  requestPermission: (req: PermissionRequest, signal: AbortSignal) => Promise<PermissionDecision>;
  /** Resume an existing session instead of creating one. */
  sessionId?: string | undefined;
  settings?: Settings;
  home?: string;
  /** Skip connecting to MCP servers (e.g. for one-shot runs that do not need them). */
  skipMcp?: boolean;
  /** Title for a new session (otherwise taken from the first message). */
  title?: string | undefined;
  /** For a session in its own git worktree: the project it belongs to and its branch. */
  worktree?: Session['worktree'];
  /** Overrides the permission mode from settings for this session. */
  permissionMode?: Settings['permissions']['mode'];
  store?: SessionStore;
}

export interface AgentSession {
  agent: Agent;
  /** Project settings ignored because the project is not trusted (shown to the user). */
  ignoredProjectKeys: string[];
  session: Session;
  settings: Settings;
  workspace: Workspace;
  store: SessionStore;
  mcp: McpManager;
  dispose(): Promise<void>;
}

/** Wires settings, workspace, permissions, tools, MCP, sessions and checkpoints into an Agent. */
export async function createAgentSession(opts: AgentSessionOptions): Promise<AgentSession> {
  const loaded = opts.settings
    ? { settings: opts.settings, trusted: true, ignoredProjectKeys: [] as string[] }
    : await loadSettingsDetailed({
        workspaceRoot: opts.workspaceRoot,
        home: opts.home,
        trustRoot: opts.worktree?.parent,
      });
  const settings = loaded.settings;
  const workspace = await createWorkspace(
    opts.workspaceRoot,
    settings.permissions.additionalDirectories,
  );
  const provider = getProvider(opts.providerId);
  const config = await resolveProviderConfig(opts.providerId, settings, opts.secrets);
  const model = await resolveModel(provider, config, opts.modelId);
  const store = opts.store ?? new SessionStore(opts.dataDir);

  let session: Session;
  let messages = undefined as Awaited<ReturnType<SessionStore['load']>>['messages'] | undefined;
  if (opts.sessionId) {
    const loaded = await store.load(opts.sessionId);
    session = loaded.session;
    messages = loaded.messages;
    if (session.providerId !== opts.providerId || session.modelId !== opts.modelId) {
      session = await store.update(session.id, {
        providerId: opts.providerId,
        modelId: opts.modelId,
      });
    }
  } else {
    session = await store.create({
      cwd: workspace.root,
      providerId: opts.providerId,
      modelId: model.id,
      ...(opts.worktree ? { worktree: opts.worktree } : {}),
      ...(opts.title ? { title: opts.title } : {}),
    });
  }

  const permissions = new PermissionPolicy({
    mode: opts.permissionMode ?? settings.permissions.mode,
    allow: settings.permissions.allow,
    deny: settings.permissions.deny,
    workspaceRoot: workspace.root,
    persistRule: async (rule) => {
      // Granting "always allow" in a project the user works in trusts it — unless its settings
      // already contain capability grants the user has not reviewed (e.g. from a cloned repo).
      const file = projectSettingsPath(workspace.root);
      const before = await readSettingsFile(file).catch(() => ({}));
      if (elevatedProjectKeys(before).length === 0) await trustProject(workspace.root, opts.home);
      await updateSettingsFile(projectSettingsPath(workspace.root), (s) => ({
        ...s,
        permissions: {
          ...s.permissions,
          allow: [...new Set([...(s.permissions?.allow ?? []), rule])],
        },
      }));
    },
  });

  const mcp = new McpManager();
  if (!opts.skipMcp && Object.keys(settings.mcpServers).length)
    await mcp.start(settings.mcpServers);

  const processes = new ProcessManager();
  const browser = new BrowserSession(path.join(opts.dataDir, 'screenshots'));
  const [git, instructions] = await Promise.all([
    gitStatus(workspace.root),
    readProjectInstructions(workspace.root),
  ]);
  const systemPrompt = buildSystemPrompt({
    cwd: workspace.root,
    shell: processes.shellName,
    gitStatus: git,
    instructions,
  });

  const checks = settings.checks.enabled
    ? settings.checks.commands.length
      ? settings.checks.commands
      : detectChecks(workspace.root)
    : [];

  const agent = new Agent({
    provider,
    providerConfig: config,
    model,
    workspace,
    systemPrompt,
    checks,
    hooks: settings.hooks,
    browser,
    permissions,
    requestPermission: opts.requestPermission,
    tools: [...builtinTools(), ...mcp.tools()],
    ...(messages ? { messages } : {}),
    store,
    session,
    checkpoints: new CheckpointManager(store.checkpointDir(session.id)),
    processes,
    maxTurns: settings.maxTurns,
    shellTimeoutMs: settings.shellTimeoutMs,
  });

  return {
    agent,
    ignoredProjectKeys: loaded.ignoredProjectKeys,
    get session() {
      return agent.session ?? session;
    },
    settings,
    workspace,
    store,
    mcp,
    async dispose() {
      processes.killAll();
      await browser.close();
      await mcp.stop();
    },
  };
}

export function defaultDataDir(home?: string): string {
  return path.join(home ?? process.env.HOME ?? process.env.USERPROFILE ?? '.', '.nexcode');
}
