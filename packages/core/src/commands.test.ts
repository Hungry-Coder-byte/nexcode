import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expandCommand, listCustomCommands, parseCommandFile, parseSlash } from './commands.js';
import { tempDir } from './test-helpers.js';

describe('custom slash commands', () => {
  let dir: string;
  let home: string;
  let cleanup: () => Promise<void>;
  beforeEach(async () => {
    ({ dir, cleanup } = await tempDir('nexcode-cmd-'));
    home = path.join(dir, 'home');
    await mkdir(path.join(dir, 'proj', '.nexcode', 'commands'), { recursive: true });
    await mkdir(path.join(home, '.nexcode', 'commands'), { recursive: true });
    await writeFile(
      path.join(dir, 'proj', '.nexcode', 'commands', 'review.md'),
      '---\ndescription: Review a file for bugs\n---\nReview $ARGUMENTS for bugs and missing tests.',
    );
    await writeFile(path.join(home, '.nexcode', 'commands', 'review.md'), 'Global review');
    await writeFile(
      path.join(home, '.nexcode', 'commands', 'standup.md'),
      'Summarize what changed today.',
    );
    await writeFile(path.join(home, '.nexcode', 'commands', 'Bad Name.md'), 'ignored');
    await writeFile(path.join(home, '.nexcode', 'commands', 'notes.txt'), 'ignored');
  });
  afterEach(() => cleanup());

  it('lists project and global commands, project first for the same name', async () => {
    const cmds = await listCustomCommands(path.join(dir, 'proj'), home);
    expect(cmds.map((c) => [c.name, c.source, c.description])).toEqual([
      ['review', 'project', 'Review a file for bugs'],
      ['standup', 'global', 'Summarize what changed today.'],
    ]);
  });

  it('expands arguments and parses slash text', async () => {
    const [review, standup] = await listCustomCommands(path.join(dir, 'proj'), home);
    if (!review || !standup) throw new Error('missing commands');
    expect(expandCommand(review, ' src/a.ts ')).toBe('Review src/a.ts for bugs and missing tests.');
    expect(expandCommand(standup, 'focus on the API')).toBe(
      'Summarize what changed today.\n\nfocus on the API',
    );
    expect(parseSlash('/Review src/a.ts\nand b.ts')).toEqual({
      name: 'review',
      args: 'src/a.ts\nand b.ts',
    });
    expect(parseSlash('/standup')).toEqual({ name: 'standup', args: '' });
    expect(parseSlash('not /a command')).toBeUndefined();
    expect(parseCommandFile('no frontmatter')).toEqual({ template: 'no frontmatter' });
  });
});
