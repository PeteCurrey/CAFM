import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { canAny, getMembership, getSession, requireContextAny } from '../../server/auth';
import { getOrgSummary } from '../../server/queries/org';
import { Sidebar, type NavSection } from '../../components/sidebar';
import { JOB_READ_ANY, type Permission } from '@cafm/domain/permissions';
import type { NavItem } from '../../components/sidebar';
import { NAV_COOKIE, isCollapsed } from '../../lib/nav-preference';

/**
 * The office shell.
 *
 * Navigation is built from permissions, not from role names. A link the caller cannot use
 * is not rendered — and the page behind it checks again, because a hidden link is a
 * courtesy and never a control.
 */

interface NavSpec {
  heading?: string;
  items: (NavItem & { permissions: readonly Permission[] })[];
}

const NAV: NavSpec[] = [
  {
    items: [
      { href: '/jobs', label: 'Jobs', icon: 'jobs', permissions: JOB_READ_ANY },
      { href: '/schedule', label: 'Schedule', icon: 'schedule', permissions: ['job.dispatch'] },
      { href: '/sites', label: 'Sites', icon: 'sites', permissions: ['site.read'] },
    ],
  },
  {
    heading: 'Settings',
    items: [
      // Everyone can reach their own details; there is no permission for being yourself.
      { href: '/settings/profile', label: 'Your details', icon: 'person', permissions: [] },
      { href: '/settings/people', label: 'People', icon: 'people', permissions: ['user.manage'] },
      {
        href: '/settings/organisation',
        label: 'Organisation',
        icon: 'organisation',
        permissions: ['org.manage'],
      },
    ],
  },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session) redirect('/sign-in');

  const membership = await getMembership();
  if (!membership) redirect('/sign-in?reason=no-membership');

  const org = await requireContextAny(JOB_READ_ANY, (db, ctx) => getOrgSummary(db, ctx));

  const sections: NavSection[] = [];
  for (const section of NAV) {
    const items: NavItem[] = [];
    for (const { permissions, ...item } of section.items) {
      if (permissions.length === 0 || (await canAny(permissions))) items.push(item);
    }
    if (items.length > 0) {
      sections.push(section.heading === undefined ? { items } : { heading: section.heading, items });
    }
  }

  // Read server-side so the rail renders at its real width on the first paint. Deciding
  // this on the client would show every page a flash of the wrong layout.
  const jar = await cookies();
  const collapsed = isCollapsed(jar.get(NAV_COOKIE)?.value);

  return (
    <div className="flex min-h-dvh">
      <Sidebar
        sections={sections}
        org={{ name: org.name }}
        user={{ email: session.email, role: membership.role }}
        defaultCollapsed={collapsed}
      />
      <main className="min-w-0 flex-1 px-8 pb-12 pt-6">
        <div className="mx-auto max-w-[95rem]">{children}</div>
      </main>
    </div>
  );
}
