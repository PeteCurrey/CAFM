'use client';

import Link from 'next/link';
import { useActionState, useId, useState } from 'react';
import type { MembershipRole } from '../../../../../../generated/prisma/enums';
import { Card } from '../../../../../components/badges';
import { FormRow, SubmitButton, field } from '../../../../../components/form';
import { ROLES, ROLE_LABEL } from '../../../../../lib/vocabulary';
import { invitePersonAction } from '../actions';

/**
 * Adding a person.
 *
 * The form stops existing once it has succeeded, replaced by the password. That is
 * deliberate: the one thing that must not happen is an administrator pressing the button,
 * seeing "Saved." and navigating away without the only copy of the password that will
 * ever exist.
 */
export function InviteForm({
  clients,
  subcontractors,
}: {
  clients: readonly { id: string; name: string }[];
  subcontractors: readonly { id: string; name: string }[];
}) {
  const [state, action, pending] = useActionState(invitePersonAction, undefined);
  const [role, setRole] = useState<MembershipRole>('ENGINEER');
  const ids = {
    name: useId(), email: useId(), role: useId(),
    client: useId(), subcontractor: useId(),
  };

  if (state?.ok === true) {
    return (
      <Card className="flex max-w-xl flex-col gap-5 p-6">
        <h2 className="text-lg">{state.name} can sign in</h2>

        {state.initialPassword === undefined || state.initialPassword === null ? (
          <p className="text-sm text-[var(--color-ink-muted)]">
            {state.identityExisted === true
              ? 'They already had an account on this system and keep the password they use for it. Nothing has been changed about their sign-in — they will see this organisation the next time they sign in.'
              : 'Their password is already set.'}
          </p>
        ) : (
          <div className="flex flex-col gap-2 rounded-[var(--radius-card)] border border-[var(--color-accent)] p-5">
            <span className="label">Password</span>
            <code className="data text-xl tracking-wide">{state.initialPassword}</code>
            <p className="text-xs text-[var(--color-ink-muted)]">
              Read it to them now. It is not stored anywhere and will not be shown again;
              reloading this page loses it. Ask them to change it in Your details once they
              are in.
            </p>
          </div>
        )}

        <div className="flex gap-4">
          <Link
            href={`/settings/people/${state.membershipId}`}
            className="rounded-full bg-[var(--color-accent)] px-6 py-2.5 text-sm text-white"
          >
            Open their record
          </Link>
          <Link
            href="/settings/people"
            className="rounded-full border border-[var(--color-line)] px-6 py-2.5 text-sm"
          >
            Back to people
          </Link>
        </div>
      </Card>
    );
  }

  return (
    <form action={action} className="flex max-w-xl flex-col gap-6">
      <FormRow label="Name" htmlFor={ids.name}>
        <input
          id={ids.name}
          name="name"
          required
          maxLength={120}
          autoComplete="off"
          className={field}
        />
      </FormRow>

      <FormRow
        label="Email"
        htmlFor={ids.email}
        hint="Their sign-in address. If they already work for another organisation on this system, their existing account is used and their password is left alone."
      >
        <input
          id={ids.email}
          name="email"
          type="email"
          required
          maxLength={320}
          autoComplete="off"
          className={field}
        />
      </FormRow>

      <FormRow label="Role" htmlFor={ids.role}>
        <select
          id={ids.role}
          name="role"
          value={role}
          onChange={(event) => setRole(event.target.value as MembershipRole)}
          className={field}
        >
          {ROLES.map((option) => (
            <option key={option} value={option}>
              {ROLE_LABEL[option]}
            </option>
          ))}
        </select>
      </FormRow>

      {role === 'CLIENT' && (
        <FormRow
          label="Client"
          htmlFor={ids.client}
          hint="They will see this client's sites, jobs and evidence, and nothing else."
        >
          <select id={ids.client} name="clientId" defaultValue="" required className={field}>
            <option value="">Choose a client…</option>
            {clients.map((client) => (
              <option key={client.id} value={client.id}>
                {client.name}
              </option>
            ))}
          </select>
        </FormRow>
      )}

      {role === 'SUBCONTRACTOR' && (
        <FormRow
          label="Subcontractor"
          htmlFor={ids.subcontractor}
          hint="They will see the visits assigned to this firm, and nothing else."
        >
          <select
            id={ids.subcontractor}
            name="subcontractorId"
            defaultValue=""
            required
            className={field}
          >
            <option value="">Choose a subcontractor…</option>
            {subcontractors.map((sub) => (
              <option key={sub.id} value={sub.id}>
                {sub.name}
              </option>
            ))}
          </select>
        </FormRow>
      )}

      <div className="flex items-center gap-4">
        <SubmitButton pending={pending} label="Add them" pendingLabel="Adding…" />
        {state?.ok === false && (
          <p role="status" className="text-sm text-[var(--color-breached)]">
            {state.error}
          </p>
        )}
      </div>
    </form>
  );
}
