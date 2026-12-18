import { randomUUID } from 'expo-crypto';
import type {
  HandsetMutationName,
  HandsetVisit,
  HandsetVisitOutcome,
} from '@cafm/domain';
import type { JsonValue } from '@cafm/sync';
import { syncEngine } from '../sync/client';
import { arrivalFix } from './location';

/**
 * What an engineer can do to a visit from the handset.
 *
 * Each of these only writes to the outbox. Nothing here talks to the server, waits for
 * it, or cares whether there is signal: the queue is on disk, so the work is safe the
 * moment the tap returns, and the screen re-reads the queue to show it. An action that
 * awaited the network would leave an engineer holding a spinner in a plant room.
 *
 * `occurredAt` is when the engineer did the thing, never when it was sent. The server
 * records that timestamp, an SLA is measured on it, and a handset that regains signal at
 * 17:00 must not turn a 09:05 arrival into a late one.
 */

/** The job id. Entries in one stream are delivered in order; separate jobs are not. */
function streamFor(visit: HandsetVisit): string {
  return visit.job.id;
}

async function enqueue(
  stream: string,
  name: HandsetMutationName,
  payload: Record<string, JsonValue>,
): Promise<void> {
  const engine = await syncEngine();
  await engine.enqueue({
    type: 'mutation',
    // The server's idempotency key. From `expo-crypto` rather than `Math.random`, because
    // a collision here is either a duplicated certificate or a suppressed one.
    id: randomUUID(),
    stream,
    name,
    payload,
    occurredAt: new Date().toISOString(),
  });

  // Durable already, so sending is opportunistic: the engineer is not kept waiting and a
  // failure shows in the sync card rather than as a dialogue over the task they just did.
  void engine.flush().catch(() => {});
}

export async function startTravel(visit: HandsetVisit): Promise<void> {
  await enqueue(streamFor(visit), 'visit.travel', { visitId: visit.id });
}

export async function recordArrival(visit: HandsetVisit): Promise<void> {
  // A position if the device can produce one in a few seconds, and nothing if it cannot.
  // `arrivalFix` never throws and never waits longer than that, because the arrival is the
  // thing that matters: it corroborates attendance, it does not authorise it. See
  // docs/decisions/0008-arrival-location-corroborates.md.
  const fix = await arrivalFix();

  const payload: Record<string, JsonValue> = { visitId: visit.id };
  if (fix) {
    payload.latitude = fix.latitude;
    payload.longitude = fix.longitude;
    // Omitted rather than sent as null where the platform gave no estimate: the wire
    // schema has them optional, and an absent accuracy already means "unknown".
    if (fix.accuracyM !== null) payload.accuracyM = fix.accuracyM;
    if (fix.mocked !== null) payload.mocked = fix.mocked;
  }

  await enqueue(streamFor(visit), 'visit.arrive', payload);
}

export async function completeTask(visit: HandsetVisit, taskId: string): Promise<void> {
  await enqueue(streamFor(visit), 'task.complete', { taskId });
}

export async function skipTask(
  visit: HandsetVisit,
  taskId: string,
  reason: string,
): Promise<void> {
  await enqueue(streamFor(visit), 'task.skip', { taskId, reason });
}

export async function completeVisit(
  visit: HandsetVisit,
  outcome: HandsetVisitOutcome,
  outcomeNotes?: string,
): Promise<void> {
  await enqueue(streamFor(visit), 'visit.complete', {
    visitId: visit.id,
    outcome,
    ...(outcomeNotes !== undefined && outcomeNotes.length > 0 ? { outcomeNotes } : {}),
  });
}
