import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { conditions: ['nexcode-source'] },
  ssr: { resolve: { conditions: ['nexcode-source'] } },
  test: { include: ['src/**/*.perf.test.ts'], environment: 'node', testTimeout: 120_000 },
});
