import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import {
  GLOBAL_CONFIG_DIRNAME,
  ModelPriceSchema,
  PermissionModeSchema,
  PROJECT_CONFIG_DIRNAME,
  ProviderIdSchema,
} from '@nexcode/shared';
import { z } from 'zod';
import { CheckSpecSchema } from './checks.js';
import { HooksSchema } from './hooks.js';

export const McpServerSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('stdio'),
    command: z.string().min(1),
    args: z.array(z.string()).default([]),
    env: z.record(z.string(), z.string()).default({}),
    cwd: z.string().optional(),
    enabled: z.boolean().default(true),
  }),
  z.object({
    type: z.literal('http'),
    url: z.url(),
    headers: z.record(z.string(), z.string()).default({}),
    enabled: z.boolean().default(true),
  }),
]);
export type McpServerConfig = z.infer<typeof McpServerSchema>;

/** Non-secret provider settings. API keys live in the OS keychain only. */
export const ProviderSettingsSchema = z.object({
  baseUrl: z.string().optional(),
  contextLength: z.number().int().positive().optional(),
  enabled: z.boolean().default(true),
});
export type ProviderSettings = z.infer<typeof ProviderSettingsSchema>;

export const SettingsSchema = z.object({
  defaultProvider: ProviderIdSchema.optional(),
  defaultModel: z.string().optional(),
  providers: z.partialRecord(ProviderIdSchema, ProviderSettingsSchema).default({}),
  permissions: z
    .object({
      mode: PermissionModeSchema.default('ask'),
      /** Rules like `shell(npm test)`, `shell(git status*)`, `write_file(src/**)`, `web_fetch`. */
      allow: z.array(z.string()).default([]),
      deny: z.array(z.string()).default([]),
      /** Extra directories (absolute) the agent may access outside the workspace root. */
      additionalDirectories: z.array(z.string()).default([]),
    })
    .default({ mode: 'ask', allow: [], deny: [], additionalDirectories: [] }),
  mcpServers: z.record(z.string(), McpServerSchema).default({}),
  maxTurns: z.number().int().positive().max(500).default(50),
  /** Shell command timeout default (ms). */
  shellTimeoutMs: z.number().int().positive().default(120_000),
  theme: z.enum(['light', 'dark', 'system']).default('system'),
  /** Telemetry is off by default and Nexcode ships no telemetry endpoint. */
  telemetry: z.boolean().default(false),
  shortcuts: z.record(z.string(), z.string()).default({}),
  /**
   * Model prices (USD per 1M tokens) keyed `provider/model`, e.g. `openai-compatible/llama-3.3`
   * or a `*` pattern such as `openai/gpt-5*`. Overrides and extends the built-in table.
   */
  pricing: z.record(z.string(), ModelPriceSchema).default({}),
  /**
   * Project checks (type checker, linters) run on files after the agent edits them, with the
   * results fed back to the model. `commands` replaces the auto-detected checks (tsc, eslint,
   * ruff, go vet); running them asks for permission like any command.
   */
  checks: z
    .object({
      enabled: z.boolean().default(true),
      commands: z.array(CheckSpecSchema).default([]),
    })
    .default({ enabled: true, commands: [] }),
  /**
   * Shell commands run on agent events (PreToolUse, PostToolUse, UserPromptSubmit, Stop); see
   * the hooks docs. Project hooks only run in trusted projects.
   */
  hooks: HooksSchema,
  /** Desktop app: whether the projects/sessions sidebar is collapsed. */
  sidebarCollapsed: z.boolean().default(false),
  /**
   * Absolute project roots whose `.nexcode/settings.json` may *elevate* permissions (allow rules,
   * mode, extra directories, MCP servers, provider endpoints). Only honored from global settings.
   */
  trustedProjects: z.array(z.string()).default([]),
});
export type Settings = z.infer<typeof SettingsSchema>;
export type SettingsInput = z.input<typeof SettingsSchema>;

export function defaultSettings(): Settings {
  return SettingsSchema.parse({});
}

export function globalConfigDir(home: string = homedir()): string {
  return path.join(home, GLOBAL_CONFIG_DIRNAME);
}

export function globalSettingsPath(home?: string): string {
  return path.join(globalConfigDir(home), 'settings.json');
}

export function projectSettingsPath(workspaceRoot: string): string {
  return path.join(workspaceRoot, PROJECT_CONFIG_DIRNAME, 'settings.json');
}

export class SettingsError extends Error {
  constructor(
    readonly file: string,
    message: string,
  ) {
    super(`Invalid settings in ${file}: ${message}`);
    this.name = 'SettingsError';
  }
}

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as unknown;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    if (err instanceof SyntaxError) throw new SettingsError(file, err.message);
    throw err;
  }
}

/** Reads one settings file as a partial object (validated, without defaults applied). */
export async function readSettingsFile(file: string): Promise<SettingsInput> {
  const raw = await readJson(file);
  if (raw === undefined) return {};
  const parsed = SettingsSchema.partial().safeParse(raw);
  if (!parsed.success) throw new SettingsError(file, z.prettifyError(parsed.error));
  return raw as SettingsInput;
}

const uniq = (xs: string[]): string[] => [...new Set(xs)];

/**
 * Merges global and project settings. Project values override global ones; permission rule
 * lists and MCP servers are combined (project wins on name clashes).
 */
export function mergeSettings(global: SettingsInput, project: SettingsInput): Settings {
  const g = SettingsSchema.parse(global);
  // Validate the project layer, but merge its *raw* values: zod applies defaults even on
  // partial schemas, which would otherwise override global values.
  SettingsSchema.partial().parse(project);
  const providers: Settings['providers'] = { ...g.providers };
  for (const [id, cfg] of Object.entries(project.providers ?? {})) {
    const key = id as keyof Settings['providers'];
    providers[key] = ProviderSettingsSchema.parse({ ...providers[key], ...cfg });
  }
  const {
    permissions: pp,
    mcpServers: pm,
    providers: _pp,
    checks: pc,
    hooks: ph,
    ...rest
  } = project;
  return SettingsSchema.parse({
    ...g,
    ...rest,
    providers,
    // Global hooks run first, then (trusted) project hooks.
    hooks: {
      PreToolUse: [...g.hooks.PreToolUse, ...(ph?.PreToolUse ?? [])],
      PostToolUse: [...g.hooks.PostToolUse, ...(ph?.PostToolUse ?? [])],
      UserPromptSubmit: [...g.hooks.UserPromptSubmit, ...(ph?.UserPromptSubmit ?? [])],
      Stop: [...g.hooks.Stop, ...(ph?.Stop ?? [])],
    },
    checks: {
      enabled: pc?.enabled ?? g.checks.enabled,
      commands: pc?.commands?.length ? pc.commands : g.checks.commands,
    },
    permissions: {
      mode: pp?.mode ?? g.permissions.mode,
      allow: uniq([...g.permissions.allow, ...(pp?.allow ?? [])]),
      deny: uniq([...g.permissions.deny, ...(pp?.deny ?? [])]),
      additionalDirectories: uniq([
        ...g.permissions.additionalDirectories,
        ...(pp?.additionalDirectories ?? []),
      ]),
    },
    mcpServers: { ...g.mcpServers, ...(pm ?? {}) },
    trustedProjects: g.trustedProjects,
  });
}

export interface LoadSettingsOptions {
  workspaceRoot?: string | undefined;
  home?: string | undefined;
  /** Folder whose trust applies, when it differs from the workspace (a worktree's project). */
  trustRoot?: string | undefined;
}

/** Project-level keys that could grant capabilities and therefore require trust. */
export function elevatedProjectKeys(project: SettingsInput): string[] {
  const keys: string[] = [];
  if (project.permissions?.allow?.length) keys.push('permissions.allow');
  if (project.permissions?.mode && project.permissions.mode !== 'ask')
    keys.push('permissions.mode');
  if (project.permissions?.additionalDirectories?.length)
    keys.push('permissions.additionalDirectories');
  if (project.mcpServers && Object.keys(project.mcpServers).length) keys.push('mcpServers');
  if (project.providers && Object.keys(project.providers).length) keys.push('providers');
  if (project.trustedProjects?.length) keys.push('trustedProjects');
  if (project.checks?.commands?.length) keys.push('checks.commands');
  if (project.hooks && Object.values(project.hooks).some((h) => h.length)) keys.push('hooks');
  return keys;
}

/** Removes capability-granting keys from untrusted project settings (deny rules always apply). */
export function restrictUntrustedProject(project: SettingsInput): SettingsInput {
  const {
    mcpServers: _m,
    providers: _p,
    trustedProjects: _t,
    permissions,
    checks,
    hooks: _h,
    ...rest
  } = project;
  return {
    ...rest,
    // Custom check commands run project-defined shell commands; only `enabled` is honored.
    ...(checks?.enabled !== undefined ? { checks: { enabled: checks.enabled } } : {}),
    ...(permissions?.deny ? { permissions: { deny: permissions.deny } } : {}),
  };
}

export interface LoadedSettings {
  settings: Settings;
  /** Whether the project is listed in the global `trustedProjects`. */
  trusted: boolean;
  /** Project settings that were ignored because the project is not trusted. */
  ignoredProjectKeys: string[];
}

export async function loadSettingsDetailed(
  opts: LoadSettingsOptions = {},
): Promise<LoadedSettings> {
  const global = await readSettingsFile(globalSettingsPath(opts.home));
  if (!opts.workspaceRoot)
    return { settings: mergeSettings(global, {}), trusted: false, ignoredProjectKeys: [] };
  const project = await readSettingsFile(projectSettingsPath(opts.workspaceRoot));
  const root = path.resolve(opts.trustRoot ?? opts.workspaceRoot);
  const trusted = (global.trustedProjects ?? []).map((p) => path.resolve(p)).includes(root);
  const ignoredProjectKeys = trusted ? [] : elevatedProjectKeys(project);
  return {
    settings: mergeSettings(
      global,
      trusted ? { ...project, trustedProjects: [] } : restrictUntrustedProject(project),
    ),
    trusted,
    ignoredProjectKeys,
  };
}

export async function loadSettings(opts: LoadSettingsOptions = {}): Promise<Settings> {
  return (await loadSettingsDetailed(opts)).settings;
}

/** Adds a project root to the global trusted list. */
export async function trustProject(workspaceRoot: string, home?: string): Promise<void> {
  const root = path.resolve(workspaceRoot);
  await updateSettingsFile(globalSettingsPath(home), (s) => ({
    ...s,
    trustedProjects: [...new Set([...(s.trustedProjects ?? []), root])],
  }));
}

async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${String(process.pid)}.${Date.now().toString(36)}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  await rename(tmp, file);
}

/** Applies `update` to a settings file (creating it if needed) and validates the result. */
export async function updateSettingsFile(
  file: string,
  update: (current: SettingsInput) => SettingsInput,
): Promise<SettingsInput> {
  const current = await readSettingsFile(file);
  const next = update(structuredClone(current));
  const check = SettingsSchema.partial().safeParse(next);
  if (!check.success) throw new SettingsError(file, z.prettifyError(check.error));
  await writeJsonAtomic(file, next);
  return next;
}
