import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    conditions: ['nexcode-source'],
    alias: { '@': resolve(__dirname, 'src/renderer/src') },
  },
  ssr: { resolve: { conditions: ['nexcode-source'] } },
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
});
