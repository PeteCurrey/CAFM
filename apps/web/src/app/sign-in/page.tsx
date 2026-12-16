import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { adminDb } from '../../server/db';

/**
 * Development sign-in.
 *
 * Phase 1 needs the office screens to be openable before an identity provider is chosen.
 * This route exists only outside production: it lists the seeded memberships and sets the
 * `CAFM_DEV_SESSION` cookie that `getSession` reads. In production it 404s, and
 * `getSession` ignores the cookie regardless, so there are two independent reasons it
 * cannot become a way in.
 *
 * TODO(phase-1): replace with the real provider; the contract is `Session`, nothing more.
 */

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Sign in' };

async function signIn(formData: FormData) {
  'use server';
  if (process.env.NODE_ENV === 'production') throw new Error('Not available');

  const membershipId = String(formData.get('membershipId') ?? '');
  const membership = await adminDb.membership.findFirstOrThrow({
    where: { id: membershipId, isActive: true },
    select: { orgId: true, userId: true, user: { select: { email: true } } },
  });

  const value = Buffer.from(
    JSON.stringify({
      userId: membership.userId,
      orgId: membership.orgId,
      email: membership.user.email,
    }),
  ).toString('base64url');

  const jar = await cookies();
  jar.set('CAFM_DEV_SESSION', value, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 12,
  });

  redirect('/jobs');
}

export default async function SignInPage() {
  if (process.env.NODE_ENV === 'production') {
    const { notFound } = await import('next/navigation');
    notFound();
  }

  const memberships = await adminDb.membership.findMany({
    where: { isActive: true },
    select: {
      id: true,
      role: true,
      org: { select: { name: true } },
      user: { select: { name: true, email: true } },
      client: { select: { name: true } },
    },
    orderBy: [{ org: { name: 'asc' } }, { role: 'asc' }],
  });

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col justify-center gap-6 px-6">
      <div>
        <h1 className="text-3xl font-extralight tracking-tight">Sign in</h1>
        <p className="mt-1 text-sm text-[var(--color-ink-muted)]">
          Development only. Pick a membership to act as — the role and tenant decide what
          the rest of the application will let you see.
        </p>
      </div>

      {memberships.length === 0 ? (
        <p className="text-sm text-[var(--color-ink-muted)]">
          No memberships. Run <code className="data rounded bg-[var(--color-surface-sunken)] px-1.5 py-0.5">npm run db:seed</code>.
        </p>
      ) : (
        <ul className="divide-y divide-[var(--color-line)] overflow-hidden rounded-[var(--radius-card)] border border-[var(--color-line)]">
          {memberships.map((m) => (
            <li key={m.id} className="bg-[var(--color-surface-raised)]">
              <form action={signIn}>
                <input type="hidden" name="membershipId" value={m.id} />
                <button
                  type="submit"
                  className="flex w-full items-center gap-3 px-5 py-4 text-left transition-colors hover:bg-[var(--color-hover)]"
                >
                  <span className="flex-1">
                    <span className="block text-sm">{m.user.name ?? m.user.email}</span>
                    <span className="block text-xs text-[var(--color-ink-muted)]">
                      {m.org.name}
                      {m.client ? ` · ${m.client.name}` : ''}
                    </span>
                  </span>
                  <span className="rounded-full border border-[var(--color-line)] px-3 py-0.5 text-xs uppercase tracking-[0.08em] text-[var(--color-ink-muted)]">
                    {m.role.toLowerCase()}
                  </span>
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
