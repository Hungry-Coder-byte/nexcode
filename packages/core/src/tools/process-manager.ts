import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

export interface ShellSpec {
  file: string;
  args: (command: string) => string[];
  name: string;
}

/**
 * Prepended to every PowerShell command. Windows PowerShell 5.1 lists `$PSHOME\Modules` (where
 * Microsoft.PowerShell.Utility/Management live) *last* in PSModulePath, and module auto-loading
 * walks the path in order, analysing every module it meets until one exports the command. So the
 * first `echo`/`pwd`/`sleep` of each process analyses every module installed in the user, Program
 * Files and any extra paths before reaching the built-in one — on a machine with many modules (the
 * GitHub Windows runner ships the whole Az suite on PSModulePath) that takes 20–30 s per command.
 * Searching `$PSHOME\Modules` first makes built-in commands resolve immediately; other modules are
 * still found, just after the built-ins. Only this process (and its children) sees the change.
 */
export const POWERSHELL_PRELUDE =
  "$env:PSModulePath = (@(\"$PSHOME\\Modules\") + (($env:PSModulePath -split ';') -notlike \"$PSHOME\\Modules*\" -ne '')) -join ';'; ";

function powershellSpec(file: string, name: string): ShellSpec {
  return {
    file,
    name,
    args: (c) => ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', POWERSHELL_PRELUDE + c],
  };
}

/** Windows PowerShell 5.1, which every Windows install has. */
export function windowsPowerShell(): ShellSpec {
  return powershellSpec('powershell.exe', 'powershell');
}

function findOnWindowsPath(exe: string, env: NodeJS.ProcessEnv): string | undefined {
  const key = Object.keys(env).find((k) => k.toLowerCase() === 'path');
  const dirs = (key ? env[key] : undefined)?.split(';') ?? [];
  for (const dir of dirs) {
    if (!dir) continue;
    const candidate = path.join(dir.replace(/^"|"$/g, ''), exe);
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

/**
 * zsh/bash on macOS & Linux (respecting $SHELL when it is one of them). On Windows, PowerShell 7
 * (`pwsh`) when it is installed — faster to start, `&&`/`||`, UTF-8 output — else Windows
 * PowerShell 5.1.
 */
export function detectShell(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): ShellSpec {
  if (platform === 'win32') {
    const pwsh = findOnWindowsPath('pwsh.exe', env);
    return pwsh ? powershellSpec(pwsh, 'pwsh') : windowsPowerShell();
  }
  const preferred = env.SHELL;
  if (preferred && ['zsh', 'bash'].includes(path.basename(preferred)) && existsSync(preferred)) {
    return { file: preferred, name: path.basename(preferred), args: (c) => ['-c', c] };
  }
  for (const candidate of ['/bin/zsh', '/bin/bash', '/usr/bin/bash']) {
    if (existsSync(candidate))
      return { file: candidate, name: path.basename(candidate), args: (c) => ['-c', c] };
  }
  return { file: '/bin/sh', name: 'sh', args: (c) => ['-c', c] };
}

const MAX_BUFFER = 2 * 1024 * 1024;
/** How long to wait for output after the shell exits before treating the command as finished. */
const EXIT_DRAIN_MS = 500;

export interface ManagedProcess {
  id: string;
  command: string;
  cwd: string;
  pid: number | undefined;
  startedAt: number;
  output: string;
  /** True when output exceeded the buffer and the oldest part was dropped. */
  truncated: boolean;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  running: boolean;
  done: Promise<void>;
}

export interface RunOptions {
  cwd: string;
  timeoutMs?: number | undefined;
  signal?: AbortSignal | undefined;
  onOutput?: ((chunk: string) => void) | undefined;
  env?: NodeJS.ProcessEnv;
}

function killTree(child: ChildProcess, sig: NodeJS.Signals = 'SIGTERM'): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }).on(
      'error',
      () => undefined,
    );
    return;
  }
  try {
    process.kill(-child.pid, sig);
  } catch {
    try {
      child.kill(sig);
    } catch {
      // already exited
    }
  }
}

let seq = 0;

/** Spawns and tracks shell processes (foreground and background). */
export class ProcessManager {
  private readonly procs = new Map<string, ManagedProcess & { child: ChildProcess }>();

  constructor(private readonly shell: ShellSpec = detectShell()) {}

  get shellName(): string {
    return this.shell.name;
  }

  start(command: string, opts: RunOptions): ManagedProcess {
    const id = `proc_${String(++seq)}`;
    const child = spawn(this.shell.file, this.shell.args(command), {
      cwd: opts.cwd,
      env: {
        ...process.env,
        ...opts.env,
        NEXCODE: '1',
        PAGER: 'cat',
        GIT_PAGER: 'cat',
        GIT_TERMINAL_PROMPT: '0',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    let resolveDone!: () => void;
    const done = new Promise<void>((r) => (resolveDone = r));
    const proc: ManagedProcess & { child: ChildProcess } = {
      id,
      command,
      cwd: opts.cwd,
      pid: child.pid,
      startedAt: Date.now(),
      output: '',
      truncated: false,
      exitCode: null,
      signal: null,
      running: true,
      done,
      child,
    };
    const onData = (buf: Buffer): void => {
      const text = buf.toString('utf8');
      proc.output += text;
      if (proc.output.length > MAX_BUFFER) {
        proc.output = proc.output.slice(-MAX_BUFFER);
        proc.truncated = true;
      }
      opts.onOutput?.(text);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);

    let timer: NodeJS.Timeout | undefined;
    const onAbort = (): void => {
      this.kill(id);
    };
    if (opts.timeoutMs) {
      timer = setTimeout(() => {
        proc.output += `\n[nexcode] Command timed out after ${String(opts.timeoutMs)} ms and was killed.\n`;
        this.kill(id);
      }, opts.timeoutMs);
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    const finish = (code: number | null, sig: NodeJS.Signals | null): void => {
      if (!proc.running) return;
      proc.running = false;
      proc.exitCode = code;
      proc.signal = sig;
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      resolveDone();
    };
    child.on('error', (err) => {
      proc.output += `\n[nexcode] Failed to start process: ${err.message}\n`;
      finish(127, null);
    });
    child.on('close', (code, sig) => finish(code, sig));
    // 'close' waits for stdout/stderr to close, which never happens if a grandchild inherited
    // them (a backgrounded `cmd &`, or a helper the first powershell.exe start leaves behind on
    // Windows). Once the shell itself has exited, give the pipes a moment to drain, then finish.
    child.on('exit', (code, sig) => {
      setTimeout(() => finish(code, sig), EXIT_DRAIN_MS).unref();
    });
    this.procs.set(id, proc);
    return proc;
  }

  get(id: string): ManagedProcess | undefined {
    return this.procs.get(id);
  }

  list(): ManagedProcess[] {
    return [...this.procs.values()];
  }

  kill(id: string): boolean {
    const p = this.procs.get(id);
    if (!p?.running) return false;
    killTree(p.child, 'SIGTERM');
    const child = p.child;
    setTimeout(() => {
      if (p.running) killTree(child, 'SIGKILL');
    }, 2_000).unref();
    return true;
  }

  /** Kills every running process (called on shutdown). */
  killAll(): void {
    for (const p of this.procs.values()) if (p.running) this.kill(p.id);
  }
}
