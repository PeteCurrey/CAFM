'use client';

import { useActionState, useId } from 'react';
import { saveOrganisationAction } from './actions';
import { FormBanner, FormRow, SubmitButton, field } from '../../../../components/form';
import type { OrganisationSettings } from '../../../../server/queries/settings';

export function OrganisationForm({
  org,
  timezones,
}: {
  org: OrganisationSettings;
  timezones: readonly string[];
}) {
  const [state, action, pending] = useActionState(saveOrganisationAction, undefined);
  const ids = {
    name: useId(), legalName: useId(), timezone: useId(),
    vatNumber: useId(), vatRate: useId(), refPrefix: useId(), currency: useId(),
  };

  return (
    <form action={action} className="flex max-w-xl flex-col gap-6">
      <FormRow label="Trading name" htmlFor={ids.name}>
        <input id={ids.name} name="name" defaultValue={org.name} required maxLength={160} className={field} />
      </FormRow>

      <FormRow
        label="Legal name"
        htmlFor={ids.legalName}
        hint="Appears on invoices and contracts where it differs from the trading name."
      >
        <input
          id={ids.legalName}
          name="legalName"
          defaultValue={org.legalName ?? ''}
          maxLength={160}
          className={field}
        />
      </FormRow>

      <FormRow
        label="Time zone"
        htmlFor={ids.timezone}
        hint="Every SLA deadline and maintenance due date in this organisation is calculated in this zone."
      >
        <select id={ids.timezone} name="timezone" defaultValue={org.timezone} className={field}>
          {timezones.map((zone) => (
            <option key={zone} value={zone}>{zone}</option>
          ))}
        </select>
      </FormRow>

      <div className="grid gap-6 sm:grid-cols-2">
        <FormRow label="VAT number" htmlFor={ids.vatNumber}>
          <input
            id={ids.vatNumber}
            name="vatNumber"
            defaultValue={org.vatNumber ?? ''}
            maxLength={32}
            className={field}
          />
        </FormRow>

        <FormRow label="VAT rate (%)" htmlFor={ids.vatRate}>
          <input
            id={ids.vatRate}
            name="vatRate"
            defaultValue={org.vatRate}
            inputMode="decimal"
            className={`${field} data`}
          />
        </FormRow>
      </div>

      <div className="grid gap-6 sm:grid-cols-2">
        <FormRow
          label="Reference prefix"
          htmlFor={ids.refPrefix}
          hint="Fixed. Every reference already issued carries it, and changing it would leave the series inconsistent."
        >
          <input id={ids.refPrefix} defaultValue={org.refPrefix} disabled className={`${field} data text-[var(--color-ink-muted)]`} />
        </FormRow>

        <FormRow
          label="Currency"
          htmlFor={ids.currency}
          hint="Fixed once money exists against the tenant."
        >
          <input id={ids.currency} defaultValue={org.currency} disabled className={`${field} data text-[var(--color-ink-muted)]`} />
        </FormRow>
      </div>

      <div className="flex items-center gap-4">
        <SubmitButton pending={pending} label="Save organisation" />
        <FormBanner state={state} />
      </div>
    </form>
  );
}
