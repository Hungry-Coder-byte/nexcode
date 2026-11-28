/**
 * Site-wide configuration. Everything deployment-specific comes from environment variables:
 *
 * - `NEXT_PUBLIC_SITE_URL` — canonical origin (e.g. https://nexcode.example). Falls back to
 *   http://localhost:3000 for local development only.
 * - `NEXCODE_GITHUB_REPO` — `owner/name` of the repository whose GitHub Releases hold the
 *   desktop installers. When unset, release-driven pages show a "not configured" state.
 * - `GITHUB_TOKEN` — optional, server-side only, raises the GitHub API rate limit.
 */

export const SITE_NAME = 'Nexcode';
export const SITE_TAGLINE = 'The multi-provider AI coding agent';
export const SITE_DESCRIPTION =
  'Nexcode is an AI coding agent for your desktop and terminal. Use Anthropic, OpenAI, Google Gemini, a local Ollama or any OpenAI-compatible server, with permission controls, per-turn undo and MCP.';

const LOCAL_DEV_URL = 'http://localhost:3000';

export function siteUrl(env: Record<string, string | undefined> = process.env): string {
  const raw = env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!raw) return LOCAL_DEV_URL;
  try {
    const url = new URL(raw);
    return url.origin + url.pathname.replace(/\/+$/, '');
  } catch {
    return LOCAL_DEV_URL;
  }
}

export interface RepoRef {
  owner: string;
  name: string;
  /** `owner/name` */
  slug: string;
}

const REPO_RE = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})$/;

/** Parses `owner/name`; returns undefined for empty or malformed values. */
export function parseRepo(value: string | undefined): RepoRef | undefined {
  const v = value?.trim();
  if (!v) return undefined;
  const m = REPO_RE.exec(v);
  if (!m?.[1] || !m[2] || m[2] === '.' || m[2] === '..') return undefined;
  return { owner: m[1], name: m[2], slug: `${m[1]}/${m[2]}` };
}

export function githubRepo(
  env: Record<string, string | undefined> = process.env,
): RepoRef | undefined {
  return parseRepo(env.NEXCODE_GITHUB_REPO);
}

export function githubRepoUrl(repo: RepoRef): string {
  return `https://github.com/${repo.slug}`;
}

/** The npm package that installs the `nexcode` CLI. */
export const CLI_PACKAGE = 'nexcode';
export const CLI_INSTALL_COMMAND = `npm i -g ${CLI_PACKAGE}`;
