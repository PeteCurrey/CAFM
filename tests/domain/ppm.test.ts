import { describe, expect, it } from 'vitest';
import {
  advance, completedOnTime, nextDueOn, occurrencesBetween, occurrencesPerYear, ppmState, raiseOn,
} from '../../src/domain/ppm.js';

describe('advance', () => {
  it('advances by weeks', () => {
    expect(advance('2026-01-05', 'WEEKLY')).toBe('2026-01-12');
    expect(advance('2026-01-05', 'FORTNIGHTLY')).toBe('2026-01-19');
  });

  it('advances by months', () => {
    expect(advance('2026-01-15', 'MONTHLY')).toBe('2026-02-15');
    expect(advance('2026-01-15', 'QUARTERLY')).toBe('2026-04-15');
    expect(advance('2026-01-15', 'SIX_MONTHLY')).toBe('2026-07-15');
    expect(advance('2026-01-15', 'ANNUAL')).toBe('2027-01-15');
    expect(advance('2026-01-15', 'FIVE_YEARLY')).toBe('2031-01-15');
  });

  it('clamps to the end of a short month instead of rolling over', () => {
    // The bug this prevents: naive arithmetic turns 31 January into 3 March and drifts
    // the whole schedule forward from then on.
    expect(advance('2026-01-31', 'MONTHLY')).toBe('2026-02-28');
    expect(advance('2026-08-31', 'MONTHLY')).toBe('2026-09-30');
  });

  it('handles a leap year', () => {
    expect(advance('2028-01-31', 'MONTHLY')).toBe('2028-02-29');
    expect(advance('2028-02-29', 'ANNUAL')).toBe('2029-02-28');
  });

  it('crosses a year boundary', () => {
    expect(advance('2026-12-15', 'MONTHLY')).toBe('2027-01-15');
    expect(advance('2026-12-28', 'WEEKLY')).toBe('2027-01-04');
  });
});

describe('occurrencesPerYear', () => {
  it('reports frequency for contract forecasting', () => {
    expect(occurrencesPerYear('MONTHLY')).toBe(12);
    expect(occurrencesPerYear('QUARTERLY')).toBe(4);
    expect(occurrencesPerYear('ANNUAL')).toBe(1);
    expect(occurrencesPerYear('FIVE_YEARLY')).toBeCloseTo(0.2);
    expect(occurrencesPerYear('WEEKLY')).toBeCloseTo(52.14, 1);
  });
});

describe('nextDueOn', () => {
  it('returns the anchor before the first service is done', () => {
    expect(nextDueOn('2026-03-01', 'QUARTERLY', null, '2026-01-01')).toBe('2026-03-01');
  });

  it('returns the first occurrence after a completion', () => {
    expect(nextDueOn('2026-01-15', 'QUARTERLY', '2026-01-15', '2026-01-20')).toBe('2026-04-15');
  });

  it('keeps the schedule anchored when a service is done late', () => {
    // Done 20 days late. The next visit is still 15 April, so the client keeps four
    // visits a year rather than having the whole regime dragged later.
    expect(nextDueOn('2026-01-15', 'QUARTERLY', '2026-02-04', '2026-02-05')).toBe('2026-04-15');
  });

  it('keeps the schedule anchored when a service is done early', () => {
    expect(nextDueOn('2026-01-15', 'QUARTERLY', '2026-01-10', '2026-01-11')).toBe('2026-01-15');
  });

  it('catches up after several missed visits', () => {
    // Nothing done since January; today is October. The next due date is the first
    // occurrence after the last completion, which is April — correctly still overdue
    // rather than silently skipped to the future.
    expect(nextDueOn('2026-01-15', 'QUARTERLY', '2026-01-15', '2026-10-01')).toBe('2026-04-15');
  });
});

describe('occurrencesBetween', () => {
  it('generates a planner year', () => {
    const dates = occurrencesBetween('2026-01-15', 'QUARTERLY', '2026-01-01', '2026-12-31');
    expect(dates).toEqual(['2026-01-15', '2026-04-15', '2026-07-15', '2026-10-15']);
  });

  it('excludes occurrences before the window', () => {
    const dates = occurrencesBetween('2026-01-15', 'QUARTERLY', '2026-05-01', '2026-12-31');
    expect(dates).toEqual(['2026-07-15', '2026-10-15']);
  });

  it('stops at the schedule end date', () => {
    const dates = occurrencesBetween('2026-01-15', 'QUARTERLY', '2026-01-01', '2026-12-31', '2026-06-30');
    expect(dates).toEqual(['2026-01-15', '2026-04-15']);
  });

  it('returns nothing for a window before the schedule starts', () => {
    expect(occurrencesBetween('2026-06-01', 'MONTHLY', '2026-01-01', '2026-03-01')).toEqual([]);
  });

  it('generates a monthly L8 temperature-monitoring year', () => {
    expect(occurrencesBetween('2026-01-01', 'MONTHLY', '2026-01-01', '2026-12-31')).toHaveLength(12);
  });
});

describe('ppmState', () => {
  it('reports a completed occurrence as completed', () => {
    expect(ppmState('2026-01-15', '2026-01-20', 7, '2026-02-01')).toBe('COMPLETED');
  });

  it('reports not yet due before the date', () => {
    expect(ppmState('2026-01-15', null, 7, '2026-01-10')).toBe('NOT_YET_DUE');
  });

  it('reports due on the date', () => {
    expect(ppmState('2026-01-15', null, 7, '2026-01-15')).toBe('DUE');
  });

  it('reports in tolerance inside the window', () => {
    // SFG20 schedules carry a tolerance; reporting without it marks compliant work late.
    expect(ppmState('2026-01-15', null, 7, '2026-01-20')).toBe('IN_TOLERANCE');
    expect(ppmState('2026-01-15', null, 7, '2026-01-22')).toBe('IN_TOLERANCE');
  });

  it('reports overdue past the tolerance window', () => {
    expect(ppmState('2026-01-15', null, 7, '2026-01-23')).toBe('OVERDUE');
  });

  it('treats a zero-tolerance statutory task as overdue the day after', () => {
    expect(ppmState('2026-01-15', null, 0, '2026-01-16')).toBe('OVERDUE');
  });
});

describe('completedOnTime', () => {
  it('accepts completion inside tolerance', () => {
    expect(completedOnTime('2026-01-15', '2026-01-21', 7)).toBe(true);
  });

  it('rejects completion outside tolerance', () => {
    expect(completedOnTime('2026-01-15', '2026-01-23', 7)).toBe(false);
  });

  it('accepts early completion', () => {
    expect(completedOnTime('2026-01-15', '2026-01-02', 0)).toBe(true);
  });
});

describe('raiseOn', () => {
  it('raises the job ahead of the due date', () => {
    expect(raiseOn('2026-03-15', 14)).toBe('2026-03-01');
  });

  it('treats a negative lead time as notice, not a delay', () => {
    expect(raiseOn('2026-03-15', -14)).toBe('2026-03-01');
  });
});
