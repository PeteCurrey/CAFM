import Link from 'next/link';
import type { Route } from 'next';
import { canAny, requireContextAny } from '../../../server/auth';
import { jobStatusCounts, listJobs, type JobListFilters } from '../../../server/queries/jobs';
import { getOrgSummary } from '../../../server/queries/org';
import { JOB_READ_ANY } from '@cafm/domain/permissions';
import { PriorityBadge, SlaBadge, statusLabel } from '../../../components/badges';
import { formatCountdown, formatInstant } from '../../../components/time';
import { JobFilters, OPEN_STATUS_GROUP } from './filters';
import type { JobPriority, JobStatus } from '../../../../generated/prisma/enums';

export const metadata = { title: 'Jobs' };
export const dynamic = 'force-dynamic';

/**
 * The jobs list.
 *
 * Ordered by the soonest deadline, because the board's job is to show what is about to go
 * wrong. Filters live in the URL so a dispatcher can bookmark "my P1s at risk" and send
 * the link to a colleague — which is also why they are parsed defensively here rather
 * than trusted.
 */

function asArray(value: string | string[] | undefined): string[] {
  if (!value) return [];
  return Array.isArray(value) ? value : value.split(',').filter(Boolean);
}

export default async function JobsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const now = new Date();

  const statusParam = asArray(sp.status);
  const filters: JobListFilters = {
    status: (statusParam.length ? statusParam : OPEN_STATUS_GROUP) as JobStatus[],
    priority: asArray(sp.priority) as JobPriority[],
    search: typeof sp.q === 'string' ? sp.q : undefined,
    atRiskOnly: sp.risk === '1',
    page: Number(sp.page) > 0 ? Number(sp.page) : 1,
  };

  const { org, result, counts } = await requireContextAny(JOB_READ_ANY, async (db, ctx) => ({
    org: await getOrgSummary(db, ctx),
    result: await listJobs(db, ctx, filters, now),
    counts: await jobStatusCounts(db, ctx),
  }));

  const canRaise = await canAny(['job.write']);
  const { rows, total, page, pageSize } = result;
  const lastPage = Math.max(1, Math.ceil(total / pageSize));

  const pageHref = (n: number): Route => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) {
      if (k === 'page' || v === undefined) continue;
      next.set(k, Array.isArray(v) ? v.join(',') : v);
    }
    next.set('page', String(n));
    return `/jobs?${next.toString()}` as Route;
  };

  return (
    <div className="flex flex-col gap-6 pt-4">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h1 className="text-3xl font-extralight tracking-tight">Jobs</h1>
        <p className="data text-sm text-[var(--color-ink-muted)]">
          {counts.openTotal} open · {total} matching
        </p>
        {canRaise ? (
          <Link
            href="/jobs/new"
            className="ml-auto rounded-full bg-[var(--color-accent)] px-5 py-2 text-sm text-white transition-opacity hover:opacity-90"
          >
            Raise a job
          </Link>
        ) : null}
      </div>

      <JobFilters
        status={statusParam}
        priority={asArray(sp.priority)}
        q={typeof sp.q === 'string' ? sp.q : ''}
        risk={sp.risk === '1'}
      />

      {rows.length === 0 ? (
        <p className="rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)] px-4 py-12 text-center text-sm text-[var(--color-ink-muted)]">
          Nothing matches these filters.
        </p>
      ) : (
        <div className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)]">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-[var(--color-line)] text-left">
                <th className="label px-4 py-3">Ref</th>
                <th className="label px-4 py-3">Job</th>
                <th className="label px-4 py-3">Site</th>
                <th className="label px-4 py-3">Status</th>
                <th className="label px-4 py-3">Engineer</th>
                <th className="label px-4 py-3">Attend</th>
                <th className="label px-4 py-3">Fix</th>
                <th className="label px-4 py-3">Due</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-line)]">
              {rows.map((job) => (
                <tr key={job.id} className="group transition-colors hover:bg-[var(--color-hover)]">
                  <td className="px-4 py-3 align-top whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <PriorityBadge priority={job.priority} />
                      <Link
                        href={`/jobs/${job.id}`}
                        className="data whitespace-nowrap text-xs text-[var(--color-accent)] group-hover:underline"
                      >
                        {job.reference}
                      </Link>
                    </div>
                  </td>
                  <td className="max-w-[22rem] px-4 py-3 align-top">
                    <Link href={`/jobs/${job.id}`} className="block truncate">
                      {job.title}
                    </Link>
                    <span className="text-xs text-[var(--color-ink-muted)]">{job.clientName}</span>
                  </td>
                  <td className="px-4 py-3 align-top">
                    <span className="block">{job.siteName}</span>
                    <span className="data text-xs text-[var(--color-ink-muted)]">
                      {job.sitePostcode}
                    </span>
                  </td>
                  <td className="px-4 py-3 align-top">
                    <span className="text-[var(--color-ink-muted)]">{statusLabel(job.status)}</span>
                    {job.isOnHold ? (
                      <span className="ml-1 text-xs text-[var(--color-at-risk)]">clock stopped</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 align-top text-[var(--color-ink-muted)]">
                    {job.engineerNames.length ? job.engineerNames.join(', ') : '—'}
                  </td>
                  <td className="px-4 py-3 align-top">
                    <SlaBadge state={job.attendState} />
                  </td>
                  <td className="px-4 py-3 align-top">
                    <SlaBadge state={job.fixState} />
                  </td>
                  <td className="px-4 py-3 align-top whitespace-nowrap">
                    {job.nextDueAt ? (
                      <>
                        <span className="data block">
                          {formatInstant(job.nextDueAt, org.timezone)}
                        </span>
                        <span className="text-xs text-[var(--color-ink-muted)]">
                          {formatCountdown(job.nextDueAt, now)}
                        </span>
                      </>
                    ) : (
                      <span className="text-[var(--color-ink-faint)]">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {lastPage > 1 ? (
        <nav className="flex items-center gap-2 text-sm">
          {page > 1 ? (
            <Link href={pageHref(page - 1)} className="rounded-full border border-[var(--color-line)] bg-[var(--color-surface-raised)] px-4 py-1.5 hover:bg-[var(--color-hover)]">
              Previous
            </Link>
          ) : null}
          <span className="text-[var(--color-ink-muted)]">
            Page {page} of {lastPage}
          </span>
          {page < lastPage ? (
            <Link href={pageHref(page + 1)} className="rounded-full border border-[var(--color-line)] bg-[var(--color-surface-raised)] px-4 py-1.5 hover:bg-[var(--color-hover)]">
              Next
            </Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
