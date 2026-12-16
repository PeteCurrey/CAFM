import 'server-only';
import type { TenantDb } from '../db';
import type { RequestContext } from '../auth';

/** The handful of tenant facts every page in the shell needs. */
export interface OrgSummary {
  id: string;
  name: string;
  timezone: string;
}

export async function getOrgSummary(db: TenantDb, ctx: RequestContext): Promise<OrgSummary> {
  const org = await db.organisation.findFirstOrThrow({
    where: { id: ctx.orgId },
    select: { id: true, name: true, timezone: true },
  });
  return org;
}
