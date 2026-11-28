import { describe, expect, it, vi } from 'vitest';
import { getReleases, parseReleases, releasesApiUrl } from './github';

const release = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 1,
  tag_name: 'v0.1.0',
  name: 'Nexcode 0.1.0',
  body: '## Changes\n\n- First release',
  draft: false,
  prerelease: false,
  published_at: '2026-11-20T10:00:00Z',
  created_at: '2026-11-20T09:00:00Z',
  html_url: 'https://github.com/owner/nexcode/releases/tag/v0.1.0',
  assets: [
    {
      name: 'Nexcode-0.1.0-arm64.dmg',
      size: 100,
      browser_download_url: 'https://github.com/owner/nexcode/releases/download/v0.1.0/a.dmg',
      state: 'uploaded',
    },
    { name: 'latest-mac.yml', size: 1, browser_download_url: 'x', state: 'uploaded' },
    { name: 'Nexcode-0.1.0.dmg', size: 1, browser_download_url: 'y', state: 'starter' },
  ],
  ...over,
});

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('getReleases', () => {
  it('reports the unconfigured state when NEXCODE_GITHUB_REPO is unset', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(getReleases({ env: {}, fetchImpl })).resolves.toEqual({ status: 'unconfigured' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reports the unconfigured state for a malformed repo value', async () => {
    await expect(getReleases({ env: { NEXCODE_GITHUB_REPO: 'not a repo' } })).resolves.toEqual({
      status: 'unconfigured',
    });
  });

  it('fetches, drops drafts and classifies assets', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(jsonResponse([release({ id: 2, draft: true }), release()])),
    );
    const result = await getReleases({
      env: { NEXCODE_GITHUB_REPO: 'owner/nexcode', GITHUB_TOKEN: 'tok' },
      fetchImpl,
    });
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.releases).toHaveLength(1);
    expect(result.releases[0]).toMatchObject({ version: '0.1.0', name: 'Nexcode 0.1.0' });
    expect(result.releases[0]?.installers.map((i) => i.name)).toEqual(['Nexcode-0.1.0-arm64.dmg']);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('https://api.github.com/repos/owner/nexcode/releases?per_page=30');
    expect((init?.headers as Record<string, string>).authorization).toBe('Bearer tok');
  });

  it('returns ok with an empty list when there are no releases', async () => {
    const result = await getReleases({
      env: { NEXCODE_GITHUB_REPO: 'owner/nexcode' },
      fetchImpl: () => Promise.resolve(jsonResponse([])),
    });
    expect(result).toMatchObject({ status: 'ok', releases: [] });
  });

  it.each([
    [404, /not found/],
    [403, /rate limit/],
    [500, /500/],
  ])('maps HTTP %i to an error state', async (status, message) => {
    const result = await getReleases({
      env: { NEXCODE_GITHUB_REPO: 'owner/nexcode' },
      fetchImpl: () => Promise.resolve(jsonResponse({ message: 'x' }, status)),
    });
    expect(result.status).toBe('error');
    if (result.status === 'error') expect(result.message).toMatch(message);
  });

  it('maps network failures to an error state', async () => {
    const result = await getReleases({
      env: { NEXCODE_GITHUB_REPO: 'owner/nexcode' },
      fetchImpl: () => Promise.reject(new TypeError('fetch failed')),
    });
    expect(result).toMatchObject({ status: 'error' });
  });
});

describe('parseReleases', () => {
  it('rejects non-array payloads', () => {
    expect(() => parseReleases({ message: 'Not Found' })).toThrow();
  });
  it('builds the API URL', () => {
    expect(releasesApiUrl({ owner: 'a', name: 'b', slug: 'a/b' }, 5)).toBe(
      'https://api.github.com/repos/a/b/releases?per_page=5',
    );
  });
});
