import { DOC_PAGES, docHref } from '../lib/docs';

export const DOC_ROUTES = DOC_PAGES.map((p) => ({ path: docHref(p), title: p.title }));

export const KEY_ROUTES = [
  '/',
  '/download',
  '/changelog',
  '/docs',
  '/docs/permissions',
  '/privacy',
];

export const ALL_ROUTES = [
  '/',
  '/download',
  '/changelog',
  '/privacy',
  '/terms',
  ...DOC_ROUTES.map((d) => d.path),
];

export const repoConfigured = Boolean(process.env.NEXCODE_GITHUB_REPO?.trim());
