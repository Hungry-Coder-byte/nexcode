import { readFile } from 'node:fs/promises';
import path from 'node:path';
import log from 'electron-log/main.js';
import { logsDir } from './paths.js';
import { redact } from './redact.js';

export { redact };

export function initLogging(): void {
  log.transports.file.resolvePathFn = () => path.join(logsDir(), 'main.log');
  log.transports.file.maxSize = 5 * 1024 * 1024;
  log.transports.console.level = process.env.NODE_ENV === 'development' ? 'debug' : 'warn';
  log.hooks.push((message) => {
    message.data = message.data.map((d: unknown) => (typeof d === 'string' ? redact(d) : d));
    return message;
  });
  log.errorHandler.startCatching({ showDialog: false });
}

export const logger = log;

export async function recentLog(lines = 200): Promise<string> {
  try {
    const text = await readFile(path.join(logsDir(), 'main.log'), 'utf8');
    return redact(text.split('\n').slice(-lines).join('\n'));
  } catch {
    return '(no log file yet)';
  }
}
