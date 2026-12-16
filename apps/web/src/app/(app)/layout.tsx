import Link from 'next/link';
import type { Route } from 'next';
import { redirect } from 'next/navigation';
import { canAny, getMembership, getSession, requireContextAny } from '../../server/auth';
import { getOrgSummary } from '../../server/queries/org';
import { NavLink } from '../../components/nav-link';
import { JOB_READ_ANY, type Permission } from '@cafm/domain/permissions';

/**
 * The office shell.
 *
 * Navigation is built from permissions, not from role names. A link the caller cannot use
 * is not rendered — and the page behind it checks again, because a hidden link is a
 * courtesy and never a control.
 */

const NAV: { href: Route; label: string; permissions: readonly Permission[] }[] = [
  { href: '/jobs', label: 'Jobs', permissions: JOB_READ_ANY },
  { href: '/schedule', label: 'Schedule', permissions: ['job.dispatch'] },
  { href: '/sites', label: 'Sites', permissions: ['site.read'] },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session) redirect('/sign-in');

  const membership = await getMembership();
  if (!membership) redirect('/sign-in?reason=no-membership');

  const org = await requireContextAny(JOB_READ_ANY, (db, ctx) => getOrgSummary(db, ctx));

  const visible: typeof NAV = [];
  for (const item of NAV) {
    if (await canAny(item.permissions)) visible.push(item);
  }

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-10 bg-[var(--color-surface)]/85 backdrop-blur">
        <div className="mx-auto flex max-w-[110rem] items-center gap-6 px-8 py-4">
          <Link
            href="/jobs"
            className="text-sm tracking-[0.12em] uppercase text-[var(--color-ink)]"
          >
            {org.name}
          </Link>

          <nav className="flex items-center gap-1 rounded-full border border-[var(--color-line)] bg-[var(--color-surface-raised)] p-1 text-sm">
            {visible.map((item) => (
              <NavLink key={item.href} href={item.href} label={item.label} />
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-4 text-xs text-[var(--color-ink-muted)]">
            <span className="flex flex-col items-end leading-tight">
              <span className="text-[var(--color-ink)]">{session.email}</span>
              <span className="tracking-[0.08em] uppercase">{membership.role.toLowerCase()}</span>
            </span>
            <form action="/sign-in/out" method="post">
              <button
                type="submit"
                className="rounded-full border border-[var(--color-line)] bg-[var(--color-surface-raised)] px-4 py-1.5 transition-colors hover:bg-[var(--color-hover)]"
              >
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-[110rem] px-8 pb-12 pt-2">{children}</main>
    </div>
  );
}
