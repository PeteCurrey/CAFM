import Link from 'next/link';
import { requirePage } from '../../../../../server/auth';
import { listRestrictionOptions } from '../../../../../server/queries/people';
import { InviteForm } from './form';

export const metadata = { title: 'Add someone' };

export default async function NewPersonPage() {
  const options = await requirePage('user.manage', (db, ctx) =>
    listRestrictionOptions(db, ctx),
  );

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-2">
        <Link
          href="/settings/people"
          className="label text-[var(--color-ink-muted)] hover:text-[var(--color-accent)]"
        >
          ← People
        </Link>
        <h1 className="text-3xl">Add someone</h1>
        <p className="text-sm text-[var(--color-ink-muted)]">
          Creates their access and a password to hand over. Nothing is emailed — the
          password appears here once, and you give it to them however you were going to
          tell them they have an account.
        </p>
      </header>

      <InviteForm clients={options.clients} subcontractors={options.subcontractors} />
    </div>
  );
}
