import { describe, expect, it } from 'vitest';
import {
  applyIntents,
  hasUnsentVisitChange,
  unsentTaskIds,
  type QueuedIntent,
} from '../src/handset-intent';
import type { HandsetTask, HandsetVisit, HandsetVisitStatus } from '../src/handset';

/**
 * The overlay between what the server last said and what the engineer has just done.
 *
 * Every assertion here is about a gap an engineer can see: an arrival that has not sent,
 * a job the office closed while a handset was in a basement, a replay that must not move
 * a timestamp. The function is pure, so all of it is reachable without a device.
 */

const task = (id: string, over: Partial<HandsetTask> = {}): HandsetTask => ({
  id,
  sequence: 1,
  title: 'Test zone 4 devices',
  instructions: null,
  status: 'PENDING',
  assetId: null,
  requiredSkillName: null,
  completedAt: null,
  skippedReason: null,
  evidenceCount: 0,
  ...over,
});

const visit = (over: Partial<HandsetVisit> = {}): HandsetVisit => ({
  id: 'visit-1',
  sequence: 1,
  status: 'PLANNED',
  plannedStartAt: '2026-12-17T09:00:00Z',
  plannedEndAt: null,
  travelStartedAt: null,
  arrivedAt: null,
  arrivalLatitude: null,
  arrivalLongitude: null,
  arrivalAccuracyM: null,
  arrivalMocked: null,
  departedAt: null,
  outcome: null,
  outcomeNotes: null,
  recommendation: null,
  signedByName: null,
  signedByRole: null,
  signedAt: null,
  job: {
    id: 'job-1',
    reference: 'EFM-J-2026-00001',
    title: 'Fire alarm zone 4 fault',
    description: null,
    type: 'REACTIVE',
    priority: 'P2_URGENT',
    status: 'OPEN',
    attendDueAt: null,
    fixDueAt: null,
  },
  site: {
    id: 'site-1',
    name: 'Leeds Central',
    reference: null,
    addressLine1: '42 Briggate',
    addressLine2: null,
    city: null,
    postcode: 'LS1 6ER',
    latitude: null,
    longitude: null,
    accessNotes: null,
    clientName: 'Northgate Retail Group',
  },
  tasks: [],
  assets: [],
  evidenceCount: 0,
  ...over,
});

const intent = (name: string, payload: unknown, occurredAt: string): QueuedIntent => ({
  name,
  payload,
  occurredAt,
});

describe('showing work that has not sent yet', () => {
  it('shows an engineer as travelling the moment they say so', () => {
    const result = applyIntents(visit(), [
      intent('visit.travel', { visitId: 'visit-1' }, '2026-12-17T08:40:00Z'),
    ]);

    expect(result.status).toBe('TRAVELLING');
    expect(result.travelStartedAt).toBe('2026-12-17T08:40:00Z');
  });

  it('shows an arrival before the server has heard of it', () => {
    const result = applyIntents(visit({ status: 'TRAVELLING' }), [
      intent('visit.arrive', { visitId: 'visit-1' }, '2026-12-17T09:05:00Z'),
    ]);

    expect(result.status).toBe('ON_SITE');
    expect(result.arrivedAt).toBe('2026-12-17T09:05:00Z');
  });

  it('lays the position over an arrival the server has not heard of', () => {
    const result = applyIntents(visit({ status: 'TRAVELLING' }), [
      intent(
        'visit.arrive',
        { visitId: 'visit-1', latitude: 53.797, longitude: -1.5429, accuracyM: 12, mocked: false },
        '2026-12-17T09:05:00Z',
      ),
    ]);

    expect(result.arrivalLatitude).toBeCloseTo(53.797, 6);
    expect(result.arrivalLongitude).toBeCloseTo(-1.5429, 6);
    expect(result.arrivalAccuracyM).toBe(12);
    expect(result.arrivalMocked).toBe(false);
  });

  it('says nothing about mocking where the handset said nothing', () => {
    const result = applyIntents(visit({ status: 'TRAVELLING' }), [
      intent(
        'visit.arrive',
        { visitId: 'visit-1', latitude: 53.797, longitude: -1.5429 },
        '2026-12-17T09:05:00Z',
      ),
    ]);

    // Null and not false, matching the service: "not told" is not "genuine", and the two
    // appearing the same on a screen is how a flagged fix stops meaning anything.
    expect(result.arrivalMocked).toBeNull();
  });

  it('keeps the position the server already recorded', () => {
    // The server keeps the first arrival's fix and discards a later one, so an overlay
    // that overwrote a mirrored position would show the engineer a position the office
    // does not hold — which is the exact disagreement this file exists to prevent.
    const mirrored = visit({
      status: 'ON_SITE',
      arrivedAt: '2026-12-17T09:05:00Z',
      arrivalLatitude: 53.797,
      arrivalLongitude: -1.5429,
      arrivalAccuracyM: 12,
    });

    const result = applyIntents(mirrored, [
      intent(
        'visit.arrive',
        { visitId: 'visit-1', latitude: 53.81, longitude: -1.5429, accuracyM: 5 },
        '2026-12-17T10:05:00Z',
      ),
    ]);

    expect(result.arrivalLatitude).toBeCloseTo(53.797, 6);
    expect(result.arrivalAccuracyM).toBe(12);
    expect(result.arrivedAt).toBe('2026-12-17T09:05:00Z');
  });

  it('drops a malformed position and keeps the arrival', () => {
    const result = applyIntents(visit({ status: 'TRAVELLING' }), [
      intent(
        'visit.arrive',
        { visitId: 'visit-1', latitude: 'north a bit', longitude: -1.5429, accuracyM: -40 },
        '2026-12-17T09:05:00Z',
      ),
    ]);

    // The arrival is the thing that matters; the position is corroboration. A handset
    // that sent nonsense in one field has still told us the engineer is on site.
    expect(result.status).toBe('ON_SITE');
    expect(result.arrivedAt).toBe('2026-12-17T09:05:00Z');
    expect(result.arrivalLatitude).toBeNull();
    expect(result.arrivalAccuracyM).toBeNull();
  });

  it('does not claim an accuracy the handset gave as nonsense', () => {
    const result = applyIntents(visit({ status: 'TRAVELLING' }), [
      intent(
        'visit.arrive',
        { visitId: 'visit-1', latitude: 53.797, longitude: -1.5429, accuracyM: -40 },
        '2026-12-17T09:05:00Z',
      ),
    ]);

    // Same treatment as the service gives it: the position stands, the accuracy does not.
    expect(result.arrivalLatitude).toBeCloseTo(53.797, 6);
    expect(result.arrivalAccuracyM).toBeNull();
  });

  it('applies a sequence in order, so a whole visit can be done offline', () => {
    const result = applyIntents(visit({ tasks: [task('task-1')] }), [
      intent('visit.travel', { visitId: 'visit-1' }, '2026-12-17T08:40:00Z'),
      intent('visit.arrive', { visitId: 'visit-1' }, '2026-12-17T09:05:00Z'),
      intent('task.complete', { taskId: 'task-1' }, '2026-12-17T09:30:00Z'),
      intent(
        'visit.complete',
        { visitId: 'visit-1', outcome: 'FIXED', outcomeNotes: 'Replaced detector head.' },
        '2026-12-17T09:50:00Z',
      ),
    ]);

    expect(result.status).toBe('COMPLETED');
    expect(result.travelStartedAt).toBe('2026-12-17T08:40:00Z');
    expect(result.arrivedAt).toBe('2026-12-17T09:05:00Z');
    expect(result.departedAt).toBe('2026-12-17T09:50:00Z');
    expect(result.outcome).toBe('FIXED');
    expect(result.outcomeNotes).toBe('Replaced detector head.');
    expect(result.tasks[0]?.status).toBe('COMPLETED');
  });

  it('leaves the mirrored record untouched', () => {
    const original = visit({ tasks: [task('task-1')] });
    applyIntents(original, [
      intent('visit.arrive', { visitId: 'visit-1' }, '2026-12-17T09:05:00Z'),
      intent('task.complete', { taskId: 'task-1' }, '2026-12-17T09:30:00Z'),
    ]);

    // The screen may hold the mirrored copy in state; mutating it would make the overlay
    // permanent and survive the entry being delivered.
    expect(original.status).toBe('PLANNED');
    expect(original.arrivedAt).toBeNull();
    expect(original.tasks[0]?.status).toBe('PENDING');
  });
});

describe('a signature that has not sent yet', () => {
  it('shows the signer the moment the pad is lifted', () => {
    const result = applyIntents(visit({ status: 'ON_SITE' }), [
      intent(
        'visit.sign',
        { visitId: 'visit-1', signedByName: 'A. Okonkwo', signedByRole: 'Store Manager' },
        '2026-12-17T11:20:00Z',
      ),
    ]);

    expect(result.signedByName).toBe('A. Okonkwo');
    expect(result.signedByRole).toBe('Store Manager');
    expect(result.signedAt).toBe('2026-12-17T11:20:00Z');
  });

  it('replaces a signature the office already holds, because the unsent one is newer', () => {
    // The engineer recaptured it: the first was a smudge. Showing the old name here
    // would tell them the recapture failed and invite a third.
    const mirrored = visit({
      status: 'ON_SITE',
      signedByName: 'A. Okonkwa',
      signedAt: '2026-12-17T11:18:00Z',
    });

    const result = applyIntents(mirrored, [
      intent(
        'visit.sign',
        { visitId: 'visit-1', signedByName: 'A. Okonkwo' },
        '2026-12-17T11:25:00Z',
      ),
    ]);

    expect(result.signedByName).toBe('A. Okonkwo');
    expect(result.signedAt).toBe('2026-12-17T11:25:00Z');
  });

  it('clears a role the new signature did not give, rather than keeping the old one', () => {
    const mirrored = visit({ signedByName: 'A. Okonkwa', signedByRole: 'Caretaker' });
    const result = applyIntents(mirrored, [
      intent('visit.sign', { visitId: 'visit-1', signedByName: 'B. Shah' }, '2026-12-17T12:00:00Z'),
    ]);

    expect(result.signedByRole).toBeNull();
  });

  it("leaves another visit's signature alone", () => {
    const result = applyIntents(visit(), [
      intent('visit.sign', { visitId: 'visit-2', signedByName: 'A. Okonkwo' }, '2026-12-17T11:20:00Z'),
    ]);

    expect(result.signedByName).toBeNull();
  });

  it('ignores a signature with no name, which is not a signature', () => {
    const result = applyIntents(visit(), [
      intent('visit.sign', { visitId: 'visit-1' }, '2026-12-17T11:20:00Z'),
      intent('visit.sign', { visitId: 'visit-1', signedByName: '' }, '2026-12-17T11:21:00Z'),
    ]);

    expect(result.signedByName).toBeNull();
    expect(result.signedAt).toBeNull();
  });

  it("does not move the visit's status: signing is not completing", () => {
    const result = applyIntents(visit({ status: 'ON_SITE' }), [
      intent('visit.sign', { visitId: 'visit-1', signedByName: 'A. Okonkwo' }, '2026-12-17T11:20:00Z'),
    ]);

    expect(result.status).toBe('ON_SITE');
  });
});

describe('never contradicting the office', () => {
  const ENDINGS: HandsetVisitStatus[] = ['COMPLETED', 'ABORTED'];

  for (const status of ENDINGS) {
    it(`does not reopen a visit the office has marked ${status}`, () => {
      const result = applyIntents(visit({ status }), [
        intent('visit.arrive', { visitId: 'visit-1' }, '2026-12-17T09:05:00Z'),
      ]);

      expect(result.status).toBe(status);
    });
  }

  it('does not drag a visit back from on site to travelling', () => {
    // The queue sends in order, but the mirror can be ahead: the office may have recorded
    // the arrival from a phone call before the handset got signal.
    const result = applyIntents(visit({ status: 'ON_SITE' }), [
      intent('visit.travel', { visitId: 'visit-1' }, '2026-12-17T08:40:00Z'),
    ]);

    expect(result.status).toBe('ON_SITE');
  });

  it('keeps the earlier arrival when a replay carries a later one', () => {
    const result = applyIntents(visit({ status: 'ON_SITE', arrivedAt: '2026-12-17T09:05:00Z' }), [
      intent('visit.arrive', { visitId: 'visit-1' }, '2026-12-17T11:00:00Z'),
    ]);

    // Matches what the service does on a replay. An engineer who arrived at 09:05 and
    // whose handset re-sent at 11:00 did not arrive at 11:00, and an SLA is measured on it.
    expect(result.arrivedAt).toBe('2026-12-17T09:05:00Z');
  });

  it('stamps a skipped task as settled, exactly as the service does', () => {
    const result = applyIntents(visit({ tasks: [task('task-1')] }), [
      intent('task.skip', { taskId: 'task-1', reason: 'No access' }, '2026-12-17T10:00:00Z'),
    ]);

    // `completedAt` means settled-at. `skipTask` writes it on a skip, so an overlay that
    // left it null would show one thing on the phone and another on the certificate.
    expect(result.tasks[0]?.status).toBe('SKIPPED');
    expect(result.tasks[0]?.completedAt).toBe('2026-12-17T10:00:00Z');
    expect(result.tasks[0]?.skippedReason).toBe('No access');
  });

  it('does not re-open a task the server already settled', () => {
    const result = applyIntents(
      visit({ tasks: [task('task-1', { status: 'COMPLETED', completedAt: '2026-12-17T09:30:00Z' })] }),
      [intent('task.skip', { taskId: 'task-1', reason: 'No access' }, '2026-12-17T10:00:00Z')],
    );

    expect(result.tasks[0]?.status).toBe('COMPLETED');
    expect(result.tasks[0]?.skippedReason).toBeNull();
  });

  it('keeps an outcome the office recorded over one still queued', () => {
    const result = applyIntents(visit({ status: 'ON_SITE', outcome: 'NO_FAULT_FOUND' }), [
      intent('visit.complete', { visitId: 'visit-1', outcome: 'FIXED' }, '2026-12-17T09:50:00Z'),
    ]);

    expect(result.outcome).toBe('NO_FAULT_FOUND');
  });
});

describe('ignoring what it cannot trust', () => {
  it('ignores an intent for another visit on the same job', () => {
    const result = applyIntents(visit(), [
      intent('visit.arrive', { visitId: 'visit-2' }, '2026-12-17T09:05:00Z'),
    ]);

    expect(result.status).toBe('PLANNED');
  });

  it('ignores a task intent for a task this visit does not hold', () => {
    const result = applyIntents(visit({ tasks: [task('task-1')] }), [
      intent('task.complete', { taskId: 'task-9' }, '2026-12-17T09:30:00Z'),
    ]);

    expect(result.tasks[0]?.status).toBe('PENDING');
  });

  it('ignores a mutation name it does not know', () => {
    const result = applyIntents(visit(), [
      intent('visit.teleport', { visitId: 'visit-1' }, '2026-12-17T09:05:00Z'),
    ]);

    expect(result).toEqual(visit());
  });

  it.each([
    ['a missing payload', undefined],
    ['a null payload', null],
    ['a payload that is not an object', 'visit-1'],
    ['a payload with no visitId', { note: 'arrived' }],
    ['a payload whose visitId is not a string', { visitId: 42 }],
  ])('ignores %s rather than guessing', (_label, payload) => {
    const result = applyIntents(visit(), [
      intent('visit.arrive', payload, '2026-12-17T09:05:00Z'),
    ]);

    expect(result.status).toBe('PLANNED');
  });

  it('ignores a completion with no outcome, because the office cannot store one', () => {
    const result = applyIntents(visit({ status: 'ON_SITE' }), [
      intent('visit.complete', { visitId: 'visit-1' }, '2026-12-17T09:50:00Z'),
    ]);

    expect(result.status).toBe('ON_SITE');
  });

  it('ignores a skip with no reason, which compliance reporting would need', () => {
    const result = applyIntents(visit({ tasks: [task('task-1')] }), [
      intent('task.skip', { taskId: 'task-1' }, '2026-12-17T10:00:00Z'),
    ]);

    expect(result.tasks[0]?.status).toBe('PENDING');
  });

  it('changes nothing when there is nothing queued', () => {
    expect(applyIntents(visit(), [])).toEqual(visit());
  });
});

describe('marking what is still unsent', () => {
  it('names the tasks with queued changes', () => {
    const ids = unsentTaskIds([
      intent('task.complete', { taskId: 'task-1' }, '2026-12-17T09:30:00Z'),
      intent('task.skip', { taskId: 'task-2', reason: 'No access' }, '2026-12-17T09:40:00Z'),
      intent('visit.arrive', { visitId: 'visit-1' }, '2026-12-17T09:05:00Z'),
    ]);

    expect([...ids].sort()).toEqual(['task-1', 'task-2']);
  });

  it('reports a queued visit change, and only for this visit', () => {
    const queued = [intent('visit.arrive', { visitId: 'visit-1' }, '2026-12-17T09:05:00Z')];

    expect(hasUnsentVisitChange('visit-1', queued)).toBe(true);
    expect(hasUnsentVisitChange('visit-2', queued)).toBe(false);
  });

  it('counts a queued signature as an unsent visit change', () => {
    expect(
      hasUnsentVisitChange('visit-1', [
        intent('visit.sign', { visitId: 'visit-1', signedByName: 'A. Okonkwo' }, '2026-12-17T11:20:00Z'),
      ]),
    ).toBe(true);
  });

  it('does not count a task change as a visit change', () => {
    expect(
      hasUnsentVisitChange('visit-1', [
        intent('task.complete', { taskId: 'task-1' }, '2026-12-17T09:30:00Z'),
      ]),
    ).toBe(false);
  });
});
