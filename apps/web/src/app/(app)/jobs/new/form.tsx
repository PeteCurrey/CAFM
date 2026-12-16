'use client';

import { useActionState, useId, useMemo, useState } from 'react';
import { createJobAction } from './actions';
import { PRIORITIES, PRIORITY_LABEL } from '../../../../lib/vocabulary';
import type { AssetPick, SitePick } from '../../../../server/queries/picklists';

/**
 * Raise a job.
 *
 * The asset list narrows to the chosen site in the browser, because a dispatcher picking
 * the wrong building's chiller from a list of two thousand is a real error and a round
 * trip would not stop it. The server derives the client from the site regardless, so the
 * narrowing is a convenience and never a control.
 */

const JOB_TYPES: { value: string; label: string; hint?: string }[] = [
  { value: 'REACTIVE', label: 'Reactive', hint: 'Something has broken' },
  { value: 'PPM', label: 'Planned maintenance' },
  { value: 'REMEDIAL', label: 'Remedial', hint: 'Arising from an inspection' },
  { value: 'INSPECTION', label: 'Inspection' },
  { value: 'QUOTED_WORKS', label: 'Quoted works' },
  { value: 'PROJECT', label: 'Project' },
];

const field =
  'rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface-raised)] px-4 py-2.5 text-sm outline-none focus:border-[var(--color-accent)]';

export function NewJobForm({ sites, assets }: { sites: SitePick[]; assets: AssetPick[] }) {
  const [state, action, pending] = useActionState(createJobAction, undefined);
  const [siteId, setSiteId] = useState('');
  const ids = {
    site: useId(), title: useId(), description: useId(),
    priority: useId(), type: useId(), asset: useId(),
  };

  const siteAssets = useMemo(
    () => assets.filter((asset) => asset.siteId === siteId),
    [assets, siteId],
  );

  const site = sites.find((s) => s.id === siteId);

  return (
    <form action={action} className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <label className="label" htmlFor={ids.site}>Site</label>
        <select
          id={ids.site}
          name="siteId"
          required
          value={siteId}
          onChange={(event) => setSiteId(event.target.value)}
          className={field}
        >
          <option value="">Choose a site…</option>
          {sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.clientName} — {s.name} ({s.postcode})
            </option>
          ))}
        </select>
        {site ? (
          <p className="text-xs text-[var(--color-ink-muted)]">
            The contract covering this site decides the deadlines, so they appear the
            moment the job is raised.
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <label className="label" htmlFor={ids.title}>What is wrong</label>
        <input
          id={ids.title}
          name="title"
          type="text"
          required
          minLength={5}
          maxLength={200}
          placeholder="Fire alarm panel showing a zone 4 fault"
          className={field}
        />
      </div>

      <div className="flex flex-col gap-2">
        <label className="label" htmlFor={ids.description}>
          What the caller said
        </label>
        <textarea
          id={ids.description}
          name="description"
          rows={4}
          maxLength={4000}
          placeholder="Anything the engineer will want before they set off: what has been tried, who to ask for, where the fault is."
          className={`${field} resize-y`}
        />
      </div>

      <div className="grid gap-6 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <label className="label" htmlFor={ids.priority}>Priority</label>
          <select id={ids.priority} name="priority" defaultValue="P3_ROUTINE" className={field}>
            {PRIORITIES.map((value) => (
              <option key={value} value={value}>{PRIORITY_LABEL[value]}</option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-2">
          <label className="label" htmlFor={ids.type}>Type</label>
          <select id={ids.type} name="type" defaultValue="REACTIVE" className={field}>
            {JOB_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}{t.hint ? ` — ${t.hint}` : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <label className="label" htmlFor={ids.asset}>Asset (optional)</label>
        <select id={ids.asset} name="assetId" defaultValue="" className={field} disabled={!siteId}>
          <option value="">
            {siteId
              ? siteAssets.length
                ? 'Not against a specific asset'
                : 'No assets recorded at this site'
              : 'Choose a site first'}
          </option>
          {siteAssets.map((asset) => (
            <option key={asset.id} value={asset.id}>
              {asset.name}
              {asset.assetTag ? ` (${asset.assetTag})` : ''}
              {asset.isStatutory ? ' — statutory' : ''}
            </option>
          ))}
        </select>
        <p className="text-xs text-[var(--color-ink-muted)]">
          Naming the asset is what lets the job appear in its service history and in the
          client&apos;s compliance report later. It is worth the extra click.
        </p>
      </div>

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className="rounded-full bg-[var(--color-accent)] px-6 py-2.5 text-sm text-white transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {pending ? 'Raising…' : 'Raise the job'}
        </button>
        {state && !state.ok && state.error ? (
          <p role="alert" className="text-sm text-[var(--color-breached)]">
            {state.error}
          </p>
        ) : null}
      </div>
    </form>
  );
}
