import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: false,
    environment: 'node',
    include: [
      'packages/*/src/**/*.test.ts',
      'apps/*/src/**/*.test.ts',
      'tests/**/*.test.ts',
    ],
    testTimeout: 30000,
    // Each API suite loads an independent PostgreSQL WASM instance in local mode.
    maxWorkers: 3,
    minWorkers: 1,
    hookTimeout: 30000,
  },
});
