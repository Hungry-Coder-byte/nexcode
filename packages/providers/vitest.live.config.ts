import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { conditions: ['nexcode-source'] },
  ssr: { resolve: { conditions: ['nexcode-source'] } },
  test: {
    include: ['src/**/*.live.test.ts'],
    environment: 'node',
    testTimeout: 180_000,
    hookTimeout: 60_000,
    passWithNoTests: true,
  },
});
