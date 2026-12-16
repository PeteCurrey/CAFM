import Link from 'next/link';
import type { Route } from 'next';
import { requireContext } from '../../../server/auth';
import { loadBoard, unscheduledJobs } from '../../../server/queries/schedule';
import { getOrgSummary } from '../../../server/queries/org';
import { PriorityBadge, SlaBadge } from '../../../components/badges';
import { formatInstant } from '../../../components/time';
import { fromZonedTime } from 'date-fns-tz';

export const metadata = { title: 'Schedule' };
export const dynamic = 'force-dynamic';

/**
 * The dispatch board.
 *
 * One day, one row per resource. The day boundary is the *organisation's* midnight, not
 * the server's or the browser's — a board that silently rolls over at UTC midnight shows a
 * dispatcher in Dubai the wrong day's work.
 *
 * Two queues sit above the grid: visits with nobody on them, and jobs with no visit at
 * all. Those are the two states a dispatcher exists to clear, so they are never behind a
 * filter.
 */

function isoDay(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
}

function shiftDay(day: string, days: number): string {
  const parts = day.split('-').map(Number);
  const [y, m, d] = parts;
  if (y === undefined || m === undefined || d === undefined) return day;
  const moved = new Date(Date.UTC(y, m - 1, d + days));
  return moved.toISOString().slice(0, 10);
}

export default async function SchedulePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const now = new Date();

  const { org, board, waiting } = await requireContext('job.dispatch', async (db, ctx) => {
    const summary = await getOrgSummary(db, ctx);
    const requested = typeof sp.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(sp.day)
      ? sp.day
      : isoDay(now, summary.timezone);

    const from = fromZonedTime(`${requested}T00:00:00`, summary.timezone);
    const to = fromZonedTime(`${shiftDay(requested, 1)}T00:00:00`, summary.timezone);

    return {
      org: summary,
      board: { day: requested, ...(await loadBoard(db, ctx, from, to, now)) },
      waiting: await unscheduledJobs(db, ctx, now),
    };
  });

  const tz = org.timezone;
  const byResource = new Map<string, typeof board.visits>();
  for (const resource of board.resources) byResource.set(resource.id, []);
  for (const visit of board.visits) {
    for (const id of [...visit.userIds, ...visit.subcontractorIds]) {
      byResource.get(id)?.push(visit);
    }
  }

  return (
    <div className="flex flex-col gap-6 pt-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-3xl font-extralight tracking-tight">Schedule</h1>
        <div className="flex items-center gap-1 text-sm">
          <Link
            href={`/schedule?day=${shiftDay(board.day, -1)}`}
            className="flex size-8 items-center justify-center rounded-full border border-[var(--color-line)] bg-[var(--color-surface-raised)] hover:bg-[var(--color-hover)]"
            aria-label="Previous day"
          >
            ←
          </Link>
          <span className="data px-2">
            {new Intl.DateTimeFormat('en-GB', {
              timeZone: tz, weekday: 'long', day: 'numeric', month: 'long',
            }).format(new Date(`${board.day}T12:00:00Z`))}
          </span>
          <Link
            href={`/schedule?day=${shiftDay(board.day, 1)}`}
            className="flex size-8 items-center justify-center rounded-full border border-[var(--color-line)] bg-[var(--color-surface-raised)] hover:bg-[var(--color-hover)]"
            aria-label="Next day"
          >
            →
          </Link>
          <Link
            href="/schedule"
            className="ml-2 rounded-full border border-[var(--color-line)] bg-[var(--color-surface-raised)] px-4 py-1 text-[var(--color-ink-muted)] hover:bg-[var(--color-hover)]"
          >
            Today
          </Link>
        </div>
        <p className="ml-auto text-xs text-[var(--color-ink-muted)]">
          Times in {tz.replace('_', ' ')}
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Queue
          title="Visits with nobody assigned"
          empty="Every visit today has an engineer."
          items={board.unassigned.map((v) => ({
            key: v.id,
            href: `/jobs/${v.jobId}` as Route,
            reference: v.jobReference,
            title: v.jobTitle,
            priority: v.priority,
            where: `${v.siteName} · ${v.sitePostcode}`,
            when: formatInstant(v.plannedStartAt, tz),
            state: v.fixState,
          }))}
        />
        <Queue
          title="Jobs with no visit"
          empty="Nothing waiting to be scheduled."
          items={waiting.map((j) => ({
            key: j.id,
            href: `/jobs/${j.id}` as Route,
            reference: j.reference,
            title: j.title,
            priority: j.priority,
            where: `${j.siteName} · ${j.sitePostcode}`,
            when: formatInstant(j.fixDueAt, tz),
            state: j.fixState,
          }))}
        />
      </div>

      <section>
        <h2 className="label mb-3 block">Resources</h2>
        <div className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)]">
          <table className="w-full border-collapse text-sm">
            <tbody className="divide-y divide-[var(--color-line)]">
              {board.resources.map((resource) => {
                const assigned = byResource.get(resource.id) ?? [];
                return (
                  <tr key={resource.id} className="align-top">
                    <th
                      scope="row"
                      className="w-52 px-5 py-4 text-left align-top"
                    >
                      {resource.name}
                      <span className="block text-xs text-[var(--color-ink-muted)]">
                        {resource.kind === 'USER' ? 'internal' : 'subcontractor'}
                        {assigned.length ? ` · ${assigned.length} visit${assigned.length === 1 ? '' : 's'}` : ''}
                      </span>
                    </th>
                    <td className="px-5 py-4">
                      {assigned.length === 0 ? (
                        <span className="text-xs text-[var(--color-ink-muted)]">No work today</span>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {assigned.map((visit) => (
                            <Link
                              key={visit.id}
                              href={`/jobs/${visit.jobId}`}
                              className="flex min-w-60 flex-col gap-1.5 rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] px-4 py-3 transition-colors hover:bg-[var(--color-hover)]"
                            >
                              <span className="flex items-center gap-2">
                                <PriorityBadge priority={visit.priority} />
                                <span className="data text-xs text-[var(--color-accent)]">
                                  {visit.jobReference}
                                </span>
                                <span className="data ml-auto text-xs text-[var(--color-ink-muted)]">
                                  {formatInstant(visit.plannedStartAt ?? visit.arrivedAt, tz, {
                                    withDate: false,
                                  })}
                                </span>
                              </span>
                              <span className="truncate text-xs">{visit.jobTitle}</span>
                              <span className="truncate text-xs text-[var(--color-ink-muted)]">
                                {visit.siteName} · {visit.sitePostcode}
                              </span>
                            </Link>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Queue({
  title, empty, items,
}: {
  title: string;
  empty: string;
  items: {
    key: string; href: Route; reference: string; title: string;
    priority: string; where: string; when: string; state: Parameters<typeof SlaBadge>[0]['state'];
  }[];
}) {
  return (
    <section className="rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)] p-5">
      <h2 className="label flex items-baseline gap-2">
        {title}
        <span className="data text-[var(--color-ink)]">{items.length}</span>
      </h2>
      {items.length === 0 ? (
        <p className="mt-3 text-sm text-[var(--color-ink-muted)]">{empty}</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2">
          {items.map((item) => (
            <li key={item.key}>
              <Link
                href={item.href}
                className="flex items-center gap-3 rounded-xl px-3 py-2 transition-colors hover:bg-[var(--color-hover)]"
              >
                <PriorityBadge priority={item.priority} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{item.title}</span>
                  <span className="block truncate text-xs text-[var(--color-ink-muted)]">
                    {item.reference} · {item.where}
                  </span>
                </span>
                <span className="data text-xs text-[var(--color-ink-muted)]">{item.when}</span>
                <SlaBadge state={item.state} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
