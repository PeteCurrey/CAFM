import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getSession, requirePage } from '../../../../../server/auth';
import { getPersonDetail, listRestrictionOptions } from '../../../../../server/queries/people';
import { getOrgSummary } from '../../../../../server/queries/org';
import { Card, Field } from '../../../../../components/badges';
import { formatDay, formatInstant } from '../../../../../components/time';
import { ROLE_LABEL } from '../../../../../lib/vocabulary';
import { AccessPanel, DevicesPanel, PasswordPanel, RolePanel } from './panels';

export const metadata = { title: 'Person' };

export default async function PersonPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const data = await requirePage('user.manage', async (db, ctx) => ({
    person: await getPersonDetail(db, ctx, id),
    options: await listRestrictionOptions(db, ctx),
    org: await getOrgSummary(db, ctx),
  }));

  // Null covers both "no such membership" and "a membership in another tenant", because
  // row-level security cannot tell us which and the browser must not be told either.
  if (data.person === null) notFound();
  const { person, options, org } = data;

  // Which row is the browser reading this. The session list is otherwise a set of
  // near-identical rows, and "sign out this device" on the wrong one is a locked-out
  // administrator.
  const session = await getSession();

  // Read once, for both the lock and the session expiries below. The lint rule that
  // objects to `Date.now()` inside the tree is right to: two reads could disagree, and a
  // row that is live in one expression and expired in the next renders a button that
  // refuses itself.
  const now = new Date();

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-2">
        <Link
          href="/settings/people"
          className="label text-[var(--color-ink-muted)] hover:text-[var(--color-accent)]"
        >
          ← People
        </Link>
        <h1 className="text-3xl">
          {person.name}
          {person.isYou && (
            <span className="ml-3 align-middle text-base text-[var(--color-ink-faint)]">you</span>
          )}
        </h1>
        <p className="text-sm text-[var(--color-ink-muted)]">
          {person.email}
          {person.phone !== null && <span> · {person.phone}</span>}
        </p>
      </header>

      <Card className="grid gap-6 p-6 sm:grid-cols-4">
        <Field label="Role">{ROLE_LABEL[person.role]}</Field>
        <Field label="Access">
          {person.isActive ? (
            'Active'
          ) : (
            <span className="text-[var(--color-breached)]">Withdrawn</span>
          )}
        </Field>
        <Field label="Invited">{formatDay(person.invitedAt, org.timezone)}</Field>
        <Field label="First signed in">
          {person.joinedAt === null ? (
            <span className="text-[var(--color-ink-muted)]">Not yet</span>
          ) : (
            formatDay(person.joinedAt, org.timezone)
          )}
        </Field>
      </Card>

      <RolePanel
        membershipId={person.membershipId}
        role={person.role}
        clientId={person.clientId}
        subcontractorId={person.subcontractorId}
        clients={options.clients}
        subcontractors={options.subcontractors}
        disabled={person.isYou}
      />

      <PasswordPanel
        membershipId={person.membershipId}
        name={person.name}
        hasPassword={person.credential.hasPassword}
        lastSignInAt={
          person.credential.lastSignInAt === null
            ? null
            : formatInstant(person.credential.lastSignInAt, org.timezone)
        }
        lockedUntil={
          person.credential.lockedUntil === null ||
          person.credential.lockedUntil <= now
            ? null
            : formatInstant(person.credential.lockedUntil, org.timezone)
        }
        failedAttempts={person.credential.failedAttempts}
        disabled={person.isYou}
      />

      <DevicesPanel
        membershipId={person.membershipId}
        currentSessionId={session?.sessionId ?? null}
        sessions={person.sessions.map((row) => ({
          sessionId: row.sessionId,
          kind: row.kind,
          deviceName: row.deviceName,
          lastSeenAt: formatInstant(row.lastSeenAt, org.timezone),
          expiresAt: formatInstant(row.expiresAt, org.timezone),
          revokedAt: row.revokedAt === null ? null : formatInstant(row.revokedAt, org.timezone),
          revokedReason: row.revokedReason,
          expired: row.revokedAt === null && row.expiresAt <= now,
        }))}
      />

      <AccessPanel
        membershipId={person.membershipId}
        name={person.name}
        isActive={person.isActive}
        disabled={person.isYou}
      />
    </div>
  );
}
