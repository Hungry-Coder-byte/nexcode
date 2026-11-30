import path from 'node:path';
import chalk from 'chalk';
import { Command, InvalidArgumentError } from 'commander';
import { render } from 'ink';
import { createElement } from 'react';
import {
  createWorktree,
  globalSettingsPath,
  maskSecret,
  projectSettingsPath,
  readSettingsFile,
  SessionStore,
  trustProject,
  updateSettingsFile,
} from '@nexcode/core';
import { getProvider, listProviders } from '@nexcode/providers';
import { PermissionModeSchema, type PermissionMode, type Session } from '@nexcode/shared';
import { cliEnv, cliVersion, loadCliSettings, parseProviderId, resolveSelection } from './env.js';
import { initDiagnostics } from './diagnostics.js';
import { runOneShot } from './oneshot.js';
import { App } from './tui/App.js';
import { ErrorBoundary } from './tui/ErrorBoundary.js';

function parseMode(value: string): PermissionMode {
  const r = PermissionModeSchema.safeParse(value);
  if (!r.success)
    throw new InvalidArgumentError(`Expected one of: ${PermissionModeSchema.options.join(', ')}`);
  return r.data;
}

/** Parses a CLI value into JSON when possible ("true", "50", '["a"]'), else keeps the string. */
function parseValue(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

function setPath(
  obj: Record<string, unknown>,
  keyPath: string,
  value: unknown,
): Record<string, unknown> {
  const keys = keyPath.split('.');
  const root: Record<string, unknown> = { ...obj };
  let cur = root;
  keys.forEach((k, i) => {
    if (i === keys.length - 1) {
      if (value === undefined) Reflect.deleteProperty(cur, k);
      else cur[k] = value;
    } else {
      const next = cur[k];
      cur[k] = next && typeof next === 'object' ? { ...(next as Record<string, unknown>) } : {};
      cur = cur[k] as Record<string, unknown>;
    }
  });
  return root;
}

function getPath(obj: unknown, keyPath: string): unknown {
  return keyPath
    .split('.')
    .reduce<unknown>(
      (o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined),
      obj,
    );
}

const program = new Command()
  .name('nexcode')
  .description('Nexcode — a multi-provider AI coding agent')
  .version(cliVersion(), '-v, --version')
  .option('-p, --print <task>', 'run a single task non-interactively and exit')
  .option(
    '--provider <id>',
    'provider to use (anthropic, openai, gemini, ollama, openai-compatible)',
  )
  .option('-m, --model <id>', 'model to use')
  .option('--mode <mode>', 'permission mode: plan, ask, auto-edit, full-auto', parseMode)
  .option('-r, --resume <sessionId>', 'resume a previous session')
  .option('-C, --cwd <dir>', 'workspace folder (defaults to the current directory)')
  .option(
    '-w, --worktree [name]',
    'work in a new git worktree on its own branch (named after <name>), leaving your checkout untouched',
  )
  .option('--json', 'with -p: print agent events as JSON lines')
  .action(
    async (opts: {
      print?: string;
      provider?: string;
      model?: string;
      mode?: PermissionMode;
      resume?: string;
      cwd?: string;
      json?: boolean;
      worktree?: string | boolean;
    }) => {
      let cwd = path.resolve(opts.cwd ?? process.cwd());
      let worktree: Session['worktree'];
      if (opts.resume) {
        const meta = await new SessionStore(cliEnv().dataDir).get(opts.resume);
        if (meta?.worktree) {
          cwd = meta.cwd;
          worktree = meta.worktree;
        }
      } else if (opts.worktree) {
        const wt = await createWorktree(
          cwd,
          cliEnv().dataDir,
          typeof opts.worktree === 'string' ? opts.worktree : (opts.print ?? 'session'),
        );
        process.stderr.write(
          `Working in a worktree on ${wt.branch}: ${wt.path}\nMerge it later with: git merge ${wt.branch}\n`,
        );
        worktree = { parent: cwd, branch: wt.branch };
        cwd = wt.path;
      }
      if (opts.print !== undefined) {
        process.exitCode = await runOneShot({
          prompt: opts.print,
          cwd,
          provider: opts.provider,
          model: opts.model,
          mode: opts.mode,
          resume: opts.resume,
          json: opts.json,
          worktree,
        });
        return;
      }
      if (!process.stdin.isTTY) {
        process.stderr.write(
          'The interactive UI needs a terminal. Use nexcode -p "task" for non-interactive runs.\n',
        );
        process.exitCode = 1;
        return;
      }
      const env = cliEnv();
      const settings = await loadCliSettings(env, cwd, worktree);
      let initial: { providerId: ReturnType<typeof parseProviderId>; modelId: string } | undefined;
      if (opts.resume) {
        const s = await new SessionStore(env.dataDir).get(opts.resume);
        if (!s) throw new Error(`Session not found: ${opts.resume}`);
        initial = { providerId: s.providerId, modelId: s.modelId };
      } else if (settings.defaultProvider || opts.provider) {
        const sel = await resolveSelection(env, settings, opts);
        if (sel) initial = { providerId: sel.provider.id, modelId: sel.modelId };
      }
      initDiagnostics(env.dataDir);
      const app = render(
        createElement(
          ErrorBoundary,
          null,
          createElement(App, {
            env,
            cwd,
            initial,
            resumeId: opts.resume,
            mode: opts.mode,
            worktree,
          }),
        ),
        { exitOnCtrlC: false },
      );
      await app.waitUntilExit();
    },
  );

const config = program.command('config').description('view and change settings');

config
  .command('list')
  .description('show the merged settings for the current folder')
  .option('-C, --cwd <dir>', 'workspace folder')
  .action(async (o: { cwd?: string }) => {
    const env = cliEnv();
    const settings = await loadCliSettings(env, path.resolve(o.cwd ?? process.cwd()));
    process.stdout.write(JSON.stringify(settings, null, 2) + '\n');
  });

config
  .command('get <key>')
  .description('print a setting (dot path, e.g. permissions.mode)')
  .option('-C, --cwd <dir>', 'workspace folder')
  .action(async (key: string, o: { cwd?: string }) => {
    const env = cliEnv();
    const settings = await loadCliSettings(env, path.resolve(o.cwd ?? process.cwd()));
    const value = getPath(settings, key);
    process.stdout.write(
      (value === undefined
        ? ''
        : typeof value === 'string'
          ? value
          : JSON.stringify(value, null, 2)) + '\n',
    );
  });

config
  .command('set <key> <value>')
  .description('set a setting (global by default; --project for .nexcode/settings.json)')
  .option('--project', 'write to the project settings file')
  .option('-C, --cwd <dir>', 'workspace folder')
  .action(async (key: string, value: string, o: { project?: boolean; cwd?: string }) => {
    if (/apikey|api_key|secret|token/i.test(key)) {
      throw new Error('API keys are stored in the OS keychain. Use "nexcode login <provider>".');
    }
    const env = cliEnv();
    const file = o.project
      ? projectSettingsPath(path.resolve(o.cwd ?? process.cwd()))
      : globalSettingsPath(env.home);
    await updateSettingsFile(file, (s) => setPath(s, key, parseValue(value)));
    process.stdout.write(`${chalk.green('✓')} ${key} = ${value} ${chalk.dim(`(${file})`)}\n`);
  });

config
  .command('unset <key>')
  .description('remove a setting')
  .option('--project', 'write to the project settings file')
  .option('-C, --cwd <dir>', 'workspace folder')
  .action(async (key: string, o: { project?: boolean; cwd?: string }) => {
    const env = cliEnv();
    const file = o.project
      ? projectSettingsPath(path.resolve(o.cwd ?? process.cwd()))
      : globalSettingsPath(env.home);
    await updateSettingsFile(file, (s) => setPath(s, key, undefined));
    process.stdout.write(`${chalk.green('✓')} removed ${key}\n`);
  });

config
  .command('path')
  .description('print settings and data locations')
  .action(async () => {
    const env = cliEnv();
    process.stdout.write(
      `global settings: ${globalSettingsPath(env.home)}\nproject settings: ${projectSettingsPath(process.cwd())}\ndata (sessions): ${env.dataDir}\n`,
    );
    const g = await readSettingsFile(globalSettingsPath(env.home)).catch(() => ({}));
    if (!Object.keys(g).length)
      process.stdout.write(chalk.dim('(no global settings yet — run nexcode to set up)\n'));
  });

program
  .command('login <provider>')
  .description('store an API key for a provider in the OS keychain (validated live)')
  .action(async (id: string) => {
    const providerId = parseProviderId(id);
    const provider = getProvider(providerId);
    const { createInterface } = await import('node:readline/promises');
    const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: true });
    const key = (await rl.question(`API key for ${provider.displayName}: `)).trim();
    rl.close();
    const env = cliEnv();
    const settings = await loadCliSettings(env, process.cwd());
    const result = await provider.validate({
      apiKey: key,
      baseUrl: settings.providers[providerId]?.baseUrl,
    });
    if (!result.ok) throw new Error(`Validation failed: ${result.error ?? 'unknown error'}`);
    await env.secrets.set(providerId, key);
    process.stdout.write(
      `${chalk.green('✓')} Saved ${maskSecret(key)} for ${provider.displayName} in the OS keychain.\n`,
    );
  });

program
  .command('logout <provider>')
  .description('remove a stored API key')
  .action(async (id: string) => {
    const providerId = parseProviderId(id);
    await cliEnv().secrets.delete(providerId);
    process.stdout.write(
      `${chalk.green('✓')} Removed the ${getProvider(providerId).displayName} key.\n`,
    );
  });

program
  .command('trust [dir]')
  .description(
    'trust a project so its .nexcode/settings.json may grant permissions, MCP servers and provider endpoints',
  )
  .action(async (dir?: string) => {
    const root = path.resolve(dir ?? process.cwd());
    await trustProject(root, cliEnv().home);
    process.stdout.write(`${chalk.green('✓')} Trusted ${root}\n`);
  });

program
  .command('providers')
  .description('list providers')
  .action(async () => {
    const env = cliEnv();
    for (const p of listProviders()) {
      const key =
        p.status === 'available' && p.metadata.requiresApiKey
          ? (await env.secrets.get(p.id).catch(() => undefined))
            ? chalk.green('key stored')
            : chalk.yellow('no key')
          : '';
      process.stdout.write(
        `${p.status === 'available' ? chalk.green('●') : chalk.dim('○')} ${p.id.padEnd(18)} ${p.displayName.padEnd(20)} ${p.status === 'available' ? key : chalk.dim('coming soon')}\n`,
      );
    }
  });

program
  .command('sessions')
  .description('list sessions for the current folder')
  .option('-a, --all', 'list sessions from every folder')
  .option('--export <id>', 'print a session as Markdown')
  .action(async (o: { all?: boolean; export?: string }) => {
    const store = new SessionStore(cliEnv().dataDir);
    if (o.export) {
      process.stdout.write((await store.exportMarkdown(o.export)) + '\n');
      return;
    }
    const sessions = await store.list(o.all ? {} : { cwd: path.resolve(process.cwd()) });
    if (!sessions.length) process.stdout.write(chalk.dim('No sessions.\n'));
    for (const s of sessions) {
      process.stdout.write(
        `${chalk.bold(s.id)}  ${s.title}  ${chalk.dim(`${new Date(s.updatedAt).toLocaleString()} · ${String(s.messageCount)} msgs · ${s.modelId}`)}\n`,
      );
    }
  });

program.parseAsync(process.argv).catch((err: unknown) => {
  process.stderr.write(
    `${chalk.red('error')} ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exitCode = 1;
});
