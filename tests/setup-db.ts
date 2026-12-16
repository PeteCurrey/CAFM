// Point the data-access layer at the test database before it is imported. `src/server/db.ts`
// reads these at module load, and vitest runs setup files first.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
process.env.APP_DATABASE_URL = process.env.TEST_APP_DATABASE_URL ?? process.env.APP_DATABASE_URL;
