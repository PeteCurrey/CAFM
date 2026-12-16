import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

/**
 * Coverage calendars and SLA arithmetic.
 *
 * An SLA target is a number of *coverage* minutes, not wall-clock minutes. A four-hour
 * attend target on a Monday-to-Friday 08:00–17:00 contract, raised at 16:00 on the Friday
 * before a bank holiday, is not due at 20:00 that evening — it is due at 11:00 on the
 * Tuesday. Getting this wrong is the difference between an SLA report a client accepts and
 * one they disprove, so it is modelled explicitly and tested exhaustively.
 */

export interface CoverageWindow {
  /** 1 = Monday … 7 = Sunday (ISO-8601). */
  dayOfWeek: number;
  /** Minutes from local midnight. 08:00 = 480. */
  startMinute: number;
  endMinute: number;
}

export interface CoverageCalendar {
  timezone: string;
  isAlwaysOpen: boolean;
  windows: readonly CoverageWindow[];
  /** ISO `yyyy-mm-dd` dates with no cover: bank holidays, shutdowns. */
  holidays: readonly string[];
}

const MINUTE_MS = 60_000;

export const ALWAYS_OPEN: CoverageCalendar = {
  timezone: 'UTC',
  isAlwaysOpen: true,
  windows: [],
  holidays: [],
};

/** Monday–Friday, inclusive start, exclusive end, in the given zone. */
export function businessHours(
  startMinute: number,
  endMinute: number,
  timezone = 'Europe/London',
  holidays: readonly string[] = [],
): CoverageCalendar {
  return {
    timezone,
    isAlwaysOpen: false,
    holidays,
    windows: [1, 2, 3, 4, 5].map((dayOfWeek) => ({ dayOfWeek, startMinute, endMinute })),
  };
}

interface Interval {
  start: number;
  end: number;
}

function localDateKey(instant: Date, timezone: string): string {
  return formatInTimeZone(instant, timezone, 'yyyy-MM-dd');
}

function isoDayOfWeek(dateKey: string, timezone: string): number {
  // Midday avoids any ambiguity at a DST boundary.
  const noon = fromZonedTime(`${dateKey}T12:00:00`, timezone);
  const day = Number(formatInTimeZone(noon, timezone, 'i'));
  return day;
}

/**
 * The coverage intervals of one local date, as absolute instants.
 *
 * Minutes are resolved against that local date, so a window survives a clock change: on
 * the spring-forward Sunday an 08:00–17:00 window is eight hours of real time, not nine.
 */
function windowsForDate(calendar: CoverageCalendar, dateKey: string): Interval[] {
  if (calendar.holidays.includes(dateKey)) return [];

  const dayOfWeek = isoDayOfWeek(dateKey, calendar.timezone);

  return calendar.windows
    .filter((w) => w.dayOfWeek === dayOfWeek && w.endMinute > w.startMinute)
    .map((w) => {
      const midnight = fromZonedTime(`${dateKey}T00:00:00`, calendar.timezone).getTime();
      return {
        start: midnight + w.startMinute * MINUTE_MS,
        end: midnight + w.endMinute * MINUTE_MS,
      };
    })
    .sort((a, b) => a.start - b.start);
}

function addLocalDays(dateKey: string, days: number): string {
  const parts = dateKey.split('-').map(Number);
  const [year, month, day] = parts;
  if (year === undefined || month === undefined || day === undefined) {
    throw new Error(`addLocalDays: not a yyyy-mm-dd date: ${dateKey}`);
  }
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/**
 * Coverage intervals intersecting `[from, to)`, in order.
 *
 * Walks one local day at a time, starting a day early so a window that began the previous
 * local day (an overnight shift, or a timezone offset) is not missed.
 */
function coverageIntervals(
  calendar: CoverageCalendar,
  from: Date,
  to: Date,
): Interval[] {
  const fromMs = from.getTime();
  const toMs = to.getTime();
  if (toMs <= fromMs) return [];

  if (calendar.isAlwaysOpen) return [{ start: fromMs, end: toMs }];
  if (calendar.windows.length === 0) return [];

  const out: Interval[] = [];
  let dateKey = addLocalDays(localDateKey(from, calendar.timezone), -1);
  const lastKey = addLocalDays(localDateKey(to, calendar.timezone), 1);

  // Bounded: at most the number of local days spanned, plus two.
  for (let guard = 0; dateKey <= lastKey && guard < 4000; guard += 1) {
    for (const w of windowsForDate(calendar, dateKey)) {
      const start = Math.max(w.start, fromMs);
      const end = Math.min(w.end, toMs);
      if (end > start) out.push({ start, end });
    }
    dateKey = addLocalDays(dateKey, 1);
  }

  return out.sort((a, b) => a.start - b.start);
}

/** Minutes of cover between two instants. Fractions of a minute are discarded. */
export function coverageMinutesBetween(
  calendar: CoverageCalendar,
  from: Date,
  to: Date,
): number {
  return Math.floor(
    coverageIntervals(calendar, from, to).reduce((total, i) => total + (i.end - i.start), 0) /
      MINUTE_MS,
  );
}

/**
 * The instant `minutes` of cover after `from`.
 *
 * Where `from` falls outside cover, the clock starts at the next opening — a P1 raised at
 * 02:00 on a Sunday is measured from Monday morning, which is what the contract says.
 *
 * Returns null where the calendar has no cover at all, rather than looping.
 */
export function addCoverageMinutes(
  calendar: CoverageCalendar,
  from: Date,
  minutes: number,
): Date | null {
  if (minutes <= 0) return from;
  if (calendar.isAlwaysOpen) return new Date(from.getTime() + minutes * MINUTE_MS);
  if (calendar.windows.length === 0) return null;

  let remainingMs = minutes * MINUTE_MS;
  let cursorMs = from.getTime();
  let dateKey = addLocalDays(localDateKey(from, calendar.timezone), -1);

  // A year and a half of local days is ample for any real SLA and bounds the loop.
  for (let guard = 0; guard < 550; guard += 1) {
    for (const w of windowsForDate(calendar, dateKey)) {
      const start = Math.max(w.start, cursorMs);
      if (w.end <= start) continue;

      const available = w.end - start;
      if (available >= remainingMs) return new Date(start + remainingMs);

      remainingMs -= available;
      cursorMs = w.end;
    }
    dateKey = addLocalDays(dateKey, 1);
  }

  return null;
}

export interface ClockStop {
  startedAt: Date;
  endedAt: Date | null;
}

/**
 * Coverage minutes elapsed between `from` and `to`, excluding time the clock was stopped.
 *
 * Overlapping stops are merged, so two concurrent stops do not subtract the same minute
 * twice. An open stop runs to `to`.
 */
export function elapsedCoverageMinutes(
  calendar: CoverageCalendar,
  from: Date,
  to: Date,
  stops: readonly ClockStop[] = [],
): number {
  const gross = coverageMinutesBetween(calendar, from, to);
  if (stops.length === 0) return gross;

  const clipped = stops
    .map((s) => ({
      start: Math.max(s.startedAt.getTime(), from.getTime()),
      end: Math.min((s.endedAt ?? to).getTime(), to.getTime()),
    }))
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start);

  const merged: Interval[] = [];
  for (const s of clipped) {
    const last = merged[merged.length - 1];
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else merged.push({ ...s });
  }

  const stopped = merged.reduce(
    (total, m) => total + coverageMinutesBetween(calendar, new Date(m.start), new Date(m.end)),
    0,
  );

  return Math.max(0, gross - stopped);
}

/**
 * The instant a target falls due, allowing for time already stopped.
 *
 * Each stop pushes the deadline out by the cover it consumed, so a job held three working
 * days for client access does not breach because of the client's own delay.
 */
export function dueAt(
  calendar: CoverageCalendar,
  startedAt: Date,
  targetMinutes: number,
  stops: readonly ClockStop[] = [],
): Date | null {
  let due = addCoverageMinutes(calendar, startedAt, targetMinutes);
  if (!due) return null;

  // A stop may itself be pushed past the deadline by an earlier stop, so iterate until
  // the deadline stops moving. Bounded by the number of stops.
  for (let pass = 0; pass < stops.length + 1; pass += 1) {
    const lost = stops
      .filter((s) => s.startedAt < due!)
      .reduce((total, s) => {
        const end = s.endedAt ?? due!;
        return total + coverageMinutesBetween(calendar, s.startedAt, end > due! ? due! : end);
      }, 0);

    const next = addCoverageMinutes(calendar, startedAt, targetMinutes + lost);
    if (!next || next.getTime() === due.getTime()) break;
    due = next;
  }

  return due;
}

export type SlaState = 'MET' | 'BREACHED' | 'AT_RISK' | 'PENDING' | 'NOT_APPLICABLE';

/**
 * Whether a target was met.
 *
 * `AT_RISK` is reported where less than 20% of the target remains, which is what the
 * dispatch board needs to sort by.
 */
export function slaState(
  dueInstant: Date | null,
  achievedAt: Date | null,
  now: Date,
  targetMinutes?: number,
): SlaState {
  if (!dueInstant) return 'NOT_APPLICABLE';
  if (achievedAt) return achievedAt <= dueInstant ? 'MET' : 'BREACHED';
  if (now > dueInstant) return 'BREACHED';

  if (targetMinutes && targetMinutes > 0) {
    const remainingMs = dueInstant.getTime() - now.getTime();
    if (remainingMs <= targetMinutes * MINUTE_MS * 0.2) return 'AT_RISK';
  }

  return 'PENDING';
}
