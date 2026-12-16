import Link from 'next/link';
import type { Route } from 'next';

/** Shown when there is no session, or the membership is no longer active. */
export default function Unauthorized() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-4 px-8">
      <p className="label">401</p>
      <h1 className="text-3xl">Please sign in</h1>
      <p className="text-sm text-[var(--color-ink-muted)]">
        Your session has ended, or your access to this organisation has been withdrawn.
      </p>
      <Link
        href={'/sign-in' as Route}
        className="mt-2 self-start rounded-full bg-[var(--color-accent)] px-6 py-2.5 text-sm text-white"
      >
        Sign in
      </Link>
    </main>
  );
}
