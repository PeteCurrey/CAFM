/**
 * Planned maintenance recurrence.
 *
 * Due dates are plain calendar dates (no time of day, no timezone): a quarterly service
 * due in March is due in March wherever the server happens to be. Dates are handled as
 * `yyyy-mm-dd` strings and UTC-midnight `Date`s to keep it that way.
 */

export type Frequency =
  | 'WEEKLY'
  | 'FORTNIGHTLY'
  | 'MONTHLY'
  | 'TWO_MONTHLY'
  | 'QUARTERLY'
  | 'FOUR_MONTHLY'
  | 'SIX_MONTHLY'
  | 'ANNUAL'
  | 'TWO_YEARLY'
  | 'FIVE_YEARLY';

const DAYS: Partial<Record<Frequency, number>> = {
  WEEKLY: 7,
  FORTNIGHTLY: 14,
};

const MONTHS: Partial<Record<Frequency, number>> = {
  MONTHLY: 1,
  TWO_MONTHLY: 2,
  QUARTERLY: 3,
  FOUR_MONTHLY: 4,
  SIX_MONTHLY: 6,
  ANNUAL: 12,
  TWO_YEARLY: 24,
  FIVE_YEARLY: 60,
};

/** Occurrences per year, for forecasting PPM volume and contract value. */
export function occurrencesPerYear(frequency: Frequency): number {
  const days = DAYS[frequency];
  if (days) return 365 / days;
  return 12 / MONTHS[frequency]!;
}

export type DateOnly = string;

export function toDateOnly(date: Date): DateOnly {
  return date.toISOString().slice(0, 10);
}

export function fromDateOnly(value: DateOnly): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function addDays(value: DateOnly, days: number): DateOnly {
  const d = fromDateOnly(value);
  d.setUTCDate(d.getUTCDate() + days);
  return toDateOnly(d);
}

/**
 * Add months, clamping to the end of the target month.
 *
 * An annual service anchored on 31 January falls due on 28 February, not 3 March — the
 * naive arithmetic rolls over and quietly drifts the whole schedule forward.
 */
function addMonths(value: DateOnly, months: number): DateOnly {
  const d = fromDateOnly(value);
  const day = d.getUTCDate();
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const lastDayOfTarget = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(day, lastDayOfTarget));
  return toDateOnly(target);
}

export function advance(from: DateOnly, frequency: Frequency): DateOnly {
  const days = DAYS[frequency];
  return days ? addDays(from, days) : addMonths(from, MONTHS[frequency]!);
}

/**
 * The next due date for a schedule.
 *
 * Recurrence runs from the anchor, not from the completion date, so a service done a
 * fortnight late does not drag every subsequent visit later with it — the schedule keeps
 * its shape and the client keeps their twelve visits a year. Where a completion is
 * recorded, the next due date is the first occurrence strictly after it.
 */
export function nextDueOn(
  startsOn: DateOnly,
  frequency: Frequency,
  lastCompletedOn: DateOnly | null,
  today: DateOnly = toDateOnly(new Date()),
): DateOnly {
  const after = lastCompletedOn && lastCompletedOn > startsOn ? lastCompletedOn : null;

  if (!after) return startsOn >= today || !lastCompletedOn ? startsOn : advance(startsOn, frequency);

  let due = startsOn;
  // Bounded: five-yearly over a century is 20 iterations; weekly over a decade is ~520.
  for (let guard = 0; guard < 6000; guard += 1) {
    if (due > after) return due;
    due = advance(due, frequency);
  }
  return due;
}

/**
 * Every occurrence in `[from, to]`. Used to generate a PPM planner year and to forecast
 * labour demand.
 */
export function occurrencesBetween(
  startsOn: DateOnly,
  frequency: Frequency,
  from: DateOnly,
  to: DateOnly,
  endsOn: DateOnly | null = null,
): DateOnly[] {
  const out: DateOnly[] = [];
  let due = startsOn;

  for (let guard = 0; guard < 6000 && due <= to; guard += 1) {
    if (due >= from && (!endsOn || due <= endsOn)) out.push(due);
    due = advance(due, frequency);
  }

  return out;
}

export type PpmState = 'NOT_YET_DUE' | 'DUE' | 'IN_TOLERANCE' | 'OVERDUE' | 'COMPLETED';

/**
 * Compliance state of a single occurrence.
 *
 * `toleranceDays` is the window either side of the due date within which completion still
 * counts as on time — SFG20 schedules carry one, and reporting without it marks compliant
 * work as late.
 */
export function ppmState(
  dueOn: DateOnly,
  completedOn: DateOnly | null,
  toleranceDays: number,
  today: DateOnly = toDateOnly(new Date()),
): PpmState {
  if (completedOn) return 'COMPLETED';

  const toleranceEnd = addDays(dueOn, toleranceDays);

  if (today < dueOn) return 'NOT_YET_DUE';
  if (today === dueOn) return 'DUE';
  if (today <= toleranceEnd) return 'IN_TOLERANCE';
  return 'OVERDUE';
}

/** Was a completed occurrence on time, allowing for tolerance? */
export function completedOnTime(
  dueOn: DateOnly,
  completedOn: DateOnly,
  toleranceDays: number,
): boolean {
  return completedOn <= addDays(dueOn, toleranceDays);
}

/** The date a PPM job should be raised, so the engineer has notice. */
export function raiseOn(dueOn: DateOnly, leadTimeDays: number): DateOnly {
  return addDays(dueOn, -Math.abs(leadTimeDays));
}
