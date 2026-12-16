import { config } from 'dotenv';
import { defineConfig, env } from 'prisma/config';

// One .env at the repo root, whatever directory a command is run from.
config({ path: new URL('../../.env', import.meta.url).pathname });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    url: env('DATABASE_URL'),
    // Used by `prisma migrate diff --from-migrations`, which CI runs to prove the schema
    // and the migrations directory have not drifted apart. Dropped and recreated each run.
    shadowDatabaseUrl: env('SHADOW_DATABASE_URL'),
  },
});
