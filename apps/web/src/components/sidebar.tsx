'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useState } from 'react';
import type { Route } from 'next';
import {
  CollapseIcon,
  ExpandIcon,
  JobsIcon,
  OrganisationIcon,
  PeopleIcon,
  PersonIcon,
  ScheduleIcon,
  SettingsIcon,
  SignOutIcon,
  SitesIcon,
} from './icons';
import { navCookie } from '../lib/nav-preference';

/**
 * The office navigation rail.
 *
 * A horizontal nav held three sections; it will not hold the twenty this system grows to,
 * which is why this is a rail. It collapses to icons for anyone who would rather have the
 * width — a dispatch board on a laptop is the case that wants it.
 *
 * Items arrive already filtered by permission on the server. Nothing here decides who may
 * see what: a hidden link is a courtesy, and the page behind it checks again.
 */

/**
 * Icons are addressed by key, not passed in.
 *
 * A server component cannot hand a function across the boundary, so the layout sends a
 * string and the mapping lives here.
 */
const ICONS = {
  jobs: JobsIcon,
  schedule: ScheduleIcon,
  sites: SitesIcon,
  settings: SettingsIcon,
  organisation: OrganisationIcon,
  person: PersonIcon,
  people: PeopleIcon,
} as const;

export type IconKey = keyof typeof ICONS;

export interface NavItem {
  href: Route;
  label: string;
  icon: IconKey;
  /** Marks the item active for any path beneath it, e.g. /settings/profile under /settings. */
  matchPrefix?: boolean;
}

export interface NavSection {
  /** Omitted on the first section: a heading above the first group is noise. */
  heading?: string;
  items: NavItem[];
}

export function Sidebar({
  sections,
  org,
  user,
  defaultCollapsed,
}: {
  sections: NavSection[];
  org: { name: string };
  user: { email: string; role: string };
  defaultCollapsed: boolean;
}) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(defaultCollapsed);

  const toggle = useCallback(() => {
    const next = !collapsed;
    setCollapsed(next);
    // Written straight to the cookie rather than through a server action: the rail should
    // move the instant it is clicked, and the server only needs to know in time for the
    // next render, so that it opens in the same state it closed in. The string itself is
    // built in `nav-preference`, which the server layout also reads, so the two cannot
    // drift apart.
    document.cookie = navCookie(next);
  }, [collapsed]);

  const isActive = (item: NavItem) =>
    item.matchPrefix === true
      ? pathname === item.href || pathname.startsWith(`${item.href}/`)
      : pathname === item.href;

  return (
    <aside
      className={[
        'sticky top-0 flex h-dvh shrink-0 flex-col border-r border-[var(--color-line)]',
        'bg-[var(--color-surface-raised)] transition-[width] duration-200 ease-out',
        collapsed ? 'w-[4.5rem]' : 'w-[15rem]',
      ].join(' ')}
    >
      <div
        className={[
          'flex h-[4.25rem] shrink-0 items-center border-b border-[var(--color-line)]',
          collapsed ? 'justify-center px-2' : 'px-5',
        ].join(' ')}
      >
        <Link
          href={'/jobs' as Route}
          className="flex min-w-0 items-center gap-3 text-sm uppercase tracking-[0.12em] text-[var(--color-ink)]"
          title={org.name}
        >
          {/* Collapsed, a sliced name reads as a mistake; a monogram reads as a mark. */}
          {collapsed ? (
            <span className="flex h-8 w-8 items-center justify-center rounded-[0.6rem] border border-[var(--color-line)] bg-[var(--color-surface)] text-xs tracking-normal">
              {monogram(org.name)}
            </span>
          ) : (
            <span className="truncate">{org.name}</span>
          )}
        </Link>
      </div>

      <nav aria-label="Main" className="flex-1 overflow-y-auto overflow-x-hidden py-3">
        {sections.map((section, index) => (
          <div key={section.heading ?? `section-${index}`} className="pb-2">
            {section.heading !== undefined && !collapsed && (
              <h2 className="label px-5 pb-1 pt-3">{section.heading}</h2>
            )}
            {/* Collapsed, a heading has nowhere to go; a hairline keeps the grouping. */}
            {section.heading !== undefined && collapsed && (
              <div className="mx-4 my-3 border-t border-[var(--color-line)]" />
            )}

            <ul>
              {section.items.map((item) => {
                const Icon = ICONS[item.icon];
                const active = isActive(item);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? 'page' : undefined}
                      title={collapsed ? item.label : undefined}
                      className={[
                        'mx-2 flex items-center gap-3 rounded-full py-2 text-sm transition-colors',
                        collapsed ? 'justify-center px-0' : 'px-3',
                        active
                          ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                          : 'text-[var(--color-ink-muted)] hover:bg-[var(--color-hover)] hover:text-[var(--color-ink)]',
                      ].join(' ')}
                    >
                      <Icon size={18} />
                      <span className={collapsed ? 'sr-only' : 'truncate'}>{item.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="shrink-0 border-t border-[var(--color-line)] p-2">
        <div
          className={[
            'flex items-center gap-3 rounded-[var(--radius-card)] px-3 py-2',
            collapsed ? 'justify-center px-0' : '',
          ].join(' ')}
          title={collapsed ? `${user.email} · ${user.role.toLowerCase()}` : undefined}
        >
          <span
            aria-hidden="true"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--color-line)] bg-[var(--color-surface)] text-[0.65rem] uppercase text-[var(--color-ink-muted)]"
          >
            {initials(user.email)}
          </span>
          {!collapsed && (
            <span className="flex min-w-0 flex-col leading-tight">
              <span className="truncate text-xs text-[var(--color-ink)]">{user.email}</span>
              <span className="label">{user.role.toLowerCase()}</span>
            </span>
          )}
        </div>

        <form action="/sign-in/out" method="post">
          <button
            type="submit"
            title={collapsed ? 'Sign out' : undefined}
            className={[
              'mt-1 flex w-full items-center gap-3 rounded-full py-2 text-sm',
              'text-[var(--color-ink-muted)] transition-colors',
              'hover:bg-[var(--color-hover)] hover:text-[var(--color-ink)]',
              collapsed ? 'justify-center px-0' : 'px-3',
            ].join(' ')}
          >
            <SignOutIcon size={18} />
            <span className={collapsed ? 'sr-only' : ''}>Sign out</span>
          </button>
        </form>

        <button
          type="button"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
          className={[
            'mt-1 flex w-full items-center gap-3 rounded-full py-2 text-sm',
            'text-[var(--color-ink-faint)] transition-colors',
            'hover:bg-[var(--color-hover)] hover:text-[var(--color-ink)]',
            collapsed ? 'justify-center px-0' : 'px-3',
          ].join(' ')}
        >
          {collapsed ? <ExpandIcon size={18} /> : <CollapseIcon size={18} />}
          <span className={collapsed ? 'sr-only' : ''}>Collapse</span>
        </button>
      </div>
    </aside>
  );
}

/**
 * Initials from the email, not the name.
 *
 * `getMembership` is the one query allowed to use `adminDb`, and widening it with a join
 * to fetch a display name for an avatar is not worth a row on every page render. The
 * local part splits on the separators people actually use.
 */
/**
 * A short mark for the organisation.
 *
 * Two letters where the name has two words, one where it does not — "EntireFM" as "EN"
 * looks like text that failed to fit, where "E" looks deliberate.
 */
function monogram(name: string): string {
  const words = name.trim().split(/\s+/u).filter((word) => word.length > 0);
  if (words.length >= 2) {
    return `${words[0]?.[0] ?? ''}${words[1]?.[0] ?? ''}`.toUpperCase();
  }
  return (words[0]?.[0] ?? '?').toUpperCase();
}

function initials(email: string): string {
  const local = email.split('@')[0] ?? email;
  const parts = local.split(/[._\-+]+/u).filter((part) => part.length > 0);
  const first = parts[0]?.[0] ?? '?';
  const last = parts.length > 1 ? parts.at(-1)?.[0] ?? '' : '';
  return `${first}${last}`.toUpperCase();
}
