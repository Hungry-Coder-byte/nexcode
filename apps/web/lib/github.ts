import { classifyAssets, versionFromTag, type Release } from './releases';
import { githubRepo, type RepoRef } from './site';

/** Revalidation window for release data (seconds). Pages also export `revalidate = 600`. */
export const RELEASES_REVALIDATE_SECONDS = 600;

export type ReleasesResult =
  | { status: 'unconfigured' }
  | { status: 'ok'; repo: RepoRef; releases: Release[] }
  | { status: 'error'; repo: RepoRef; message: string };

interface GitHubAsset {
  name: string;
  size: number;
  browser_download_url: string;
  download_count?: number;
  state?: string;
}

interface GitHubRelease {
  id: number;
  tag_name: string;
  name: string | null;
  body: string | null;
  draft: boolean;
  prerelease: boolean;
  published_at: string | null;
  created_at: string;
  html_url: string;
  assets: GitHubAsset[];
}

function isGitHubRelease(v: unknown): v is GitHubRelease {
  if (!v || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.id === 'number' &&
    typeof r.tag_name === 'string' &&
    typeof r.html_url === 'string' &&
    Array.isArray(r.assets)
  );
}

export function toRelease(r: GitHubRelease): Release {
  const assets = r.assets
    .filter((a) => a.state === undefined || a.state === 'uploaded')
    .map((a) => ({
      name: a.name,
      size: a.size,
      url: a.browser_download_url,
      ...(a.download_count !== undefined ? { downloadCount: a.download_count } : {}),
    }));
  return {
    id: r.id,
    tag: r.tag_name,
    name: r.name?.trim() || r.tag_name,
    version: versionFromTag(r.tag_name),
    publishedAt: r.published_at ?? r.created_at,
    prerelease: r.prerelease,
    body: r.body ?? '',
    htmlUrl: r.html_url,
    installers: classifyAssets(assets),
  };
}

/** Parses a GitHub `GET /repos/{owner}/{repo}/releases` payload, dropping drafts. */
export function parseReleases(payload: unknown): Release[] {
  if (!Array.isArray(payload)) throw new Error('Unexpected response from the GitHub Releases API.');
  return payload
    .filter(isGitHubRelease)
    .filter((r) => !r.draft)
    .map(toRelease);
}

export function releasesApiUrl(repo: RepoRef, perPage = 30): string {
  return `https://api.github.com/repos/${repo.slug}/releases?per_page=${String(perPage)}`;
}

export interface FetchReleasesOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}

/**
 * Loads releases for `NEXCODE_GITHUB_REPO` from the GitHub Releases API. The fetch is cached by
 * Next.js and revalidated every 10 minutes (or on demand via /api/revalidate).
 */
export async function getReleases(opts: FetchReleasesOptions = {}): Promise<ReleasesResult> {
  const env = opts.env ?? process.env;
  const repo = githubRepo(env);
  if (!repo) return { status: 'unconfigured' };
  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    'user-agent': 'nexcode-website',
  };
  const token = env.GITHUB_TOKEN?.trim();
  if (token) headers.authorization = `Bearer ${token}`;
  const doFetch = opts.fetchImpl ?? fetch;
  try {
    const res = await doFetch(releasesApiUrl(repo), {
      headers,
      next: { revalidate: RELEASES_REVALIDATE_SECONDS, tags: ['releases'] },
    });
    if (res.status === 404) {
      return {
        status: 'error',
        repo,
        message: `The repository ${repo.slug} was not found or is private.`,
      };
    }
    if (res.status === 403 || res.status === 429) {
      return {
        status: 'error',
        repo,
        message: 'The GitHub API rate limit was reached. Release data will refresh shortly.',
      };
    }
    if (!res.ok) {
      return {
        status: 'error',
        repo,
        message: `The GitHub API responded with ${String(res.status)}.`,
      };
    }
    return { status: 'ok', repo, releases: parseReleases(await res.json()) };
  } catch (err) {
    return {
      status: 'error',
      repo,
      message: `Could not reach the GitHub API (${err instanceof Error ? err.message : String(err)}).`,
    };
  }
}
