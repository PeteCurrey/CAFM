import { requireContext } from '../../../../server/auth';
import { loadJobPicklists } from '../../../../server/queries/picklists';
import { NewJobForm } from './form';

export const metadata = { title: 'New job' };
export const dynamic = 'force-dynamic';

export default async function NewJobPage() {
  const { sites, assets } = await requireContext('job.write', (db, ctx) =>
    loadJobPicklists(db, ctx),
  );

  return (
    <div className="flex flex-col gap-8 pt-4">
      <div>
        <h1 className="text-3xl font-extralight tracking-tight">Raise a job</h1>
        <p className="mt-1 text-sm text-[var(--color-ink-muted)]">
          The SLA clock starts the moment this is saved.
        </p>
      </div>
      <NewJobForm sites={sites} assets={assets} />
    </div>
  );
}
