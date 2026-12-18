'use client';

import { useActionState, useId, useState } from 'react';
import type { MembershipRole, SessionKind } from '../../../../../../generated/prisma/enums';
import { Card } from '../../../../../components/badges';
import { FormBanner, FormRow, SubmitButton, field } from '../../../../../components/form';
import { ROLES, ROLE_LABEL } from '../../../../../lib/vocabulary';
import {
  changeRoleAction,
  resetPasswordAction,
  setAccessAction,
  signOutDeviceAction,
  signOutEverywhereAction,
} from '../actions';

/**
 * The four things an administrator does to a colleague's access.
 *
 * Each is its own form with its own result, rather than one page-wide save. These are
 * not edits to a record — they are actions with consequences that differ in kind, and a
 * single "Save" that might have set a password, changed a role and signed a phone out is
 * a button nobody will press confidently.
 *
 * Every panel is disabled on your own record. The reasons are in the services; the
 * screen repeats them in a sentence rather than letting someone press a button that is
 * always going to be refused.
 */

function PanelHeading({ title, note }: { title: string; note: string }) {
  return (
    <div className="flex flex-col gap-1">
      <h2 className="text-lg">{title}</h2>
      <p className="text-sm text-[var(--color-ink-muted)]">{note}</p>
    </div>
  );
}

export function RolePanel({
  membershipId,
  role,
  clientId,
  subcontractorId,
  clients,
  subcontractors,
  disabled,
}: {
  membershipId: string;
  role: MembershipRole;
  clientId: string | null;
  subcontractorId: string | null;
  clients: readonly { id: string; name: string }[];
  subcontractors: readonly { id: string; name: string }[];
  disabled: boolean;
}) {
  const [state, action, pending] = useActionState(changeRoleAction, undefined);
  const [chosen, setChosen] = useState<MembershipRole>(role);
  const ids = { role: useId(), client: useId(), subcontractor: useId() };

  return (
    <Card className="flex flex-col gap-6 p-6">
      <PanelHeading
        title="Role"
        note="What they may do here. Roles are fixed in the system; what each one can reach is not configured per person."
      />

      <form action={action} className="flex max-w-xl flex-col gap-6">
        <input type="hidden" name="membershipId" value={membershipId} />

        <FormRow label="Role" htmlFor={ids.role}>
          <select
            id={ids.role}
            name="role"
            value={chosen}
            onChange={(event) => setChosen(event.target.value as MembershipRole)}
            disabled={disabled}
            className={field}
          >
            {ROLES.map((option) => (
              <option key={option} value={option}>
                {ROLE_LABEL[option]}
              </option>
            ))}
          </select>
        </FormRow>

        {/*
          Shown only for the roles that need one, and required there: a CLIENT membership
          with no client sees nothing at all, which looks like access and is not.
        */}
        {chosen === 'CLIENT' && (
          <FormRow
            label="Client"
            htmlFor={ids.client}
            hint="They will see this client's sites, jobs and evidence, and nothing else."
          >
            <select
              id={ids.client}
              name="clientId"
              defaultValue={clientId ?? ''}
              disabled={disabled}
              className={field}
            >
              <option value="">Choose a client…</option>
              {clients.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                </option>
              ))}
            </select>
          </FormRow>
        )}

        {chosen === 'SUBCONTRACTOR' && (
          <FormRow
            label="Subcontractor"
            htmlFor={ids.subcontractor}
            hint="They will see the visits assigned to this firm, and nothing else."
          >
            <select
              id={ids.subcontractor}
              name="subcontractorId"
              defaultValue={subcontractorId ?? ''}
              disabled={disabled}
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

        {disabled ? (
          <p className="text-sm text-[var(--color-ink-muted)]">
            Another administrator has to change your own role — demoting yourself would
            take this screen away with no way back.
          </p>
        ) : (
          <div className="flex items-center gap-4">
            <SubmitButton pending={pending} label="Change role" />
            <FormBanner state={state} />
          </div>
        )}
      </form>
    </Card>
  );
}

export function PasswordPanel({
  membershipId,
  name,
  hasPassword,
  lastSignInAt,
  lockedUntil,
  failedAttempts,
  disabled,
}: {
  membershipId: string;
  name: string;
  hasPassword: boolean;
  lastSignInAt: string | null;
  lockedUntil: string | null;
  failedAttempts: number;
  disabled: boolean;
}) {
  const [state, action, pending] = useActionState(resetPasswordAction, undefined);

  return (
    <Card className="flex flex-col gap-6 p-6">
      <PanelHeading
        title="Password"
        note="Nothing is emailed. A new password is shown here once, for you to hand over, and every device they are signed in on is signed out."
      />

      <dl className="grid gap-6 sm:grid-cols-3">
        <div className="flex flex-col gap-0.5">
          <span className="label">Password</span>
          <span className="text-sm">
            {hasPassword ? 'Set' : <span className="text-[var(--color-breached)]">Never set</span>}
          </span>
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="label">Last signed in</span>
          <span className="data text-sm">{lastSignInAt ?? 'Never'}</span>
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="label">Locked</span>
          <span className="text-sm">
            {lockedUntil === null ? (
              'No'
            ) : (
              <span className="text-[var(--color-at-risk)]">
                Until {lockedUntil} · {failedAttempts} wrong attempts
              </span>
            )}
          </span>
        </div>
      </dl>

      {/*
        The password is shown here and only here. It is in the action's result, never in
        the audit trail and never in the database as anything but an Argon2 hash, so a
        reload loses it — which the sentence below says, because somebody will reload.
      */}
      {state?.ok === true && state.password !== undefined && (
        <div className="flex flex-col gap-2 rounded-[var(--radius-card)] border border-[var(--color-accent)] p-5">
          <span className="label">New password for {name}</span>
          <code className="data text-xl tracking-wide">{state.password}</code>
          <p className="text-xs text-[var(--color-ink-muted)]">
            Read it to them now. It is not stored anywhere and will not be shown again;
            reloading this page loses it. Ask them to change it in Your details once they
            are in.
          </p>
        </div>
      )}

      {disabled ? (
        <p className="text-sm text-[var(--color-ink-muted)]">
          Change your own password in Your details — doing it from here would sign this
          browser out before you could read the new one.
        </p>
      ) : (
        <form action={action} className="flex items-center gap-4">
          <input type="hidden" name="membershipId" value={membershipId} />
          <SubmitButton
            pending={pending}
            label="Set a new password"
            pendingLabel="Setting…"
          />
          {state?.ok === false && <FormBanner state={state} />}
        </form>
      )}
    </Card>
  );
}

export interface DeviceRow {
  sessionId: string;
  kind: SessionKind;
  deviceName: string | null;
  lastSeenAt: string;
  expiresAt: string;
  revokedAt: string | null;
  revokedReason: string | null;
  expired: boolean;
}

/** What `revokedReason` means, said in English. */
const REASON_LABEL: Record<string, string> = {
  signed_out: 'signed out',
  expired: 'expired',
  password_changed: 'password changed',
  initial_password: 'password set',
  reset_by_administrator: 'password reset',
  revoked_by_administrator: 'signed out by an administrator',
  access_withdrawn: 'access withdrawn',
  switched_organisation: 'switched organisation',
};

export function DevicesPanel({
  membershipId,
  currentSessionId,
  sessions,
}: {
  membershipId: string;
  currentSessionId: string | null;
  sessions: readonly DeviceRow[];
}) {
  const [state, action, pending] = useActionState(signOutEverywhereAction, undefined);
  const live = sessions.filter((row) => row.revokedAt === null && !row.expired);

  return (
    <Card className="flex flex-col gap-6 p-6">
      <PanelHeading
        title="Devices"
        note="Every sign-in in this organisation. A handset left on a roof is signed out from here; their password is untouched."
      />

      {sessions.length === 0 ? (
        <p className="text-sm text-[var(--color-ink-muted)]">
          They have never signed in on any device.
        </p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[var(--color-line)] text-left">
              <th className="label py-3 pr-4">Device</th>
              <th className="label py-3 pr-4">Last seen</th>
              <th className="label py-3 pr-4">State</th>
              <th className="py-3" />
            </tr>
          </thead>
          <tbody>
            {sessions.map((row) => (
              <tr key={row.sessionId} className="border-b border-[var(--color-line)] last:border-0">
                <td className="py-4 pr-4">
                  {row.deviceName ?? (row.kind === 'DEVICE' ? 'A handset' : 'A browser')}
                  {row.sessionId === currentSessionId && (
                    <span className="ml-2 text-xs text-[var(--color-ink-faint)]">
                      this browser
                    </span>
                  )}
                  <span className="block text-xs text-[var(--color-ink-muted)]">
                    {row.kind === 'DEVICE' ? 'Engineer app' : 'Office'}
                  </span>
                </td>
                <td className="data py-4 pr-4 text-[var(--color-ink-muted)]">{row.lastSeenAt}</td>
                <td className="py-4 pr-4">
                  {row.revokedAt !== null ? (
                    <span className="text-[var(--color-ink-faint)]">
                      Signed out {row.revokedAt}
                      {row.revokedReason !== null && (
                        <span className="block text-xs">
                          {REASON_LABEL[row.revokedReason] ?? row.revokedReason}
                        </span>
                      )}
                    </span>
                  ) : row.expired ? (
                    <span className="text-[var(--color-ink-faint)]">Expired</span>
                  ) : (
                    <span className="text-[var(--color-ink-muted)]">
                      Signed in
                      <span className="block text-xs">until {row.expiresAt}</span>
                    </span>
                  )}
                </td>
                <td className="py-4 text-right">
                  {row.revokedAt === null && !row.expired && (
                    <SignOutDevice membershipId={membershipId} sessionId={row.sessionId} />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {live.length > 1 && (
        <form action={action} className="flex items-center gap-4">
          <input type="hidden" name="membershipId" value={membershipId} />
          <button
            type="submit"
            disabled={pending}
            className="self-start rounded-full border border-[var(--color-line)] px-5 py-2 text-sm transition-opacity disabled:opacity-50"
          >
            {pending ? 'Signing out…' : `Sign out all ${live.length} devices`}
          </button>
          <FormBanner state={state} />
        </form>
      )}
    </Card>
  );
}

function SignOutDevice({
  membershipId,
  sessionId,
}: {
  membershipId: string;
  sessionId: string;
}) {
  const [state, action, pending] = useActionState(signOutDeviceAction, undefined);

  return (
    <form action={action} className="flex items-center justify-end gap-3">
      <input type="hidden" name="membershipId" value={membershipId} />
      <input type="hidden" name="sessionId" value={sessionId} />
      {state?.ok === false && (
        <span className="text-xs text-[var(--color-breached)]">{state.error}</span>
      )}
      <button
        type="submit"
        disabled={pending}
        className="rounded-full border border-[var(--color-line)] px-4 py-1.5 text-xs transition-opacity disabled:opacity-50"
      >
        {pending ? 'Signing out…' : 'Sign out'}
      </button>
    </form>
  );
}

export function AccessPanel({
  membershipId,
  name,
  isActive,
  disabled,
}: {
  membershipId: string;
  name: string;
  isActive: boolean;
  disabled: boolean;
}) {
  const [state, action, pending] = useActionState(setAccessAction, undefined);

  return (
    <Card className="flex flex-col gap-6 p-6">
      <PanelHeading
        title={isActive ? 'Withdraw access' : 'Restore access'}
        note={
          isActive
            ? 'Ends their access to this organisation and signs out every device here. Their record stays, because who used to have access is the question an auditor asks.'
            : 'Gives their access back, with the role shown above. Their devices will have to sign in again.'
        }
      />

      {disabled ? (
        <p className="text-sm text-[var(--color-ink-muted)]">
          You cannot withdraw your own access.
        </p>
      ) : (
        <form action={action} className="flex items-center gap-4">
          <input type="hidden" name="membershipId" value={membershipId} />
          <input type="hidden" name="isActive" value={isActive ? 'false' : 'true'} />
          <button
            type="submit"
            disabled={pending}
            className={
              isActive
                ? 'self-start rounded-full border border-[var(--color-breached)] px-6 py-2.5 text-sm text-[var(--color-breached)] transition-opacity disabled:opacity-50'
                : 'self-start rounded-full bg-[var(--color-accent)] px-6 py-2.5 text-sm text-white transition-opacity disabled:opacity-50'
            }
          >
            {pending
              ? 'Saving…'
              : isActive
                ? `Withdraw ${name.split(' ')[0] ?? 'their'}'s access`
                : 'Restore access'}
          </button>
          <FormBanner state={state} />
        </form>
      )}
    </Card>
  );
}
