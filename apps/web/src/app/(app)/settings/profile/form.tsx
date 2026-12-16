'use client';

import { useActionState, useId } from 'react';
import { saveProfileAction } from './actions';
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
