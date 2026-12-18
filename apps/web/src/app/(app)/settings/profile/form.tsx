'use client';

import { useActionState, useId } from 'react';
import { changePasswordAction, saveProfileAction } from './actions';
import { Card } from '../../../../components/badges';
import { FormBanner, FormRow, SubmitButton, field } from '../../../../components/form';
import type { OwnProfile } from '../../../../server/queries/settings';

export function ProfileForm({ profile }: { profile: OwnProfile }) {
  const [state, action, pending] = useActionState(saveProfileAction, undefined);
  const ids = { name: useId(), phone: useId(), email: useId() };

  return (
    <form action={action} className="flex max-w-xl flex-col gap-6">
      <FormRow label="Name" htmlFor={ids.name}>
        <input
          id={ids.name}
          name="name"
          defaultValue={profile.name}
          required
          maxLength={120}
          className={field}
        />
      </FormRow>

      <FormRow
        label="Email"
        htmlFor={ids.email}
        hint="Your sign-in address. Changing it is handled by the identity provider, not here."
      >
        <input
          id={ids.email}
          defaultValue={profile.email}
          disabled
          className={`${field} text-[var(--color-ink-muted)]`}
        />
      </FormRow>

      <FormRow
        label="Phone"
        htmlFor={ids.phone}
        hint="Used when a dispatcher needs to reach you about a job in progress."
      >
        <input
          id={ids.phone}
          name="phone"
          type="tel"
          defaultValue={profile.phone ?? ''}
          maxLength={40}
          className={field}
        />
      </FormRow>

      <div className="flex items-center gap-4">
        <SubmitButton pending={pending} label="Save details" />
        <FormBanner state={state} />
      </div>
    </form>
  );
}

/**
 * Change your own password.
 *
 * Separate form, separate action, separate button. Folding it into "Save details" would
 * mean one submit that sometimes signs every other device out, and nobody can press that
 * button knowing what it will do.
 */
export function PasswordForm() {
  const [state, action, pending] = useActionState(changePasswordAction, undefined);
  const ids = { current: useId(), next: useId(), confirm: useId() };

  return (
    <Card className="flex max-w-xl flex-col gap-6 p-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg">Password</h2>
        <p className="text-sm text-[var(--color-ink-muted)]">
          Changing it signs out every other device you are signed in on, here and on the
          engineer app. This browser stays signed in.
        </p>
      </div>

      <form action={action} className="flex flex-col gap-6">
        <FormRow label="Current password" htmlFor={ids.current}>
          <input
            id={ids.current}
            name="current"
            type="password"
            required
            autoComplete="current-password"
            maxLength={1024}
            className={field}
          />
        </FormRow>

        <FormRow
          label="New password"
          htmlFor={ids.next}
          hint="At least twelve characters. Length is what counts — three or four unrelated words beat a short one with symbols in it."
        >
          <input
            id={ids.next}
            name="next"
            type="password"
            required
            minLength={12}
            autoComplete="new-password"
            maxLength={1024}
            className={field}
          />
        </FormRow>

        <FormRow label="New password again" htmlFor={ids.confirm}>
          <input
            id={ids.confirm}
            name="confirm"
            type="password"
            required
            minLength={12}
            autoComplete="new-password"
            maxLength={1024}
            className={field}
          />
        </FormRow>

        <div className="flex items-center gap-4">
          <SubmitButton pending={pending} label="Change password" pendingLabel="Changing…" />
          <FormBanner state={state} />
        </div>
      </form>
    </Card>
  );
}
