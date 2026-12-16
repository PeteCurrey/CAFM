import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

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
