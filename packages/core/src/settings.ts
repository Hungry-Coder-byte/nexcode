import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import {
  GLOBAL_CONFIG_DIRNAME,
  PermissionModeSchema,
  PROJECT_CONFIG_DIRNAME,
  ProviderIdSchema,
} from '@nexcode/shared';
import { z } from 'zod';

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
  const { permissions: pp, mcpServers: pm, providers: _pp, ...rest } = project;
  return SettingsSchema.parse({
    ...g,
    ...rest,
    providers,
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
  });
}

export interface LoadSettingsOptions {
  workspaceRoot?: string | undefined;
  home?: string | undefined;
}

export async function loadSettings(opts: LoadSettingsOptions = {}): Promise<Settings> {
  const global = await readSettingsFile(globalSettingsPath(opts.home));
  const project = opts.workspaceRoot
    ? await readSettingsFile(projectSettingsPath(opts.workspaceRoot))
    : {};
  return mergeSettings(global, project);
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
