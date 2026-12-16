import 'server-only';
import type { TenantDb } from '../db';
import type { RequestContext } from '../auth';

/**
 * The options a job-raising form needs.
 *
 * Sites carry their client, so the form can narrow assets to the chosen site without a
 * round trip and the server can still check the pair itself — the client list here is a
 * convenience, never the authority.
 */

export interface SitePick {
  id: string;
  name: string;
  postcode: string;
  clientId: string;
  clientName: string;
}

export interface AssetPick {
  id: string;
  siteId: string;
  name: string;
  assetTag: string | null;
  isStatutory: boolean;
}

export async function loadJobPicklists(
  db: TenantDb,
  ctx: RequestContext,
): Promise<{ sites: SitePick[]; assets: AssetPick[] }> {
  const [sites, assets] = await Promise.all([
    db.site.findMany({
      where: { orgId: ctx.orgId, archivedAt: null },
      select: {
        id: true, name: true, postcode: true, clientId: true,
        client: { select: { name: true } },
      },
      orderBy: [{ client: { name: 'asc' } }, { name: 'asc' }],
      take: 500,
    }),
    db.asset.findMany({
      where: { orgId: ctx.orgId, archivedAt: null },
      select: { id: true, siteId: true, name: true, assetTag: true, isStatutory: true },
      orderBy: { name: 'asc' },
      take: 2000,
    }),
  ]);

  return {
    sites: sites.map((site) => ({
      id: site.id,
      name: site.name,
      postcode: site.postcode,
      clientId: site.clientId,
      clientName: site.client.name,
    })),
    assets,
  };
}
