import Link from 'next/link';
import { requirePage } from '../../../../server/auth';
import { listPeople } from '../../../../server/queries/settings';
import { getOrgSummary } from '../../../../server/queries/org';
import { Card } from '../../../../components/badges';
import { formatDay } from '../../../../components/time';
import { ROLE_LABEL } from '../../../../lib/vocabulary';

export const metadata = { title: 'People' };

export default async function PeoplePage() {
  const { people, org } = await requirePage('user.manage', async (db, ctx) => ({
    people: await listPeople(db, ctx),
    org: await getOrgSummary(db, ctx),
  }));

  const active = people.filter((person) => person.isActive).length;

  return (
    <div className="flex flex-col gap-8">
      <header className="flex items-start justify-between gap-6">
        <div>
          <h1 className="text-3xl">
            People{' '}
            <span className="text-base text-[var(--color-ink-muted)]">
              {active} with access · {people.length} total
            </span>
          </h1>
          <p className="mt-1 text-sm text-[var(--color-ink-muted)]">
            Everyone who can sign in to {org.name}. Access is granted by role; what each
            role can do is fixed in the system rather than configured here.
          </p>
        </div>
        <Link
          href="/settings/people/new"
          className="shrink-0 rounded-full bg-[var(--color-accent)] px-6 py-2.5 text-sm text-white"
        >
          Add someone
        </Link>
      </header>

      <Card className="overflow-hidden p-0">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[var(--color-line)] text-left">
              <th className="label px-5 py-3">Name</th>
              <th className="label px-5 py-3">Role</th>
              <th className="label px-5 py-3">Restricted to</th>
              <th className="label px-5 py-3">Since</th>
              <th className="label px-5 py-3">Access</th>
              <th className="px-5 py-3" />
            </tr>
          </thead>
          <tbody>
            {people.map((person) => (
              <tr
                key={person.membershipId}
                className="border-b border-[var(--color-line)] last:border-0"
              >
                <td className="px-5 py-4">
                  <span className="text-[var(--color-ink)]">{person.name}</span>
                  {person.isYou && (
                    <span className="ml-2 text-xs text-[var(--color-ink-faint)]">you</span>
                  )}
                  <span className="block text-xs text-[var(--color-ink-muted)]">
                    {person.email}
                  </span>
                </td>
                <td className="px-5 py-4">{ROLE_LABEL[person.role]}</td>
                <td className="px-5 py-4 text-[var(--color-ink-muted)]">
                  {person.clientName ?? person.subcontractorName ?? '—'}
                </td>
                <td className="data px-5 py-4 text-[var(--color-ink-muted)]">
                  {person.joinedAt
                    ? formatDay(person.joinedAt, org.timezone)
                    : 'Invited, not yet joined'}
                </td>
                <td className="px-5 py-4">
                  {person.isActive ? (
                    <span className="text-[var(--color-ink-muted)]">Active</span>
                  ) : (
                    <span className="text-[var(--color-ink-faint)]">Withdrawn</span>
                  )}
                </td>
                <td className="px-5 py-4 text-right">
                  <Link
                    href={`/settings/people/${person.membershipId}`}
                    className="text-sm text-[var(--color-accent)]"
                  >
                    Manage
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <p className="text-xs text-[var(--color-ink-muted)]">
        Withdrawn memberships stay listed, because who <em>used</em> to have access is the
        question an auditor asks. Changing an email address, and inviting by email rather
        than by handing over a password, arrive with the identity provider.
      </p>
    </div>
  );
}
