import path from 'node:path';
import { fileURLToPath } from 'node:url';
import createMDX from '@next/mdx';
import type { NextConfig } from 'next';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(here, '..', '..');

/**
 * Workspace packages publish TypeScript source under the `nexcode-source` export condition and
 * `dist/` as the default. Aliasing to the source lets `next build` run from a clean checkout
 * without building the packages first; `transpilePackages` compiles that source.
 * (`repoRoot` is also where `outputFileTracingRoot` must point in this monorepo.)
 */
const workspaceSource = {
  '@nexcode/providers': path.join(repoRoot, 'packages/providers/src/index.ts'),
  '@nexcode/shared': path.join(repoRoot, 'packages/shared/src/index.ts'),
};

const nextConfig: NextConfig = {
  pageExtensions: ['ts', 'tsx', 'md', 'mdx'],
  transpilePackages: ['@nexcode/providers', '@nexcode/shared'],
  poweredByHeader: false,
  // Self-contained server bundle for the Docker image (apps/web/Dockerfile sets NEXCODE_STANDALONE=1).
  ...(process.env.NEXCODE_STANDALONE === '1' ? { output: 'standalone' as const } : {}),
  outputFileTracingRoot: repoRoot,
  reactStrictMode: true,
  // The site builds with webpack (`next build --webpack`): Turbopack cannot yet map the `.js`
  // specifiers used by the workspace's NodeNext TypeScript source to their `.ts` files.
  webpack(config: { resolve: { alias: Record<string, string>; extensionAlias?: object } }) {
    Object.assign(config.resolve.alias, workspaceSource);
    config.resolve.extensionAlias = { '.js': ['.ts', '.tsx', '.js'] };
    return config;
  },
};

const withMDX = createMDX({
  extension: /\.mdx?$/,
  options: {
    // Plugin names (not functions) keep the config serializable (also Turbopack-compatible).
    remarkPlugins: [['remark-gfm']],
    rehypePlugins: [['rehype-slug']],
  },
});

export default withMDX(nextConfig);
