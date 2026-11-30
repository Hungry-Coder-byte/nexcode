import { createInterface } from 'node:readline/promises';
import chalk from 'chalk';
import { conversationCost, formatUsd, modelKey } from '@nexcode/shared';
import { createAgentSession, type PermissionRequest } from '@nexcode/core';
import type { PermissionDecision, PermissionMode, Session } from '@nexcode/shared';
import { cliEnv, loadCliSettings, resolveSelection } from './env.js';
import { colorizeDiff, formatTokens, oneLine } from './render.js';

export interface OneShotOptions {
  prompt: string;
  cwd: string;
  provider?: string | undefined;
  model?: string | undefined;
  mode?: PermissionMode | undefined;
  resume?: string | undefined;
  json?: boolean | undefined;
  worktree?: Session['worktree'];
}

async function askOnTty(req: PermissionRequest): Promise<PermissionDecision> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const warn = req.dangerous ? chalk.red(` ⚠ ${req.dangerous}`) : '';
    const answer = await rl.question(
      `${chalk.yellow('?')} Allow ${chalk.bold(req.description)}${warn} ${chalk.dim('[y]es / [a]lways / [N]o: ')}`,
    );
    const a = answer.trim().toLowerCase();
    if (a === 'a' || a === 'always') return 'allow_always';
    if (a === 'y' || a === 'yes') return 'allow_once';
    return 'deny';
  } finally {
    rl.close();
  }
}

/**
 * Runs a single task non-interactively. Streams the answer to stdout and progress to stderr.
 * Returns the process exit code: 0 on success, 1 on failure.
 */
export async function runOneShot(opts: OneShotOptions): Promise<number> {
  const env = cliEnv();
  const settings = await loadCliSettings(env, opts.cwd, opts.worktree);
  const selection = await resolveSelection(env, settings, opts);
  if (!selection) {
    process.stderr.write(
      `${chalk.red('No provider configured.')} Run ${chalk.bold('nexcode')} to set one up, or pass --provider/--model.\n`,
    );
    return 1;
  }
  const interactive = process.stdin.isTTY && !opts.json;
  const session = await createAgentSession({
    workspaceRoot: opts.cwd,
    dataDir: env.dataDir,
    providerId: selection.provider.id,
    modelId: selection.modelId,
    secrets: env.secrets,
    settings,
    sessionId: opts.resume,
    worktree: opts.worktree,
    permissionMode: opts.mode,
    home: env.home,
    requestPermission: async (req) => {
      if (interactive) return askOnTty(req);
      process.stderr.write(
        `${chalk.yellow('denied')} ${req.description} — non-interactive run; use --mode auto-edit|full-auto or an allow rule.\n`,
      );
      return 'deny';
    },
  });

  if (session.ignoredProjectKeys.length) {
    process.stderr.write(
      `${chalk.yellow('warning')} .nexcode/settings.json sets ${session.ignoredProjectKeys.join(', ')}; ignored until you run "nexcode trust" in this folder.\n`,
    );
  }
  const ac = new AbortController();
  const onSigint = (): void => ac.abort();
  process.once('SIGINT', onSigint);
  const err = (s: string): boolean => process.stderr.write(s);
  let exit = 1;
  let wroteText = false;
  try {
    for await (const e of session.agent.run(opts.prompt, ac.signal)) {
      if (opts.json) {
        if (e.type !== 'text_delta' && e.type !== 'tool_call_delta' && e.type !== 'reasoning_delta')
          process.stdout.write(JSON.stringify(e) + '\n');
      }
      switch (e.type) {
        case 'text_delta':
          if (!opts.json) process.stdout.write(e.text);
          wroteText = true;
          break;
        case 'tool_call':
          if (!opts.json) {
            if (wroteText) process.stdout.write('\n');
            wroteText = false;
            err(`${chalk.cyan('●')} ${oneLine(e.description)}\n`);
          }
          break;
        case 'tool_result':
          if (!opts.json) {
            const mark = e.isError ? chalk.red('✗') : chalk.green('✓');
            err(`  ${mark} ${e.toolName} ${chalk.dim(`${String(e.durationMs)}ms`)}\n`);
            if (e.display?.kind === 'diff') err(colorizeDiff(e.display.diff, 40) + '\n');
            else if (e.isError) err(chalk.red(`    ${oneLine(e.content, 300)}\n`));
          }
          break;
        case 'error':
          err(`${chalk.red('error')} ${e.message}\n`);
          break;
        case 'done':
          exit = e.reason === 'completed' ? 0 : 1;
          if (!opts.json) {
            if (wroteText) process.stdout.write('\n');
            const u = session.agent.totalUsage;
            err(
              chalk.dim(
                `\n${e.reason} · ${selection.provider.displayName} ${selection.modelId} · ${formatTokens(u.inputTokens + u.cacheReadTokens)} in / ${formatTokens(u.outputTokens)} out · ${costLabel(session.agent.messages, modelKey(selection.provider.id, selection.modelId), settings.pricing)} · session ${session.session.id}\n`,
              ),
            );
          }
          break;
        default:
          break;
      }
    }
  } finally {
    process.off('SIGINT', onSigint);
    await session.dispose();
  }
  return exit;
}

function costLabel(
  messages: Parameters<typeof conversationCost>[0],
  model: string,
  pricing: Parameters<typeof conversationCost>[2],
): string {
  const c = conversationCost(messages, model, pricing);
  return c.unpriced.length && c.usd === 0 ? 'cost unknown' : `≈ ${formatUsd(c.usd)}`;
}
