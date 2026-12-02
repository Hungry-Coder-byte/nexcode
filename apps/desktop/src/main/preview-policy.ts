/** Pure rules for previews of project files (no Electron imports, so they are unit-testable). */
import path from 'node:path';

export const PREVIEW_SCHEME = 'nexcode-preview';

const MIME: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  json: 'application/json',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
};

const ext = (file: string): string => path.extname(file).slice(1).toLowerCase();

/** Content type for files a preview may load; undefined for everything else (it is refused). */
export function previewMime(file: string): string | undefined {
  return MIME[ext(file)];
}

/**
 * Whether a workspace-relative path may be served to a preview. Hidden files and folders (.env,
 * .git, .nexcode …) and dependencies never are: preview pages run scripts written by the agent.
 */
export function isServable(rel: string): boolean {
  const parts = rel.split(/[\\/]/).filter(Boolean);
  if (!parts.length || parts.some((p) => p.startsWith('.') || p === 'node_modules')) return false;
  return previewMime(rel) !== undefined;
}

/**
 * Page policy. Offline (automatic thumbnails): nothing but the project's own files. Otherwise
 * (opened by the user): https styles, fonts, images and scripts too, e.g. Google Fonts or a CDN.
 * Neither can make API calls, submit forms or embed other pages.
 */
export function previewCsp(offline: boolean): string {
  const own = `${PREVIEW_SCHEME}:`;
  const net = offline ? '' : ' https:';
  return [
    `default-src 'none'`,
    `script-src ${own} 'unsafe-inline' 'unsafe-eval'${net}`,
    `style-src ${own} 'unsafe-inline'${net}`,
    `img-src ${own} data: blob:${net}`,
    `font-src ${own} data:${net}`,
    `media-src ${own} data: blob:${net}`,
    `connect-src 'none'`,
    `form-action 'none'`,
    `frame-src 'none'`,
    `object-src 'none'`,
    `base-uri 'none'`,
  ].join('; ');
}

/** Response headers for a served file. */
export function previewHeaders(file: string, offline: boolean): Record<string, string> {
  const type = previewMime(file) ?? 'application/octet-stream';
  return {
    'content-type': type,
    'content-security-policy': previewCsp(offline),
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-store',
    // Sandboxed pages have an opaque origin, so module scripts and fonts need CORS. Data files
    // (json, html, images) stay unreadable to the page's scripts.
    ...(/javascript|css|font/.test(type) ? { 'access-control-allow-origin': '*' } : {}),
  };
}

/** Files that may be handed to the OS default app; never scripts or executables. */
export function isOpenable(file: string): boolean {
  return /^(html?|svg|png|jpe?g|gif|webp|avif|ico|pdf|md|markdown|txt)$/.test(ext(file));
}
