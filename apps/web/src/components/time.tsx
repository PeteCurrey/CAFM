/**
 * Time rendering.
 *
 * Every instant shown to an operator is rendered in the *organisation's* timezone, not the
 * browser's: a dispatcher in Leeds and one in Dubai looking at the same board must read the
 * same deadline. The timezone is passed down from the layout rather than inferred.
 */

export function formatInstant(
  value: Date | null | undefined,
  timeZone: string,
  opts: { withDate?: boolean } = {},
): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    ...(opts.withDate === false
      ? { hour: '2-digit', minute: '2-digit' }
      : { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }),
  }).format(value);
}

export function formatDay(value: Date | null | undefined, timeZone: string): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone, weekday: 'short', day: '2-digit', month: 'short',
  }).format(value);
}

/** "in 3h 20m" / "4h 10m late" — the number an operator actually acts on. */
export function formatCountdown(due: Date | null | undefined, now: Date): string {
  if (!due) return '—';
  const ms = due.getTime() - now.getTime();
  const late = ms < 0;
  const mins = Math.floor(Math.abs(ms) / 60_000);
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  const parts = d > 0 ? [`${d}d`, `${h}h`] : h > 0 ? [`${h}h`, `${m}m`] : [`${m}m`];
  const span = parts.join(' ');
  return late ? `${span} late` : `in ${span}`;
}
