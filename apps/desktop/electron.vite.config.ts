import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import type { Plugin } from 'vite';

/**
 * Production builds load from file://, where response-header CSP does not apply, so the strict
 * policy is injected as a <meta> tag at build time (dev relies on the header set in main).
 */
const PROD_CSP = [
  "default-src 'self'",
  'frame-src nexcode-preview:', // live previews, always sandboxed (see src/main/preview-policy.ts)
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function cspMeta(): Plugin {
  return {
    name: 'nexcode-csp-meta',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: PROD_CSP },
        injectTo: 'head-prepend',
      },
    ],
  };
}

// Only `dependencies` (native modules, updater, logger) stay external and are packaged in
// node_modules; everything else — including the workspace packages, resolved from TypeScript
// source via the custom export condition — is bundled into out/main.

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    // Node-targeted builds resolve through the SSR conditions; include ours plus Node defaults.
    resolve: { conditions: ['nexcode-source', 'node', 'import', 'module', 'default'] },
    ssr: { resolve: { conditions: ['nexcode-source', 'node', 'import', 'module', 'default'] } },
    define: {
      __NEXCODE_UPDATES__: JSON.stringify(Boolean(process.env.NEXCODE_GITHUB_REPO)),
      __NEXCODE_REPO__: JSON.stringify(process.env.NEXCODE_GITHUB_REPO ?? ''),
    },
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/main/index.ts') },
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/preload/index.ts') },
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    // Workspace packages resolve to their TypeScript source here too, so the renderer build
    // doesn't depend on their dist/ having been built first (the release jobs don't build them).
    resolve: {
      alias: { '@': resolve(__dirname, 'src/renderer/src') },
      conditions: ['nexcode-source', 'browser', 'import', 'module', 'default'],
    },
    plugins: [react(), tailwindcss(), cspMeta()],
    build: {
      rollupOptions: { input: { index: resolve(__dirname, 'src/renderer/index.html') } },
    },
  },
});
