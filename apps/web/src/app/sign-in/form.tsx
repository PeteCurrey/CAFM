'use client';

import { useActionState, useId } from 'react';
import { signInAction } from './actions';
import { FormBanner, FormRow, SubmitButton, field } from '../../components/form';

export function SignInForm() {
  const [state, action, pending] = useActionState(signInAction, undefined);
  const ids = { email: useId(), password: useId() };

  return (
    <form action={action} className="flex flex-col gap-6">
      <FormRow label="Email" htmlFor={ids.email}>
        <input
          id={ids.email}
          name="email"
          type="email"
          autoComplete="username"
          autoFocus
          required
          maxLength={320}
          className={field}
        />
      </FormRow>

      <FormRow label="Password" htmlFor={ids.password}>
        <input
          id={ids.password}
          name="password"
          type="password"
          autoComplete="current-password"
          required
          maxLength={1024}
          className={field}
        />
      </FormRow>

      <div className="flex flex-col gap-3">
        <SubmitButton pending={pending} label="Sign in" pendingLabel="Signing in…" />
        <FormBanner state={state} />
      </div>
    </form>
  );
}
