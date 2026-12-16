import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // `server-only` throws outside a React Server Component. The data-access layer
      // imports it so that it can never be pulled into a client bundle; under test we
      // substitute a no-op so the same modules can be exercised directly.
      'server-only': fileURLToPath(new URL('./tests/stubs/server-only.ts', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globals: false,
    setupFiles: ['dotenv/config', './tests/setup-db.ts'],
    // Integration tests share one database; run files serially so they cannot interleave.
    fileParallelism: false,
  },
});
