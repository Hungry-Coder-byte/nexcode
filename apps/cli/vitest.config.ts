import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { conditions: ['nexcode-source'] },
  ssr: { resolve: { conditions: ['nexcode-source'] } },
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    exclude: ['src/**/*.live.test.ts'],
    environment: 'node',
    passWithNoTests: true,
  },
});
