import Link from 'next/link';
import { requireContext } from '../../../server/auth';
import { listSites } from '../../../server/queries/sites';

export const metadata = { title: 'Sites' };
export const dynamic = 'force-dynamic';

/** The estate. One row per site, with the two numbers that say whether it needs attention. */
export default async function SitesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const search = typeof sp.q === 'string' && sp.q.trim() ? sp.q.trim() : undefined;

  const sites = await requireContext('site.read', (db, ctx) => listSites(db, ctx, search));

  return (
    <div className="flex flex-col gap-6 pt-4">
      <div className="flex flex-wrap items-center gap-4">
        <h1 className="text-3xl font-extralight tracking-tight">Sites</h1>
        <span className="data text-sm text-[var(--color-ink-muted)]">{sites.length}</span>
        <form className="ml-auto" action="/sites">
          <label className="sr-only" htmlFor="site-search">Search sites</label>
          <input
            id="site-search"
            name="q"
            type="search"
            defaultValue={search ?? ''}
            placeholder="Name, town or postcode"
            className="w-80 rounded-full border border-[var(--color-line)] bg-[var(--color-surface-raised)] px-4 py-2 text-sm outline-none placeholder:text-[var(--color-ink-faint)] focus:border-[var(--color-accent)]"
          />
        </form>
      </div>

      {sites.length === 0 ? (
        <p className="rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)] px-4 py-12 text-center text-sm text-[var(--color-ink-muted)]">
          No sites match.
        </p>
      ) : (
        <div className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)]">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-[var(--color-line)] text-left">
                <th className="label px-4 py-3">Site</th>
                <th className="label px-4 py-3">Client</th>
                <th className="label px-4 py-3">Address</th>
                <th className="label px-4 py-3">Assets</th>
                <th className="label px-4 py-3">Open jobs</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-line)]">
              {sites.map((site) => (
                <tr key={site.id} className="group transition-colors hover:bg-[var(--color-hover)]">
                  <td className="px-4 py-3">
                    <Link href={`/sites/${site.id}`} className="group-hover:underline">
                      {site.name}
                    </Link>
                    {site.reference ? (
                      <span className="data ml-2 text-xs text-[var(--color-ink-faint)]">
                        {site.reference}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 text-[var(--color-ink-muted)]">{site.clientName}</td>
                  <td className="px-4 py-3 text-[var(--color-ink-muted)]">
                    {site.addressLine1}
                    {site.city ? `, ${site.city}` : ''}
                    <span className="data ml-2 text-[var(--color-ink-faint)]">{site.postcode}</span>
                  </td>
                  <td className="data px-4 py-3 text-[var(--color-ink-muted)]">{site.assetCount}</td>
                  <td className="data px-4 py-3">
                    {site.openJobCount > 0 ? (
                      <span className="text-[var(--color-accent)]">{site.openJobCount}</span>
                    ) : (
                      <span className="text-[var(--color-ink-faint)]">0</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
