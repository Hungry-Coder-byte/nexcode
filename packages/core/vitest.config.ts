import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { conditions: ['nexcode-source'] },
  ssr: { resolve: { conditions: ['nexcode-source'] } },
  test: {
    include: ['src/**/*.test.ts'],
    exclude: ['src/**/*.live.test.ts', 'src/**/*.perf.test.ts'],
    environment: 'node',
    passWithNoTests: true,
  },
});
