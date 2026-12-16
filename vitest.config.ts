import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      // `server-only` throws outside a React Server Component. The data-access layer
      // imports it so that it can never be pulled into a client bundle; under test we
      // substitute a no-op so the same modules can be exercised directly.
      { find: 'server-only', replacement: r('./apps/web/tests/stubs/server-only.ts') },
      // The workspace package ships TypeScript source, which Node cannot resolve through
      // package exports. Map every subpath to the file itself.
      { find: /^@cafm\/domain\/(.+)$/, replacement: r('./packages/domain/src/$1.ts') },
      { find: /^@cafm\/domain$/, replacement: r('./packages/domain/src/index.ts') },
      { find: /^@cafm\/sync\/(.+)$/, replacement: r('./packages/sync/src/$1.ts') },
      { find: /^@cafm\/sync$/, replacement: r('./packages/sync/src/index.ts') },
    ],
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
