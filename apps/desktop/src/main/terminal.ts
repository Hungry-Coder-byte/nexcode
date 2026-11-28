import { existsSync } from 'node:fs';
import { detectShell } from '@nexcode/core';
import type { IPty } from 'node-pty';
import { logger } from './logger.js';

type PtyModule = typeof import('node-pty');

let ptyModule: PtyModule | undefined;
async function pty(): Promise<PtyModule> {
  ptyModule ??= await import('node-pty');
  return ptyModule;
}

let seq = 0;

/** User shells for the Terminal panel (xterm.js in the renderer ↔ node-pty here). */
export class Terminals {
  private readonly terms = new Map<string, IPty>();

  constructor(
    private readonly onData: (id: string, data: string) => void,
    private readonly onExit: (id: string, code: number) => void,
  ) {}

  async create(cwd: string, cols: number, rows: number): Promise<string> {
    if (!existsSync(cwd)) throw new Error(`Folder does not exist: ${cwd}`);
    const shell = detectShell();
    const { spawn } = await pty();
    const term = spawn(shell.file, process.platform === 'win32' ? ['-NoLogo'] : ['-l'], {
      name: 'xterm-256color',
      cols: Math.max(10, Math.floor(cols)),
      rows: Math.max(4, Math.floor(rows)),
      cwd,
      env: { ...process.env, TERM_PROGRAM: 'Nexcode' },
    });
    const id = `term_${String(++seq)}`;
    this.terms.set(id, term);
    term.onData((d) => this.onData(id, d));
    term.onExit(({ exitCode }) => {
      this.terms.delete(id);
      this.onExit(id, exitCode);
    });
    logger.info(`terminal ${id} started (${shell.name}) in ${cwd}`);
    return id;
  }

  write(id: string, data: string): void {
    this.terms.get(id)?.write(data);
  }

  resize(id: string, cols: number, rows: number): void {
    try {
      this.terms.get(id)?.resize(Math.max(10, Math.floor(cols)), Math.max(4, Math.floor(rows)));
    } catch {
      // the pty may have exited between events
    }
  }

  kill(id: string): void {
    this.terms.get(id)?.kill();
    this.terms.delete(id);
  }

  killAll(): void {
    for (const id of [...this.terms.keys()]) this.kill(id);
  }
}
