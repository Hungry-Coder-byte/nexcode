import { defineConfig } from 'tsup';

export default defineConfig({
  entry: { cli: 'src/cli.ts' },
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  sourcemap: true,
  clean: true,
  banner: { js: '#!/usr/bin/env node' },
  // Inline the workspace packages so the published `nexcode` package is self-contained;
  // third-party dependencies (incl. native keyring / ripgrep binaries) stay external.
  noExternal: [/^@nexcode\//],
  esbuildOptions(options) {
    options.conditions = ['nexcode-source'];
  },
});
