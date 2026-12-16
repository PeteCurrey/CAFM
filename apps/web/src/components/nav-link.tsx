'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { Route } from 'next';

/**
 * A nav item that knows whether it is the section you are in.
 *
 * Client-side only because it reads the path; it carries no data of its own, so there is
 * nothing here that a server render would have had to authorise.
 */
export function NavLink({ href, label }: { href: Route; label: string }) {
  const pathname = usePathname();
  const active = pathname === href || pathname.startsWith(`${href}/`);

  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={`rounded-full px-4 py-1.5 transition-colors ${
        active
          ? 'bg-[var(--color-ink)] text-[var(--color-surface-raised)]'
          : 'text-[var(--color-ink-muted)] hover:bg-[var(--color-hover)] hover:text-[var(--color-ink)]'
      }`}
    >
      {label}
    </Link>
  );
}
