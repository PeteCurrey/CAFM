import { notFound } from 'next/navigation';
import { requirePage } from '../../../../server/auth';
import { getOrganisationSettings } from '../../../../server/queries/settings';
import { SUPPORTED_TIMEZONES } from '../../../../server/services/settings';
import { OrganisationForm } from './form';

export const metadata = { title: 'Organisation' };

export default async function OrganisationPage() {
  const org = await requirePage('org.manage', (db, ctx) => getOrganisationSettings(db, ctx));
  if (!org) notFound();

  return (
    <div className="flex flex-col gap-8">
      <header>
        <h1 className="text-3xl">Organisation</h1>
        <p className="mt-1 text-sm text-[var(--color-ink-muted)]">
          Details that appear on client-facing documents, and the time zone every deadline
          is measured in.
        </p>
      </header>
      <OrganisationForm org={org} timezones={SUPPORTED_TIMEZONES} />
    </div>
  );
}
