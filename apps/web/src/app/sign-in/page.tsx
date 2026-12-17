import { redirect } from 'next/navigation';
import { getSession } from '../../server/auth';
import { SignInForm } from './form';

/**
 * Sign in.
 *
 * Email and password against the `credential` table, which mints a row in `session` and
 * hands the browser an opaque token. There is no development bypass: an earlier build
 * accepted a hand-made `CAFM_DEV_SESSION` cookie so the office screens could be opened
 * before identity existed, and that is gone — a second way in is a second thing to get
 * wrong, and the seed now sets real passwords instead.
 */

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Sign in' };

export default async function SignInPage() {
  // Already signed in: the form would only be a way to end up with two sessions.
  if (await getSession()) redirect('/jobs');

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-8 px-6">
      <div>
        <p className="label">EntireCAFM</p>
        <h1 className="mt-2 text-3xl font-extralight tracking-tight">Sign in</h1>
        <p className="mt-2 text-sm text-[var(--color-ink-muted)]">
          Your account is tied to one organisation at a time. Which one you are in decides
          what the rest of the system will show you.
        </p>
      </div>

      <div className="rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)] p-6">
        <SignInForm />
      </div>

      <p className="text-xs text-[var(--color-ink-muted)]">
        Lost your password? An administrator at your organisation can set a new one. Reset
        by email is not available yet.
      </p>
    </main>
  );
}
