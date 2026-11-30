import { spawn } from 'node:child_process';
import { z } from 'zod';
import { truncateMiddle } from '@nexcode/shared';

/** One hook: a shell command run on an agent event. */
export const HookSchema = z.object({
  /**
   * For tool events: which tools it applies to, as names or `*` patterns separated by `|`
   * (e.g. "write_file|edit_file", "mcp__*"). Omitted: every tool.
   */
  matcher: z.string().optional(),
  /** Shell command, run in the workspace root with the event as JSON on stdin. */
  command: z.string().min(1),
  timeoutMs: z.number().int().positive().max(600_000).optional(),
});
export type Hook = z.infer<typeof HookSchema>;

export const HooksSchema = z
  .object({
    /** Before a tool runs. Exit code 2 blocks it; stderr is the reason given to the model. */
    PreToolUse: z.array(HookSchema).default([]),
    /** After a tool runs. Exit code 2 sends stderr to the model as feedback on the result. */
    PostToolUse: z.array(HookSchema).default([]),
    /** Before a message is sent. Exit 2 blocks it; stdout is added to the message as context. */
    UserPromptSubmit: z.array(HookSchema).default([]),
    /** When the agent is about to finish. Exit 2 sends stderr back and the agent continues. */
    Stop: z.array(HookSchema).default([]),
  })
  .default({ PreToolUse: [], PostToolUse: [], UserPromptSubmit: [], Stop: [] });
export type Hooks = z.infer<typeof HooksSchema>;
export type HookEvent = keyof Hooks;

const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_OUTPUT = 8_000;

export interface HookOutcome {
  /** True when a hook exited with code 2. */
  blocked: boolean;
  /** stderr of blocking hooks (the reason / feedback for the model). */
  feedback: string;
  /** stdout of hooks that succeeded (UserPromptSubmit adds it as context). */
  output: string;
  /** Problems running hooks (other non-zero exits, timeouts), for logs and the user. */
  warnings: string[];
}

function matches(matcher: string | undefined, tool: string | undefined): boolean {
  if (!matcher || matcher === '*' || tool === undefined) return true;
  return matcher
    .split('|')
    .map((m) => m.trim())
    .filter(Boolean)
    .some((m) =>
      new RegExp(`^${m.replace(/[.+?^${}()[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(tool),
    );
}

function runHook(
  hook: Hook,
  cwd: string,
  payload: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(hook.command, {
      cwd,
      shell: true,
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      // Own process group, so a timeout kills the command and not just the shell around it.
      detached: process.platform !== 'win32',
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let done = false;
    const kill = (): void => {
      if (child.pid === undefined || child.exitCode !== null) return;
      if (process.platform === 'win32')
        spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }).on(
          'error',
          () => undefined,
        );
      else
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, hook.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    signal.addEventListener('abort', kill, { once: true });
    child.stdout.on('data', (b: Buffer) => (stdout += b.toString('utf8')));
    child.stderr.on('data', (b: Buffer) => (stderr += b.toString('utf8')));
    child.on('error', (err) => {
      stderr += err.message;
    });
    const finish = (code: number | null): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', kill);
      resolve({ code, stdout, stderr, timedOut });
    };
    child.on('close', (code) => finish(code));
    // A background child may keep the pipes open after the shell exits; don't wait for it.
    child.on('exit', (code) => setTimeout(() => finish(code), 300).unref());
    child.stdin.on('error', () => undefined);
    child.stdin.end(payload);
  });
}

/**
 * Runs the hooks for `event` (filtered by `tool` for tool events), one after another, stopping
 * at the first that blocks. Exit 0 continues, exit 2 blocks, anything else is a warning.
 */
export async function runHooks(
  hooks: Hooks | undefined,
  event: HookEvent,
  ctx: { cwd: string; sessionId?: string | undefined; tool?: string | undefined; data: object },
  signal: AbortSignal = new AbortController().signal,
): Promise<HookOutcome> {
  const outcome: HookOutcome = { blocked: false, feedback: '', output: '', warnings: [] };
  const list = (hooks?.[event] ?? []).filter((h) => matches(h.matcher, ctx.tool));
  if (!list.length) return outcome;
  const payload = JSON.stringify({
    event,
    cwd: ctx.cwd,
    sessionId: ctx.sessionId,
    ...(ctx.tool ? { tool: ctx.tool } : {}),
    ...ctx.data,
  });
  const env = {
    NEXCODE_EVENT: event,
    NEXCODE_PROJECT_DIR: ctx.cwd,
    ...(ctx.tool ? { NEXCODE_TOOL: ctx.tool } : {}),
    ...(ctx.sessionId ? { NEXCODE_SESSION_ID: ctx.sessionId } : {}),
  };
  for (const hook of list) {
    if (signal.aborted) break;
    const r = await runHook(hook, ctx.cwd, payload, env, signal);
    if (r.timedOut) {
      outcome.warnings.push(`${event} hook timed out: ${hook.command}`);
      continue;
    }
    if (r.code === 2) {
      outcome.blocked = true;
      outcome.feedback = truncateMiddle(
        r.stderr.trim() || r.stdout.trim() || `Blocked by hook: ${hook.command}`,
        MAX_OUTPUT,
      );
      break;
    }
    if (r.code !== 0) {
      outcome.warnings.push(
        `${event} hook failed (exit ${String(r.code)}): ${hook.command}${r.stderr.trim() ? ` — ${truncateMiddle(r.stderr.trim(), 300)}` : ''}`,
      );
      continue;
    }
    if (r.stdout.trim()) outcome.output += `${r.stdout.trim()}\n`;
  }
  outcome.output = truncateMiddle(outcome.output.trim(), MAX_OUTPUT);
  return outcome;
}
