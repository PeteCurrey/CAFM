import { notFound } from 'next/navigation';
import { requireMemberPage } from '../../../../server/auth';
import { getOwnProfile } from '../../../../server/queries/settings';
import { PasswordForm, ProfileForm } from './form';

export const metadata = { title: 'Your details' };

export default async function ProfilePage() {
  const profile = await requireMemberPage((db, ctx) => getOwnProfile(db, ctx));
  if (!profile) notFound();

  return (
    <div className="flex flex-col gap-8">
      <header>
        <h1 className="text-3xl">Your details</h1>
        <p className="mt-1 text-sm text-[var(--color-ink-muted)]">
          How you appear to colleagues and clients across the system.
        </p>
      </header>
      <ProfileForm profile={profile} />
      <PasswordForm />
    </div>
  );
}
