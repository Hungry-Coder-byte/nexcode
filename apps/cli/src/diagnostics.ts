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
  for (const sig of ['SIGHUP', 'SIGTERM'] as const) {
    process.on(sig, () => {
      log(`received ${sig}`);
      process.exit(sig === 'SIGHUP' ? 129 : 143);
    });
  }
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
