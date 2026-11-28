import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { renderMarkdown } from './markdown';
import { checkRevalidateAuth, secretFromHeaders } from './revalidate';
import { altFromFileName, loadScreenshots, pngSize } from './screenshots';
import { parseRepo, siteUrl } from './site';

describe('siteUrl', () => {
  it('uses NEXT_PUBLIC_SITE_URL without a trailing slash', () => {
    expect(siteUrl({ NEXT_PUBLIC_SITE_URL: 'https://nexcode.dev/' })).toBe('https://nexcode.dev');
  });
  it('falls back to localhost for local development', () => {
    expect(siteUrl({})).toBe('http://localhost:3000');
    expect(siteUrl({ NEXT_PUBLIC_SITE_URL: 'nope' })).toBe('http://localhost:3000');
  });
});

describe('parseRepo', () => {
  it('parses owner/name', () => {
    expect(parseRepo(' laurent22/joplin ')).toEqual({
      owner: 'laurent22',
      name: 'joplin',
      slug: 'laurent22/joplin',
    });
  });
  it.each(['', 'owner', 'owner/', '/name', 'a/b/c', 'https://github.com/a/b', 'a/..'])(
    'rejects %j',
    (v) => {
      expect(parseRepo(v)).toBeUndefined();
    },
  );
});

describe('renderMarkdown', () => {
  it('renders GitHub-flavoured markdown', async () => {
    const html = await renderMarkdown('## Fixes\n\n- [x] done\n\n| a |\n|---|\n| b |');
    expect(html).toContain('<h4');
    expect(html).toContain('<table>');
    expect(html).toContain('<li');
  });
  it('strips scripts, event handlers and javascript: links', async () => {
    const html = await renderMarkdown(
      '<script>alert(1)</script><img src=x onerror="alert(1)"><a href="javascript:alert(1)">x</a> <b onclick="x()">b</b>',
    );
    expect(html).not.toMatch(/<script|onerror|onclick|javascript:|<img/i);
    expect(html).toContain('<b>b</b>');
  });
  it('marks external links nofollow', async () => {
    expect(await renderMarkdown('[gh](https://github.com)')).toContain(
      '<a rel="nofollow noopener noreferrer" href="https://github.com"',
    );
  });
  it('returns an empty string for empty notes', async () => {
    expect(await renderMarkdown('  ')).toBe('');
  });
});

describe('revalidate auth', () => {
  it('accepts bearer and header secrets', () => {
    expect(checkRevalidateAuth(new Headers({ authorization: 'Bearer s3cret' }), 's3cret')).toBe(
      'ok',
    );
    expect(checkRevalidateAuth(new Headers({ 'x-revalidate-secret': 's3cret' }), 's3cret')).toBe(
      'ok',
    );
  });
  it('rejects wrong or missing secrets', () => {
    expect(checkRevalidateAuth(new Headers({ authorization: 'Bearer nope' }), 's3cret')).toBe(
      'unauthorized',
    );
    expect(checkRevalidateAuth(new Headers(), 's3cret')).toBe('unauthorized');
  });
  it('is disabled when REVALIDATE_SECRET is unset', () => {
    expect(checkRevalidateAuth(new Headers({ authorization: 'Bearer x' }), undefined)).toBe(
      'unconfigured',
    );
  });
  it('extracts secrets', () => {
    expect(secretFromHeaders(new Headers({ authorization: 'bearer  abc ' }))).toBe('abc');
    expect(secretFromHeaders(new Headers())).toBeUndefined();
  });
});

/** Smallest valid PNG header (signature + IHDR) for a w×h image. */
function pngHeader(w: number, h: number): Buffer {
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(w, 16);
  buf.writeUInt32BE(h, 20);
  return buf;
}

describe('screenshots', () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it('reads PNG dimensions', () => {
    expect(pngSize(pngHeader(1440, 900))).toEqual({ width: 1440, height: 900 });
    expect(pngSize(Buffer.from('not a png at all, definitely not'))).toBeUndefined();
  });

  it('derives alt text from file names', () => {
    expect(altFromFileName('02-permission-prompt.png')).toBe(
      'Nexcode desktop app: permission prompt',
    );
  });

  it('returns nothing when the directory does not exist', async () => {
    await expect(loadScreenshots(path.join(tmpdir(), 'nexcode-no-such-dir'))).resolves.toEqual([]);
  });

  it('orders by manifest, skips missing and invalid files', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'nexcode-shots-'));
    await writeFile(path.join(dir, 'a-chat.png'), pngHeader(1200, 800));
    await writeFile(path.join(dir, 'b-diff.png'), pngHeader(1000, 700));
    await writeFile(path.join(dir, 'broken.png'), 'nope');
    await writeFile(
      path.join(dir, 'manifest.json'),
      JSON.stringify([
        { file: 'b-diff.png', alt: 'Reviewing a diff' },
        { file: 'missing.png', alt: 'Not there' },
      ]),
    );
    const shots = await loadScreenshots(dir);
    expect(shots).toEqual([
      { src: '/screenshots/b-diff.png', alt: 'Reviewing a diff', width: 1000, height: 700 },
      {
        src: '/screenshots/a-chat.png',
        alt: 'Nexcode desktop app: a chat',
        width: 1200,
        height: 800,
      },
    ]);
  });
});
