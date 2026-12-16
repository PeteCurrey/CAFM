import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      // `server-only` throws outside a React Server Component. The data-access layer
      // imports it so that it can never be pulled into a client bundle; under test we
      // substitute a no-op so the same modules can be exercised directly.
      'server-only': r('./apps/web/tests/stubs/server-only.ts'),
      '@cafm/domain/permissions': r('./packages/domain/src/permissions.ts'),
      '@cafm/domain': r('./packages/domain/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
    include: ['packages/*/tests/**/*.test.ts', 'apps/*/tests/**/*.test.ts'],
    globals: false,
    setupFiles: ['dotenv/config', './apps/web/tests/setup-db.ts'],
    // Integration tests share one database; run files serially so they cannot interleave.
    fileParallelism: false,
  },
});
