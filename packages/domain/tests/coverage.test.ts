import { describe, expect, it } from 'vitest';
import {
  ALWAYS_OPEN, addCoverageMinutes, businessHours, coverageMinutesBetween, dueAt,
  elapsedCoverageMinutes, slaState, type CoverageCalendar,
} from '../src/coverage.js';

/** Mon–Fri 08:00–17:00 Europe/London: the ordinary hard-FM contract. */
const mf8to5 = businessHours(8 * 60, 17 * 60, 'Europe/London');

/** The same, with Christmas Day and Boxing Day 2026 excluded. */
const withHolidays: CoverageCalendar = {
  ...businessHours(8 * 60, 17 * 60, 'Europe/London'),
  holidays: ['2026-12-25', '2026-12-28'],
};

const at = (iso: string) => new Date(iso);

describe('coverageMinutesBetween', () => {
  it('counts a full working day as nine hours', () => {
    // Thursday 2026-01-08, 08:00 to 17:00 UTC (London is UTC in January).
    expect(coverageMinutesBetween(mf8to5, at('2026-01-08T08:00:00Z'), at('2026-01-08T17:00:00Z')))
      .toBe(540);
  });

  it('ignores time outside the working window', () => {
    expect(coverageMinutesBetween(mf8to5, at('2026-01-08T00:00:00Z'), at('2026-01-09T00:00:00Z')))
      .toBe(540);
  });

  it('counts no cover across a weekend', () => {
    // Saturday 2026-01-10 to Sunday 2026-01-11.
    expect(coverageMinutesBetween(mf8to5, at('2026-01-10T00:00:00Z'), at('2026-01-12T00:00:00Z')))
      .toBe(0);
  });

  it('counts a working week as 45 hours', () => {
    // Monday 2026-01-05 00:00 to Saturday 2026-01-10 00:00.
    expect(coverageMinutesBetween(mf8to5, at('2026-01-05T00:00:00Z'), at('2026-01-10T00:00:00Z')))
      .toBe(2700);
  });

  it('excludes bank holidays', () => {
    // Friday 2026-12-25 (holiday) and Monday 2026-12-28 (holiday) carry no cover.
    expect(coverageMinutesBetween(withHolidays, at('2026-12-25T00:00:00Z'), at('2026-12-26T00:00:00Z')))
      .toBe(0);
  });

  it('treats an always-open calendar as wall-clock time', () => {
    expect(coverageMinutesBetween(ALWAYS_OPEN, at('2026-01-10T00:00:00Z'), at('2026-01-10T04:00:00Z')))
      .toBe(240);
  });

  it('returns zero for a reversed or empty interval', () => {
    expect(coverageMinutesBetween(mf8to5, at('2026-01-08T17:00:00Z'), at('2026-01-08T08:00:00Z')))
      .toBe(0);
  });

  it('respects British Summer Time', () => {
    // 2026-06-11 is a Thursday; London is UTC+1, so 08:00 local is 07:00Z.
    expect(coverageMinutesBetween(mf8to5, at('2026-06-11T07:00:00Z'), at('2026-06-11T16:00:00Z')))
      .toBe(540);
    // The same instants in winter would be an hour short of the window.
    expect(coverageMinutesBetween(mf8to5, at('2026-06-11T06:00:00Z'), at('2026-06-11T07:00:00Z')))
      .toBe(0);
  });

  it('gives a spring-forward Sunday no cover on a weekday calendar', () => {
    expect(coverageMinutesBetween(mf8to5, at('2026-03-29T00:00:00Z'), at('2026-03-30T00:00:00Z')))
      .toBe(0);
  });
});

describe('addCoverageMinutes', () => {
  it('adds within a single working day', () => {
    const due = addCoverageMinutes(mf8to5, at('2026-01-08T09:00:00Z'), 240);
    expect(due?.toISOString()).toBe('2026-01-08T13:00:00.000Z');
  });

  it('rolls over to the next working day', () => {
    // Thursday 16:00 + 4h: one hour on Thursday, three on Friday morning.
    const due = addCoverageMinutes(mf8to5, at('2026-01-08T16:00:00Z'), 240);
    expect(due?.toISOString()).toBe('2026-01-09T11:00:00.000Z');
  });

  it('starts the clock at the next opening when raised out of hours', () => {
    // Sunday 2026-01-11 02:00 + 4h is Monday 12th at 12:00, not Sunday 06:00. This is
    // the case that catches every naive implementation.
    const due = addCoverageMinutes(mf8to5, at('2026-01-11T02:00:00Z'), 240);
    expect(due?.toISOString()).toBe('2026-01-12T12:00:00.000Z');
  });

  it('skips a weekend', () => {
    // Friday 16:00 + 4h: one hour Friday, three Monday morning.
    const due = addCoverageMinutes(mf8to5, at('2026-01-09T16:00:00Z'), 240);
    expect(due?.toISOString()).toBe('2026-01-12T11:00:00.000Z');
  });

  it('skips a bank holiday', () => {
    // Thursday 2026-12-24 16:00 + 4h. Friday 25th and Monday 28th are holidays, so the
    // remaining three hours land on Tuesday 29th.
    const due = addCoverageMinutes(withHolidays, at('2026-12-24T16:00:00Z'), 240);
    expect(due?.toISOString()).toBe('2026-12-29T11:00:00.000Z');
  });

  it('is wall-clock for a 24/7 contract', () => {
    const due = addCoverageMinutes(ALWAYS_OPEN, at('2026-01-11T02:00:00Z'), 240);
    expect(due?.toISOString()).toBe('2026-01-11T06:00:00.000Z');
  });

  it('returns null where a calendar has no cover at all, rather than looping', () => {
    const closed: CoverageCalendar = { timezone: 'UTC', isAlwaysOpen: false, windows: [], holidays: [] };
    expect(addCoverageMinutes(closed, at('2026-01-08T09:00:00Z'), 60)).toBeNull();
  });
});

describe('elapsedCoverageMinutes', () => {
  it('subtracts a clock stop', () => {
    const elapsed = elapsedCoverageMinutes(
      mf8to5,
      at('2026-01-08T08:00:00Z'),
      at('2026-01-08T17:00:00Z'),
      [{ startedAt: at('2026-01-08T10:00:00Z'), endedAt: at('2026-01-08T12:00:00Z') }],
    );
    expect(elapsed).toBe(420);
  });

  it('ignores the part of a stop that falls outside cover', () => {
    // Stopped from Friday 16:00 to Monday 09:00: only one hour Friday and one hour Monday
    // are coverage time.
    const elapsed = elapsedCoverageMinutes(
      mf8to5,
      at('2026-01-09T08:00:00Z'),
      at('2026-01-12T17:00:00Z'),
      [{ startedAt: at('2026-01-09T16:00:00Z'), endedAt: at('2026-01-12T09:00:00Z') }],
    );
    // Gross: Friday 9h + Monday 9h = 1080. Stopped: 60 + 60 = 120.
    expect(elapsed).toBe(960);
  });

  it('does not double-count overlapping stops', () => {
    const elapsed = elapsedCoverageMinutes(
      mf8to5,
      at('2026-01-08T08:00:00Z'),
      at('2026-01-08T17:00:00Z'),
      [
        { startedAt: at('2026-01-08T10:00:00Z'), endedAt: at('2026-01-08T13:00:00Z') },
        { startedAt: at('2026-01-08T12:00:00Z'), endedAt: at('2026-01-08T14:00:00Z') },
      ],
    );
    // One merged stop of four hours, not five.
    expect(elapsed).toBe(300);
  });

  it('runs an open stop to the end of the measured period', () => {
    const elapsed = elapsedCoverageMinutes(
      mf8to5,
      at('2026-01-08T08:00:00Z'),
      at('2026-01-08T17:00:00Z'),
      [{ startedAt: at('2026-01-08T15:00:00Z'), endedAt: null }],
    );
    expect(elapsed).toBe(420);
  });

  it('never reports negative elapsed time', () => {
    const elapsed = elapsedCoverageMinutes(
      mf8to5,
      at('2026-01-08T08:00:00Z'),
      at('2026-01-08T09:00:00Z'),
      [{ startedAt: at('2026-01-01T00:00:00Z'), endedAt: at('2026-02-01T00:00:00Z') }],
    );
    expect(elapsed).toBe(0);
  });
});

describe('dueAt', () => {
  it('pushes the deadline out by the cover a clock stop consumed', () => {
    // 4h attend target from Thursday 08:00 would be 12:00. Two working hours awaiting
    // client access move it to 14:00.
    const due = dueAt(mf8to5, at('2026-01-08T08:00:00Z'), 240, [
      { startedAt: at('2026-01-08T09:00:00Z'), endedAt: at('2026-01-08T11:00:00Z') },
    ]);
    expect(due?.toISOString()).toBe('2026-01-08T14:00:00.000Z');
  });

  it('ignores a stop that began after the original deadline', () => {
    const due = dueAt(mf8to5, at('2026-01-08T08:00:00Z'), 240, [
      { startedAt: at('2026-01-08T15:00:00Z'), endedAt: at('2026-01-08T16:00:00Z') },
    ]);
    expect(due?.toISOString()).toBe('2026-01-08T12:00:00.000Z');
  });

  it('matches the unstopped deadline when there are no stops', () => {
    expect(dueAt(mf8to5, at('2026-01-08T08:00:00Z'), 240)?.toISOString())
      .toBe(addCoverageMinutes(mf8to5, at('2026-01-08T08:00:00Z'), 240)?.toISOString());
  });
});

describe('slaState', () => {
  const due = at('2026-01-08T12:00:00Z');

  it('reports MET when achieved before the deadline', () => {
    expect(slaState(due, at('2026-01-08T11:00:00Z'), at('2026-01-08T13:00:00Z'))).toBe('MET');
  });

  it('counts achievement exactly on the deadline as met', () => {
    expect(slaState(due, due, at('2026-01-08T13:00:00Z'))).toBe('MET');
  });

  it('reports BREACHED when achieved late', () => {
    expect(slaState(due, at('2026-01-08T13:00:00Z'), at('2026-01-08T14:00:00Z'))).toBe('BREACHED');
  });

  it('reports BREACHED when the deadline has passed unachieved', () => {
    expect(slaState(due, null, at('2026-01-08T13:00:00Z'))).toBe('BREACHED');
  });

  it('reports AT_RISK inside the last fifth of the target', () => {
    expect(slaState(due, null, at('2026-01-08T11:45:00Z'), 240)).toBe('AT_RISK');
  });

  it('never reports AT_RISK without the size of the window, however close the deadline', () => {
    // One minute from the deadline, and still PENDING: with no targetMinutes there is no
    // "last fifth" to be inside. A caller that leaves the argument out silently loses the
    // early warning, which is how the jobs list once stopped warning before a breach. Do
    // not simplify the signature on the strength of this passing.
    expect(slaState(due, null, at('2026-01-08T11:59:00Z'))).toBe('PENDING');
    expect(slaState(due, null, at('2026-01-08T11:59:00Z'), undefined)).toBe('PENDING');
    expect(slaState(due, null, at('2026-01-08T11:59:00Z'), 0)).toBe('PENDING');
  });

  it('reports PENDING with time in hand', () => {
    expect(slaState(due, null, at('2026-01-08T09:00:00Z'), 240)).toBe('PENDING');
  });

  it('reports NOT_APPLICABLE where the contract sets no target', () => {
    expect(slaState(null, null, at('2026-01-08T09:00:00Z'))).toBe('NOT_APPLICABLE');
  });
});
