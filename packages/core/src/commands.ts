import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  GLOBAL_CONFIG_DIRNAME,
  parseCommandFile,
  PROJECT_CONFIG_DIRNAME,
  type CustomCommand,
} from '@nexcode/shared';

export { expandCommand, parseCommandFile, parseSlash, type CustomCommand } from '@nexcode/shared';

const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;

async function readDir(dir: string, source: CustomCommand['source']): Promise<CustomCommand[]> {
  const entries = await readdir(dir).catch(() => [] as string[]);
  const out: CustomCommand[] = [];
  for (const file of entries.sort()) {
    if (!file.endsWith('.md')) continue;
    const name = file.slice(0, -3).toLowerCase();
    if (!NAME.test(name)) continue;
    const full = path.join(dir, file);
    const { description, template } = parseCommandFile(
      await readFile(full, 'utf8').catch(() => ''),
    );
    if (!template) continue;
    const firstLine =
      template
        .split('\n')
        .find((l) => l.trim())
        ?.trim() ?? '';
    out.push({
      name,
      description:
        description ?? (firstLine.length > 80 ? `${firstLine.slice(0, 79)}…` : firstLine),
      source,
      path: full,
      template,
    });
  }
  return out;
}

/**
 * Custom commands from `<project>/.nexcode/commands/*.md` and `~/.nexcode/commands/*.md`; a
 * project command wins over a global one with the same name.
 */
export async function listCustomCommands(
  workspaceRoot: string,
  home: string,
): Promise<CustomCommand[]> {
  const [project, global] = await Promise.all([
    readDir(path.join(workspaceRoot, PROJECT_CONFIG_DIRNAME, 'commands'), 'project'),
    readDir(path.join(home, GLOBAL_CONFIG_DIRNAME, 'commands'), 'global'),
  ]);
  const byName = new Map<string, CustomCommand>();
  for (const c of [...global, ...project]) byName.set(c.name, c);
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}
