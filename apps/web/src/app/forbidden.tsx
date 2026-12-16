import Link from 'next/link';
import type { Route } from 'next';

/**
 * Shown when a signed-in person reaches something their role does not cover.
 *
 * It names the thing rather than hiding it: this is an internal tool, and an engineer who
 * finds Organisation settings is better served by "your role does not include this" than
 * by a page pretending not to exist.
 */
export default function Forbidden() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-4 px-8">
      <p className="label">403</p>
      <h1 className="text-3xl">That is not yours to open</h1>
      <p className="text-sm text-[var(--color-ink-muted)]">
        Your role does not include this screen. If you need it, whoever administers your
        organisation can change your role.
      </p>
      <Link
        href={'/jobs' as Route}
        className="mt-2 self-start rounded-full bg-[var(--color-accent)] px-6 py-2.5 text-sm text-white"
      >
        Back to jobs
      </Link>
    </main>
  );
}
