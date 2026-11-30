import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

/**
 * Crash and exit diagnostics for the CLI. Every exit is recorded in
 * `<data dir>/logs/cli.log`; with NEXCODE_DEBUG=1 key events are logged too. Messages never
 * contain prompts or API keys.
 */
let logFile: string | undefined;
export const debugEnabled = process.env.NEXCODE_DEBUG === '1';

export function initDiagnostics(dataDir: string): void {
  logFile = path.join(dataDir, 'logs', 'cli.log');
  try {
    mkdirSync(path.dirname(logFile), { recursive: true });
  } catch {
    logFile = undefined;
  }
  log(
    `start pid=${String(process.pid)} node=${process.version} tty=${String(process.stdin.isTTY)}x${String(process.stdout.isTTY)} cols=${String(process.stdout.columns)} term=${process.env.TERM ?? ''} term_program=${process.env.TERM_PROGRAM ?? ''}`,
  );

  const crash = (kind: string, err: unknown): void => {
    const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
    log(`${kind}: ${detail}`);
    // Leave raw mode so the message is readable, then report where the log is.
    try {
      if (process.stdin.isTTY) process.stdin.setRawMode(false);
    } catch {
      // ignore
    }
    process.stderr.write(
      `\nnexcode crashed (${kind}): ${err instanceof Error ? err.message : String(err)}\n${logFile ? `Details: ${logFile}\n` : ''}`,
    );
    process.exit(1);
  };
  process.on('uncaughtException', (e) => crash('uncaughtException', e));
  process.on('unhandledRejection', (e) => crash('unhandledRejection', e));
  installSignalHandlers();
  process.stdin.on('end', () => log('stdin ended'));
  process.stdin.on('error', (e: Error) => log(`stdin error: ${e.message}`));
  process.stdout.on('error', (e: Error) => log(`stdout error: ${e.message}`));
  process.on('exit', (code) => log(`exit code=${String(code)}`));
  // Emitted only when the event loop drains on its own (no explicit exit): the UI stopped
  // listening to the keyboard. Record what was still alive.
  process.on('beforeExit', (code) => {
    const stdin = process.stdin as NodeJS.ReadStream & { readableFlowing?: boolean | null };
    log(
      `beforeExit code=${String(code)} stdin.isRaw=${String(stdin.isRaw)} flowing=${String(stdin.readableFlowing)} ` +
        `readable=${String(stdin.listenerCount('readable'))} data=${String(stdin.listenerCount('data'))} ` +
        `resources=${process.getActiveResourcesInfo().join(',')}`,
    );
  });
  // Trace who turns keyboard raw mode off (Ink does when no component listens for input).
  const stdin = process.stdin as NodeJS.ReadStream;
  if (debugEnabled && typeof stdin.setRawMode === 'function') {
    const original = stdin.setRawMode.bind(stdin);
    stdin.setRawMode = (mode: boolean) => {
      if (!mode)
        log(
          `setRawMode(false) at ${(new Error().stack ?? '').split('\n').slice(2, 9).join(' | ')}`,
        );
      return original(mode);
    };
  }
}

export function log(message: string): void {
  if (!logFile) return;
  try {
    appendFileSync(logFile, `${new Date().toISOString()} ${message}\n`);
  } catch {
    // diagnostics must never break the app
  }
}

/** Signals that should end the session (exit code 128 + signal number). */
const TERMINATING: Partial<Record<NodeJS.Signals, number>> = {
  SIGHUP: 1,
  SIGINT: 2,
  SIGQUIT: 3,
  SIGTRAP: 5,
  SIGABRT: 6,
  SIGTERM: 15,
  SIGXCPU: 24,
  SIGXFSZ: 25,
  SIGSYS: 31,
};

/**
 * Stray signals that must not end an interactive session. Without our own handler, Ink's
 * signal-exit hook tears the UI down on any of these; as PID 1 in a container the kernel then
 * ignores the signal's default action, so the process lingered with no keyboard input and
 * exited silently (seen with `docker run -it` forwarding signals from the host).
 */
const IGNORED: NodeJS.Signals[] = [
  'SIGUSR2',
  'SIGALRM',
  'SIGVTALRM',
  'SIGPROF',
  'SIGIO',
  'SIGPOLL',
  'SIGPWR',
  'SIGSTKFLT',
];

function installSignalHandlers(): void {
  const supported = (sig: NodeJS.Signals): boolean => {
    try {
      process.on(sig, noop);
      process.off(sig, noop);
      return true;
    } catch {
      return false; // e.g. SIGPOLL / SIGSTKFLT do not exist on macOS / Windows
    }
  };
  for (const [sig, num] of Object.entries(TERMINATING) as [NodeJS.Signals, number][]) {
    if (!supported(sig)) continue;
    process.on(sig, () => {
      log(`received ${sig}; exiting`);
      process.exitCode = 128 + num;
      // process.exit runs Ink's exit hook, which restores the terminal.
      process.exit(128 + num);
    });
  }
  for (const sig of IGNORED) {
    if (!supported(sig)) continue;
    process.on(sig, () => log(`received ${sig}; ignored`));
  }
}

function noop(): void {
  // Probe listener: checks that the platform supports a signal.
}
