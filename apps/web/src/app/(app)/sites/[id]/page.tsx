import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireContext } from '../../../../server/auth';
import { getSiteDetail } from '../../../../server/queries/sites';
import { getOrgSummary } from '../../../../server/queries/org';
import { PriorityBadge, statusLabel } from '../../../../components/badges';
import { formatInstant } from '../../../../components/time';

export const dynamic = 'force-dynamic';

/**
 * One site: its asset register, its open work, and its maintenance position.
 *
 * The PPM column is the one a client auditor asks about, so compliance state is shown as
 * the domain computes it — overdue, due, within tolerance — never as a colour alone.
 */

const PPM_LABEL: Record<string, string> = {
  NOT_YET_DUE: 'On schedule',
  DUE: 'Due today',
  IN_TOLERANCE: 'In tolerance',
  OVERDUE: 'Overdue',
  COMPLETED: 'Completed',
};

const PPM_COLOUR: Record<string, string> = {
  OVERDUE: 'var(--color-breached)',
  DUE: 'var(--color-at-risk)',
  IN_TOLERANCE: 'var(--color-at-risk)',
  COMPLETED: 'var(--color-met)',
};

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const site = await requireContext('site.read', (db, ctx) => getSiteDetail(db, ctx, id));
  return { title: site ? site.name : 'Site' };
}

export default async function SiteDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const { org, site } = await requireContext('site.read', async (db, ctx) => ({
    org: await getOrgSummary(db, ctx),
    site: await getSiteDetail(db, ctx, id),
  }));

  if (!site) notFound();
  const tz = org.timezone;

  return (
    <div className="flex flex-col gap-8 pt-4">
      <div>
        <p className="label">{site.clientName}</p>
        <h1 className="mt-2 text-3xl font-extralight tracking-tight">{site.name}</h1>
        <p className="mt-1 text-sm text-[var(--color-ink-muted)]">
          {site.address.join(', ')} <span className="data ml-1">{site.postcode}</span>
        </p>
      </div>

      {site.accessNotes ? (
        <section className="rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)] p-5">
          <h2 className="label">Access</h2>
          <p className="mt-2 text-sm">{site.accessNotes}</p>
        </section>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <section>
          <h2 className="label mb-3 block">Open jobs</h2>
          {site.openJobs.length === 0 ? (
            <p className="rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)] px-4 py-10 text-center text-sm text-[var(--color-ink-muted)]">
              Nothing open here.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--color-line)] overflow-hidden rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)]">
              {site.openJobs.map((job) => (
                <li key={job.id}>
                  <Link
                    href={`/jobs/${job.id}`}
                    className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-[var(--color-hover)]"
                  >
                    <PriorityBadge priority={job.priority} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{job.title}</span>
                      <span className="data block text-xs text-[var(--color-ink-muted)]">
                        {job.reference} · {statusLabel(job.status)}
                      </span>
                    </span>
                    <span className="data text-xs text-[var(--color-ink-muted)]">
                      {formatInstant(job.fixDueAt, tz)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h2 className="label mb-3 block">Planned maintenance</h2>
          {site.ppm.length === 0 ? (
            <p className="rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)] px-4 py-10 text-center text-sm text-[var(--color-ink-muted)]">
              No maintenance scheduled for this site.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--color-line)] overflow-hidden rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)]">
              {site.ppm.map((schedule) => (
                <li key={schedule.id} className="flex items-center gap-3 px-5 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{schedule.name}</span>
                    <span className="block text-xs text-[var(--color-ink-muted)]">
                      {schedule.frequency.replace(/_/g, ' ').toLowerCase()}
                    </span>
                  </span>
                  <span className="data text-xs text-[var(--color-ink-muted)]">
                    {schedule.nextDueOn
                      ? new Intl.DateTimeFormat('en-GB', {
                          timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric',
                        }).format(schedule.nextDueOn)
                      : '—'}
                  </span>
                  <span
                    className="rounded-full border border-[var(--color-line)] px-2.5 py-0.5 text-xs"
                    style={{
                      color: schedule.state
                        ? PPM_COLOUR[schedule.state] ?? 'var(--color-ink-muted)'
                        : 'var(--color-ink-faint)',
                    }}
                  >
                    {schedule.state ? PPM_LABEL[schedule.state] ?? schedule.state : 'Not scheduled'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section>
        <h2 className="label mb-3 block">
          Asset register <span className="data text-[var(--color-ink)]">{site.assets.length}</span>
        </h2>
        {site.assets.length === 0 ? (
          <p className="rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)] px-4 py-10 text-center text-sm text-[var(--color-ink-muted)]">
            No assets recorded. Compliance reporting needs this register, so it is worth
            filling before the first PPM visit.
          </p>
        ) : (
          <div className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)]">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-[var(--color-line)] text-left">
                  <th className="label px-4 py-3">Asset</th>
                  <th className="label px-4 py-3">Tag</th>
                  <th className="label px-4 py-3">Category</th>
                  <th className="label px-4 py-3">Location</th>
                  <th className="label px-4 py-3">Condition</th>
                  <th className="label px-4 py-3">Criticality</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-line)]">
                {site.assets.map((asset) => (
                  <tr key={asset.id}>
                    <td className="px-4 py-3">
                      {asset.name}
                      {asset.isStatutory ? (
                        <span
                          className="ml-2 rounded-full px-2 py-0.5 text-xs text-[var(--color-accent)]"
                          style={{ background: 'var(--color-accent-soft)' }}
                          title="A statutory duty attaches to this asset"
                        >
                          statutory
                        </span>
                      ) : null}
                    </td>
                    <td className="data px-4 py-3 text-[var(--color-ink-muted)]">
                      {asset.assetTag ?? '—'}
                    </td>
                    <td className="data px-4 py-3 text-[var(--color-ink-muted)]">
                      {asset.categoryCode.replace(/-/g, ' ')}
                    </td>
                    <td className="px-4 py-3 text-[var(--color-ink-muted)]">
                      {asset.locationNote ?? '—'}
                    </td>
                    <td className="data px-4 py-3 text-[var(--color-ink-muted)]">
                      {asset.conditionGrade ? `${asset.conditionGrade}/5` : '—'}
                    </td>
                    <td className="px-4 py-3 text-[var(--color-ink-muted)]">
                      {asset.criticality.replace(/_/g, ' ').toLowerCase()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
