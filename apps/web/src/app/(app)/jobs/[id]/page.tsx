import Link from 'next/link';
import { notFound } from 'next/navigation';
import { canAny, requirePage, requirePageAny } from '../../../../server/auth';
import { getJobEvidence } from '../../../../server/queries/evidence';
import { getJobDetail, type JobDetail } from '../../../../server/queries/jobs';
import { formatMetres } from '@cafm/domain/geo';
import { getOrgSummary } from '../../../../server/queries/org';
import { loadBoard } from '../../../../server/queries/schedule';
import { JOB_READ_ANY } from '@cafm/domain/permissions';
import { PriorityBadge, SlaBadge, statusLabel } from '../../../../components/badges';
import { formatCountdown, formatInstant } from '../../../../components/time';
import {
  AcknowledgeButton,
  CancelJobControl,
  ClockStopControl,
  PriorityControl,
  ScheduleVisitControl,
} from './job-actions';
import { EvidenceGrid } from '../../../../components/evidence';
import { CLOCK_STOP_LABEL } from '../../../../lib/vocabulary';

export const dynamic = 'force-dynamic';

/**
 * One job: the commercial unit, and every attendance against it.
 *
 * The SLA panel shows the three clocks separately — respond, attend, fix — because a
 * contract is won or lost on which one slipped, and a single "overdue" flag loses that.
 * Clock-stops are listed with their reason, since that is what a client disputes.
 */

const VISIT_STATUS_LABEL: Record<string, string> = {
  PLANNED: 'Planned',
  DISPATCHED: 'Dispatched',
  TRAVELLING: 'Travelling',
  ON_SITE: 'On site',
  COMPLETED: 'Completed',
  ABORTED: 'Aborted',
};

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const job = await requirePageAny(JOB_READ_ANY, (db, ctx) => getJobDetail(db, ctx, id));
  return { title: job ? `${job.reference} · ${job.title}` : 'Job' };
}

export default async function JobDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const now = new Date();

  const { org, job } = await requirePageAny(JOB_READ_ANY, async (db, ctx) => ({
    org: await getOrgSummary(db, ctx),
    job: await getJobDetail(db, ctx, id, now),
  }));

  // `getJobDetail` returns null both for a job that does not exist and for one this
  // membership may not see. Both are a 404: whether a record exists is itself information.
  if (!job) notFound();

  // A separate read behind its own permission, rather than a join onto the job: a role
  // that may see a job does not automatically get the photographs of what was inside the
  // plant room, and `requirePage` would 403 the whole page for a role that lacks it.
  const canReadEvidence = await canAny(['evidence.read']);
  const evidence = canReadEvidence
    ? await requirePage('evidence.read', (db, ctx) => getJobEvidence(db, ctx, id))
    : [];

  const canDispatch = await canAny(['job.dispatch']);
  const canWrite = await canAny(['job.write']);
  const tz = org.timezone;

  // Who the visit could be given to. Only loaded for someone who may dispatch, so a
  // client user never receives the tenant's staff list.
  const resources = canDispatch
    ? await requirePage('job.dispatch', async (db, ctx) => {
        const board = await loadBoard(db, ctx, now, now, now);
        return board.resources;
      })
    : [];

  const openStopReasons = job.sla.stops.filter((s) => !s.endedAt).map((s) => s.reason);
  const isClosed = job.status === 'CANCELLED' || job.status === 'INVOICED';

  // `datetime-local` wants the site's wall clock, not the server's.
  const defaultStart = (() => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(new Date(now.getTime() + 24 * 60 * 60 * 1000));
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '00';
    return `${get('year')}-${get('month')}-${get('day')}T09:00`;
  })();

  return (
    <div className="flex flex-col gap-8 pt-4">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <PriorityBadge priority={job.priority} />
            <span className="data text-sm text-[var(--color-ink-muted)]">{job.reference}</span>
            <span className="rounded-full border border-[var(--color-line)] px-2.5 py-0.5 text-xs text-[var(--color-ink-muted)]">
              {statusLabel(job.status)}
            </span>
            <span className="text-xs text-[var(--color-ink-muted)]">
              {job.type.replace(/_/g, ' ').toLowerCase()}
            </span>
          </div>
          <h1 className="mt-2 text-3xl font-extralight tracking-tight">{job.title}</h1>
          <p className="mt-0.5 text-sm text-[var(--color-ink-muted)]">
            <Link href={`/sites/${job.site.id}`} className="hover:underline">
              {job.site.name}
            </Link>
            {' · '}
            {job.client.name}
            {job.contract ? ` · ${job.contract.reference}` : ' · no contract'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canWrite && !job.sla.respondedAt && !isClosed ? (
            <AcknowledgeButton jobId={job.id} />
          ) : null}
        </div>
      </div>

      {canDispatch && !isClosed ? (
        <div className="self-start">
          <ScheduleVisitControl jobId={job.id} resources={resources} defaultStart={defaultStart} />
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <div className="flex flex-col gap-6">
          {job.description ? (
            <section className="rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)] p-5">
              <h2 className="label">
                Reported fault
              </h2>
              <p className="mt-2 text-sm whitespace-pre-wrap">{job.description}</p>
            </section>
          ) : null}

          <section>
            <h2 className="label mb-3 block">
              Visits
            </h2>
            {job.visits.length === 0 ? (
              <p className="rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)] px-4 py-10 text-center text-sm text-[var(--color-ink-muted)]">
                No visit scheduled yet.
              </p>
            ) : (
              <ol className="flex flex-col gap-3">
                {job.visits.map((visit) => (
                  <li
                    key={visit.id}
                    className="rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)] p-5"
                  >
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <span className="text-sm">Visit {visit.sequence}</span>
                      <span className="rounded-full border border-[var(--color-line)] px-2.5 py-0.5 text-xs text-[var(--color-ink-muted)]">
                        {VISIT_STATUS_LABEL[visit.status] ?? visit.status}
                      </span>
                      <span className="text-xs text-[var(--color-ink-muted)]">
                        {visit.attendees.length ? visit.attendees.join(', ') : 'unassigned'}
                      </span>
                      {visit.taskCount > 0 ? (
                        <span className="text-xs text-[var(--color-ink-muted)]">
                          {visit.completedTaskCount}/{visit.taskCount} tasks
                        </span>
                      ) : null}
                    </div>

                    <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-xs sm:grid-cols-4">
                      {([
                        ['Planned', visit.plannedStartAt],
                        ['Travelling', visit.travelStartedAt],
                        ['On site', visit.arrivedAt],
                        ['Left site', visit.departedAt],
                      ] as const).map(([label, value]) => (
                        <div key={label}>
                          <dt className="label">{label}</dt>
                          <dd className="data">{formatInstant(value, tz)}</dd>
                        </div>
                      ))}
                    </dl>

                    {visit.arrivedAt !== null ? (
                      <p
                        className={`mt-3 text-xs ${
                          arrivalTone(visit) === 'warn'
                            ? 'text-[var(--color-at-risk)]'
                            : 'text-[var(--color-ink-muted)]'
                        }`}
                      >
                        {arrivalLine(visit)}
                      </p>
                    ) : null}

                    {visit.outcome ? (
                      <p className="mt-3 text-sm">
                        <span className="text-[var(--color-ink-muted)]">Outcome: </span>
                        {visit.outcome.replace(/_/g, ' ').toLowerCase()}
                        {visit.outcomeNotes ? ` — ${visit.outcomeNotes}` : ''}
                      </p>
                    ) : null}
                    {visit.recommendation ? (
                      <p className="mt-1 text-sm text-[var(--color-at-risk)]">
                        Recommendation: {visit.recommendation}
                      </p>
                    ) : null}

                    {visit.signedByName ? (
                      <div className="mt-4 flex items-end gap-4 border-t border-[var(--color-line)] pt-4">
                        {visit.signatureEvidenceId && canReadEvidence ? (
                          /* eslint-disable-next-line @next/next/no-img-element --
                             as in the evidence grid: next/image would put one tenant's
                             private derivative in a cache shared with every other. */
                          <img
                            src={`/api/evidence/${visit.signatureEvidenceId}`}
                            alt={`Signature of ${visit.signedByName}`}
                            className="h-14 w-auto max-w-[220px] object-contain object-left"
                          />
                        ) : null}
                        <div>
                          <span className="label">Signed by</span>
                          <p className="text-sm">
                            {visit.signedByName}
                            {visit.signedByRole ? (
                              <span className="text-[var(--color-ink-muted)]">
                                {' '}
                                · {visit.signedByRole}
                              </span>
                            ) : null}
                          </p>
                          {visit.signedAt ? (
                            <p className="data text-xs">{formatInstant(visit.signedAt, tz)}</p>
                          ) : null}
                        </div>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
          </section>

          {evidence.length > 0 ? (
            <section>
              <h2 className="label mb-3 block">
                Evidence · {evidence.length}
              </h2>
              <EvidenceGrid items={evidence} timezone={tz} />
            </section>
          ) : null}

          {job.activity.length > 0 ? (
            <section>
              <h2 className="label mb-3 block">
                Activity
              </h2>
              <ol className="flex flex-col gap-1 text-xs">
                {job.activity.map((entry, index) => (
                  <li key={`${entry.action}-${index}`} className="flex gap-3">
                    <span className="data w-28 shrink-0 text-[var(--color-ink-muted)]">
                      {formatInstant(entry.occurredAt, tz)}
                    </span>
                    <span className="data">{entry.action}</span>
                    <span className="text-[var(--color-ink-muted)]">
                      {entry.actorName ?? entry.actorKind.toLowerCase()}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
        </div>

        <aside className="flex flex-col gap-4">
          <section className="rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)] p-5">
            <h2 className="label">
              Service level
            </h2>
            <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
              Clock started {formatInstant(job.sla.startAt, tz)}
            </p>
            <dl className="mt-3 flex flex-col gap-3">
              {([
                ['Respond', job.sla.respondDueAt, job.sla.respondedAt, job.sla.respondState],
                ['Attend', job.sla.attendDueAt, job.sla.attendedAt, job.sla.attendState],
                ['Fix', job.sla.fixDueAt, job.sla.fixedAt, job.sla.fixState],
              ] as const).map(([label, due, met, state]) => (
                <div key={label} className="flex items-baseline gap-2">
                  <dt className="w-16 shrink-0 text-sm text-[var(--color-ink-muted)]">{label}</dt>
                  <dd className="data flex-1 text-xs">
                    <span className="block">{formatInstant(due, tz)}</span>
                    <span className="block text-[var(--color-ink-muted)]">
                      {met ? `done ${formatInstant(met, tz)}` : formatCountdown(due, now)}
                    </span>
                  </dd>
                  <SlaBadge state={state} />
                </div>
              ))}
            </dl>

            {job.sla.stops.length > 0 ? (
              <div className="mt-5 border-t border-[var(--color-line)] pt-4">
                <h3 className="label">
                  Clock stops
                </h3>
                <ul className="mt-2 flex flex-col gap-2 text-xs">
                  {job.sla.stops.map((stop, index) => (
                    <li key={`${stop.reason}-${index}`}>
                      <span className="block">
                        {CLOCK_STOP_LABEL[stop.reason as keyof typeof CLOCK_STOP_LABEL] ?? stop.reason}
                        {stop.endedAt ? '' : ' — running'}
                      </span>
                      <span className="data block text-[var(--color-ink-muted)]">
                        {formatInstant(stop.startedAt, tz)} → {formatInstant(stop.endedAt, tz)}
                      </span>
                      {stop.note ? (
                        <span className="block text-[var(--color-ink-muted)]">{stop.note}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>

          {canWrite && !isClosed ? (
            <section className="rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)] p-5">
              <h2 className="label">Controls</h2>
              <div className="mt-3 flex flex-col gap-5">
                <PriorityControl jobId={job.id} priority={job.priority} />
                <div className="border-t border-[var(--color-line)] pt-4">
                  <ClockStopControl jobId={job.id} openReasons={openStopReasons} />
                </div>
                <div className="border-t border-[var(--color-line)] pt-4">
                  <CancelJobControl jobId={job.id} />
                </div>
              </div>
            </section>
          ) : null}

          <section className="rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)] p-5">
            <h2 className="label">
              Site
            </h2>
            <p className="mt-2 text-sm">{job.site.name}</p>
            <p className="text-xs text-[var(--color-ink-muted)]">
              {job.site.addressLine1}
              <br />
              <span className="data">{job.site.postcode}</span>
            </p>
            {job.site.accessNotes ? (
              <p className="mt-4 rounded-xl bg-[var(--color-surface-sunken)] p-3 text-xs">
                <span className="text-[var(--color-ink-muted)]">Access: </span>
                {job.site.accessNotes}
              </p>
            ) : null}
            {job.asset ? (
              <p className="mt-3 text-xs">
                <span className="text-[var(--color-ink-muted)]">Asset: </span>
                {job.asset.name}
                {job.asset.assetTag ? ` (${job.asset.assetTag})` : ''}
              </p>
            ) : null}
          </section>
        </aside>
      </div>
    </div>
  );
}

/**
 * Whether the arrival position deserves a second look.
 *
 * Only two things warrant one: a position that is genuinely away from the site, and a
 * position the operating system itself flagged as mocked. Everything else — no position,
 * a site with no coordinates, a fix too rough to read — is ordinary and is stated in the
 * muted voice the rest of this card uses. A warning tone on "no location recorded" would
 * train the office to read a basement as a lie.
 */
function arrivalTone(visit: JobDetail['visits'][number]): 'quiet' | 'warn' {
  if (visit.arrivalMocked === true) return 'warn';
  return visit.arrival.kind === 'away' ? 'warn' : 'quiet';
}

/**
 * One line of fact about where the handset was. Never a conclusion.
 *
 * The office reads this beside the signature when a client disputes an attendance, so it
 * says what was recorded and how well, and leaves the judgement to the person. ADR 0008
 * is the reasoning: a location corroborates an arrival, it never gates one, and nothing
 * in the system should read as though it did.
 */
function arrivalLine(visit: JobDetail['visits'][number]): string {
  const mocked = visit.arrivalMocked === true ? ' The device reported a mock location.' : '';

  switch (visit.arrival.kind) {
    case 'not_recorded':
      return 'Arrival location: none recorded.' + mocked;
    case 'site_not_located':
      return 'Arrival location recorded, but this site has no coordinates to compare it to.' + mocked;
    case 'at_site':
      return (
        `Arrival location ${formatMetres(visit.arrival.distanceM)} from the site` +
        `${accuracyNote(visit.arrival.accuracyM)}.` +
        mocked
      );
    case 'uncertain':
      return (
        `Arrival location ${formatMetres(visit.arrival.distanceM)} from the site` +
        `${accuracyNote(visit.arrival.accuracyM)} — too rough to confirm or contradict.` +
        mocked
      );
    case 'away': {
      // The floor is only worth saying where the accuracy is loose enough to make it tell
      // you something the distance did not: a fix 2 km out with 1.5 km of error is still
      // away, but only by 500 m, and that is the number a dispute turns on. At eight
      // metres of error it is the same fact twice, and a line that pads itself stops
      // being read. Half the distance is the line — below that the margin is noise.
      const { distanceM, nearestM, accuracyM } = visit.arrival;
      const floor =
        nearestM < distanceM / 2 ? `, at least ${formatMetres(nearestM)} away` : '';
      return (
        `Arrival location ${formatMetres(distanceM)} from the site${floor}` +
        `${accuracyNote(accuracyM)}.` +
        mocked
      );
    }
  }
}

function accuracyNote(accuracyM: number | null): string {
  return accuracyM === null ? ', accuracy unknown' : ` (±${formatMetres(accuracyM)})`;
}
