import 'server-only';
import { PrismaClient } from '../../generated/prisma/client.js';
import { PrismaPg } from '@prisma/adapter-pg';

/**
 * Two connections, deliberately.
 *
 *  - `adminDb` connects as the owner/migration role. It bypasses row-level security and
 *    is for migrations, seeding and cross-tenant platform administration only. Nothing
 *    that serves a request may use it.
 *  - `withTenant` connects as `cafm_app`, a role that cannot bypass RLS, and sets the
 *    tenant for the duration of a transaction. Everything that serves a request goes
 *    through it.
 */

function makeClient(url: string | undefined, label: string) {
  if (!url) throw new Error(`${label} is not set`);
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

const globalForDb = globalThis as unknown as {
  __cafmAdminDb?: PrismaClient;
  __cafmAppDb?: PrismaClient;
};

/** Owner role. Bypasses RLS. Migrations, seeding and platform administration only. */
export const adminDb: PrismaClient =
  globalForDb.__cafmAdminDb ?? makeClient(process.env.DATABASE_URL, 'DATABASE_URL');

/** Runtime role. Subject to RLS. Never query this directly — use `withTenant`. */
const appDb: PrismaClient =
  globalForDb.__cafmAppDb ??
  makeClient(process.env.APP_DATABASE_URL ?? process.env.DATABASE_URL, 'APP_DATABASE_URL');

if (process.env.NODE_ENV !== 'production') {
  globalForDb.__cafmAdminDb = adminDb;
  globalForDb.__cafmAppDb = appDb;
}

/** A Prisma client bound to one tenant for the life of a transaction. */
export type TenantDb = Omit<
  PrismaClient,
  '$connect' | '$disconnect' | '$on' | '$transaction' | '$extends'
>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Run `fn` with the tenant pinned for the transaction. Postgres policies read
 * `app.org_id`, so a query that forgets its `where orgId` returns nothing rather than
 * another tenant's rows.
 *
 * Every read and write that serves a request must go through here.
 */
export async function withTenant<T>(
  orgId: string,
  fn: (db: TenantDb) => Promise<T>,
  options?: { timeoutMs?: number },
): Promise<T> {
  if (!UUID.test(orgId)) throw new Error('withTenant: orgId must be a uuid');

  return appDb.$transaction(
    async (tx) => {
      // `true` scopes the setting to this transaction. set_config takes a parameter,
      // which `SET LOCAL` does not, so this cannot be injected into.
      await tx.$executeRaw`SELECT set_config('app.org_id', ${orgId}, true)`;
      return fn(tx as unknown as TenantDb);
    },
    { timeout: options?.timeoutMs ?? 15_000 },
  );
}
