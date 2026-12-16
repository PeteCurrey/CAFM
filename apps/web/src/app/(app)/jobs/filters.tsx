'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useTransition } from 'react';

/**
 * Filters, in the URL.
 *
 * The only client component on this screen. It holds no job data — it rewrites the query
 * string and lets the server re-render the table, so there is no second copy of the list
 * to keep in step and no way for a filter to show a row the server would not have sent.
 */

export const OPEN_STATUS_GROUP = [
  'OPEN', 'ACKNOWLEDGED', 'SCHEDULED', 'IN_PROGRESS', 'ON_HOLD',
] as const;

const STATUS_CHOICES: { value: string; label: string }[] = [
  { value: '', label: 'All open' },
  { value: 'OPEN', label: 'Unacknowledged' },
  { value: 'SCHEDULED', label: 'Scheduled' },
  { value: 'IN_PROGRESS', label: 'In progress' },
  { value: 'ON_HOLD', label: 'On hold' },
  { value: 'COMPLETED,APPROVED', label: 'Completed' },
  { value: 'INVOICED', label: 'Invoiced' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

const PRIORITIES = [
  { value: 'P1_EMERGENCY', label: 'P1' },
  { value: 'P2_URGENT', label: 'P2' },
  { value: 'P3_ROUTINE', label: 'P3' },
  { value: 'P4_PLANNED', label: 'P4' },
];

export function JobFilters({
  status, priority, q, risk,
}: {
  status: string[];
  priority: string[];
  q: string;
  risk: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();

  const apply = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === '') next.delete(key);
      else next.set(key, value);
    }
    next.delete('page');
    startTransition(() => router.push(`/jobs?${next.toString()}`));
  };

  const statusValue = status.join(',');

  return (
    <div
      className="flex flex-wrap items-center gap-2"
      style={{ opacity: pending ? 0.6 : 1 }}
      aria-busy={pending}
    >
      <label className="sr-only" htmlFor="job-search">Search jobs</label>
      <input
        id="job-search"
        type="search"
        defaultValue={q}
        placeholder="Reference, title, site or postcode"
        onKeyDown={(event) => {
          if (event.key === 'Enter') apply({ q: event.currentTarget.value });
        }}
        className="w-80 rounded-full border border-[var(--color-line)] bg-[var(--color-surface-raised)] px-4 py-2 text-sm outline-none placeholder:text-[var(--color-ink-faint)] focus:border-[var(--color-accent)]"
      />

      <label className="sr-only" htmlFor="job-status">Status</label>
      <select
        id="job-status"
        value={statusValue}
        onChange={(event) => apply({ status: event.target.value || null })}
        className="rounded-full border border-[var(--color-line)] bg-[var(--color-surface-raised)] px-4 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
      >
        {STATUS_CHOICES.map((choice) => (
          <option key={choice.label} value={choice.value}>{choice.label}</option>
        ))}
      </select>

      <div className="flex items-center gap-1 rounded-full border border-[var(--color-line)] bg-[var(--color-surface-raised)] p-1">
        {PRIORITIES.map((p) => {
          const on = priority.includes(p.value);
          return (
            <button
              key={p.value}
              type="button"
              aria-pressed={on}
              onClick={() => {
                const next = on
                  ? priority.filter((v) => v !== p.value)
                  : [...priority, p.value];
                apply({ priority: next.join(',') || null });
              }}
              className={`data rounded-full px-3 py-1 text-xs transition-colors ${
                on
                  ? 'bg-[var(--color-accent)] text-white'
                  : 'text-[var(--color-ink-muted)] hover:bg-[var(--color-hover)]'
              }`}
            >
              {p.label}
            </button>
          );
        })}
      </div>

      <button
        type="button"
        aria-pressed={risk}
        onClick={() => apply({ risk: risk ? null : '1' })}
        className={`rounded-full border px-4 py-2 text-sm transition-colors ${
          risk
            ? 'border-transparent bg-[var(--color-accent)] text-white'
            : 'border-[var(--color-line)] bg-[var(--color-surface-raised)] text-[var(--color-ink-muted)] hover:bg-[var(--color-hover)]'
        }`}
      >
        At risk or breached
      </button>
    </div>
  );
}
