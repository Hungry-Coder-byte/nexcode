import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DOC_PAGES, docHref, findDoc, neighbours } from './docs';

const here = path.dirname(fileURLToPath(import.meta.url));
const contentDir = path.join(here, '..', 'content', 'docs');

describe('docs registry', () => {
  it('has an MDX file for every page, each starting with an h1', () => {
    for (const p of DOC_PAGES) {
      const file = path.join(contentDir, `${p.file}.mdx`);
      expect(existsSync(file), file).toBe(true);
      expect(readFileSync(file, 'utf8').startsWith('# '), file).toBe(true);
    }
  });

  it('is wired into the docs route', () => {
    const route = readFileSync(
      path.join(here, '..', 'app', 'docs', '[[...slug]]', 'page.tsx'),
      'utf8',
    );
    for (const p of DOC_PAGES) expect(route).toContain(`@/content/docs/${p.file}.mdx`);
  });

  it('has unique slugs and resolves them', () => {
    const hrefs = DOC_PAGES.map(docHref);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(findDoc(undefined)?.file).toBe('index');
    expect(findDoc(['providers', 'ollama'])?.title).toBe('Ollama');
    expect(findDoc(['nope'])).toBeUndefined();
  });

  it('links neighbours', () => {
    const first = DOC_PAGES[0];
    if (!first) throw new Error('no docs');
    expect(neighbours(first).prev).toBeUndefined();
    expect(neighbours(first).next).toBe(DOC_PAGES[1]);
  });

  it('documents every slash command and CLI flag of apps/cli', () => {
    const cliDoc = readFileSync(path.join(contentDir, 'cli.mdx'), 'utf8');
    const cliRoot = path.join(here, '..', '..', 'cli', 'src');
    const app = readFileSync(path.join(cliRoot, 'tui', 'App.tsx'), 'utf8');
    const slash = [...app.matchAll(/\{ name: '(\/[a-z]+)'/g)].map((m) => m[1]);
    expect(slash.length).toBeGreaterThan(5);
    for (const s of slash) expect(cliDoc, s).toContain(`\`${s ?? ''}\``);
    const cli = readFileSync(path.join(cliRoot, 'cli.ts'), 'utf8');
    const flags = [...cli.matchAll(/\.option\(\s*'([^']+)'/g)].map((m) => m[1]?.split(' ')[0]);
    for (const f of flags) expect(cliDoc, f).toContain(f?.replace(/,$/, '') ?? '');
    const commands = [...cli.matchAll(/\.command\('([a-z]+)/g)].map((m) => m[1]);
    for (const c of commands) expect(cliDoc, c).toMatch(new RegExp(`nexcode (config )?${c ?? ''}`));
  });
});
