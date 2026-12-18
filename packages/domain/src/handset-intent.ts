import type {
  HandsetTask,
  HandsetTaskStatus,
  HandsetVisit,
  HandsetVisitOutcome,
  HandsetVisitStatus,
} from './handset';

/**
 * What a handset may send, and what the screen should show before it lands.
 *
 * The mirror holds the server's truth. The outbox holds the device's intent. Between
 * tapping "arrived" and the server hearing about it there is a gap — seconds with signal,
 * hours without — and in that gap neither source alone is right: the mirror says the
 * engineer is still travelling, and the queue says nothing about the rest of the job.
 *
 * So the screen renders the mirror with unsent intent laid over it. Nothing is written
 * back to the mirror, which matters: a pull replaces mirrored records wholesale, so a
 * local edit would be erased the moment the device regained signal while the push was
 * still queued — the engineer would watch their arrival disappear. Intent lives in the
 * queue, which a pull never touches, and stops being applied when the entry is delivered
 * and removed. The overlay is therefore self-cancelling, with no reconciliation step and
 * nothing to clean up.
 */

export type HandsetMutationName =
  | 'visit.travel'
  | 'visit.arrive'
  | 'visit.complete'
  | 'visit.sign'
  | 'task.complete'
  | 'task.skip'
  | 'form.submit'
  | 'evidence.attach';

export interface VisitTravelPayload {
  visitId: string;
}

export interface VisitArrivePayload {
  visitId: string;
  /** Corroborates attendance where the device allowed it. Absent is normal. */
  latitude?: number;
  longitude?: number;
  /** The device's error estimate in metres. Absent where the API gave none. */
  accuracyM?: number;
  /** The operating system's own word that this came from a mock provider. */
  mocked?: boolean;
}

export interface VisitCompletePayload {
  visitId: string;
  outcome: HandsetVisitOutcome;
  outcomeNotes?: string;
  recommendation?: string;
}

export interface VisitSignPayload {
  visitId: string;
  signedByName: string;
  signedByRole?: string;
}

export interface TaskCompletePayload {
  taskId: string;
  notes?: string;
}

export interface TaskSkipPayload {
  taskId: string;
  /** Required: compliance reporting has to be able to say why a task was not done. */
  reason: string;
}

/** One queued mutation, as the overlay sees it. */
export interface QueuedIntent {
  readonly name: string;
  readonly payload: unknown;
  readonly occurredAt: string;
}

/**
 * How far through a visit each status is.
 *
 * `ABORTED` ranks with `COMPLETED` because both are endings — an overlay must not drag a
 * visit the office has already closed back to "on site".
 */
const RANK: Record<HandsetVisitStatus, number> = {
  PLANNED: 0,
  DISPATCHED: 1,
  TRAVELLING: 2,
  ON_SITE: 3,
  COMPLETED: 4,
  ABORTED: 4,
};

/** A task the server has already settled is not for an overlay to re-open. */
const SETTLED: readonly HandsetTaskStatus[] = ['COMPLETED', 'SKIPPED'];

/**
 * Lay unsent intent over a mirrored visit.
 *
 * Intents are applied in the order given, which is the order the queue will send them.
 * Anything this version does not recognise — a mutation a newer build enqueued before the
 * app was downgraded, a payload that does not match its name — is skipped rather than
 * guessed at. A screen showing slightly stale truth is recoverable; one showing invented
 * state is not.
 */
export function applyIntents(
  visit: HandsetVisit,
  intents: readonly QueuedIntent[],
): HandsetVisit {
  let next = visit;

  for (const intent of intents) {
    switch (intent.name) {
      case 'visit.travel': {
        const payload = visitPayload(intent.payload);
        if (payload?.visitId !== visit.id) break;
        next = advance(next, 'TRAVELLING', {
          travelStartedAt: earliest(next.travelStartedAt, intent.occurredAt),
        });
        break;
      }

      case 'visit.arrive': {
        const payload = arrivePayload(intent.payload);
        if (payload?.visitId !== visit.id) break;
        // Earliest wins, exactly as the service does on a replay. An engineer who arrived
        // at 09:05 and whose handset re-sent at 11:00 did not arrive at 11:00, and the
        // screen must not imply otherwise while the office will record 09:05.
        //
        // The position goes with the arrival it was taken at, so it is only laid over
        // where the mirror has none — the server keeps the first arrival's fix and
        // discards a later one, and the overlay has to tell the same story.
        const unlocated = next.arrivalLatitude === null || next.arrivalLongitude === null;
        next = advance(next, 'ON_SITE', {
          arrivedAt: earliest(next.arrivedAt, intent.occurredAt),
          ...(unlocated && payload.latitude !== undefined && payload.longitude !== undefined
            ? {
                arrivalLatitude: payload.latitude,
                arrivalLongitude: payload.longitude,
                arrivalAccuracyM: payload.accuracyM ?? null,
                arrivalMocked: payload.mocked ?? null,
              }
            : {}),
        });
        break;
      }

      case 'visit.complete': {
        const payload = completePayload(intent.payload);
        if (payload === null || payload.visitId !== visit.id) break;
        next = advance(next, 'COMPLETED', {
          departedAt: earliest(next.departedAt, intent.occurredAt),
          outcome: next.outcome ?? payload.outcome,
          outcomeNotes: next.outcomeNotes ?? payload.outcomeNotes ?? null,
          recommendation: next.recommendation ?? payload.recommendation ?? null,
        });
        break;
      }

      case 'visit.sign': {
        const payload = signPayload(intent.payload);
        if (payload === null || payload.visitId !== visit.id) break;
        // Latest wins, unlike every other field here, and it has to: a signature in the
        // outbox was captured after whatever the mirror holds, because it has not been
        // sent yet. An engineer who recaptured a smudged signature must see the new one.
        next = {
          ...next,
          signedByName: payload.signedByName,
          signedByRole: payload.signedByRole ?? null,
          signedAt: intent.occurredAt,
        };
        break;
      }

      case 'task.complete': {
        const payload = taskCompletePayload(intent.payload);
        if (payload === null) break;
        next = withTask(next, payload.taskId, (task) => ({
          ...task,
          status: 'COMPLETED',
          completedAt: earliest(task.completedAt, intent.occurredAt),
        }));
        break;
      }

      case 'task.skip': {
        const payload = taskSkipPayload(intent.payload);
        if (payload === null) break;
        next = withTask(next, payload.taskId, (task) => ({
          ...task,
          status: 'SKIPPED',
          skippedReason: payload.reason,
          // `completedAt` is settled-at, not done-at: the service stamps it on a skip too,
          // because compliance reporting has to say when a task was dealt with and not
          // only whether. The name is a trap and the overlay has to match the server
          // rather than the word.
          completedAt: earliest(task.completedAt, intent.occurredAt),
        }));
        break;
      }

      // form.submit and evidence.attach change nothing a visit card shows. They are named
      // so this switch stays exhaustive over the vocabulary rather than silently ignoring
      // a name someone adds later.
      default:
        break;
    }
  }

  return next;
}

/** Which of a visit's items are still unsent, so the screen can mark them. */
export function unsentTaskIds(intents: readonly QueuedIntent[]): Set<string> {
  const ids = new Set<string>();
  for (const intent of intents) {
    if (intent.name === 'task.complete') {
      const payload = taskCompletePayload(intent.payload);
      if (payload) ids.add(payload.taskId);
    }
    if (intent.name === 'task.skip') {
      const payload = taskSkipPayload(intent.payload);
      if (payload) ids.add(payload.taskId);
    }
  }
  return ids;
}

/** Whether a visit's own state is waiting to be sent. */
export function hasUnsentVisitChange(
  visitId: string,
  intents: readonly QueuedIntent[],
): boolean {
  return intents.some((intent) => {
    if (
      intent.name !== 'visit.travel' &&
      intent.name !== 'visit.arrive' &&
      intent.name !== 'visit.complete' &&
      intent.name !== 'visit.sign'
    ) {
      return false;
    }
    return visitPayload(intent.payload)?.visitId === visitId;
  });
}

/**
 * Move a visit forward, never back.
 *
 * The mirror can be ahead of the queue: the office may have closed a visit that the
 * device still has a queued "arrived" for, and replaying that intent over the top would
 * show an engineer a job reopening itself.
 */
function advance(
  visit: HandsetVisit,
  status: HandsetVisitStatus,
  changes: Partial<HandsetVisit>,
): HandsetVisit {
  const ranked = RANK[status] > RANK[visit.status] ? status : visit.status;
  return { ...visit, ...changes, status: ranked };
}

function withTask(
  visit: HandsetVisit,
  taskId: string,
  change: (task: HandsetTask) => HandsetTask,
): HandsetVisit {
  let touched = false;
  const tasks = visit.tasks.map((task) => {
    if (task.id !== taskId || SETTLED.includes(task.status)) return task;
    touched = true;
    return change(task);
  });
  return touched ? { ...visit, tasks } : visit;
}

/** The earlier of what we hold and what was recorded, treating absence as unknown. */
function earliest(held: string | null, recorded: string): string {
  if (held === null) return recorded;
  return Date.parse(held) <= Date.parse(recorded) ? held : recorded;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function visitPayload(value: unknown): { visitId: string } | null {
  const fields = record(value);
  const visitId = text(fields?.['visitId']);
  return visitId === undefined ? null : { visitId };
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * The arrival, and the position if one came with it.
 *
 * A malformed position is dropped and the arrival is kept. Losing the overlay's
 * corroboration line is a cosmetic failure; losing the arrival is an engineer watching
 * the button they pressed undo itself.
 */
function arrivePayload(value: unknown): VisitArrivePayload | null {
  const fields = record(value);
  const visitId = text(fields?.['visitId']);
  if (visitId === undefined) return null;

  const latitude = finite(fields?.['latitude']);
  const longitude = finite(fields?.['longitude']);
  const accuracyM = finite(fields?.['accuracyM']);
  const mocked = fields?.['mocked'];

  return {
    visitId,
    ...(latitude !== undefined && longitude !== undefined ? { latitude, longitude } : {}),
    ...(accuracyM !== undefined && accuracyM >= 0 ? { accuracyM } : {}),
    ...(typeof mocked === 'boolean' ? { mocked } : {}),
  };
}

function completePayload(value: unknown): VisitCompletePayload | null {
  const fields = record(value);
  const visitId = text(fields?.['visitId']);
  const outcome = text(fields?.['outcome']);
  if (visitId === undefined || outcome === undefined) return null;
  return {
    visitId,
    outcome: outcome as HandsetVisitOutcome,
    ...(text(fields?.['outcomeNotes']) === undefined
      ? {}
      : { outcomeNotes: text(fields?.['outcomeNotes']) }),
    ...(text(fields?.['recommendation']) === undefined
      ? {}
      : { recommendation: text(fields?.['recommendation']) }),
  };
}

function signPayload(value: unknown): VisitSignPayload | null {
  const fields = record(value);
  const visitId = text(fields?.['visitId']);
  const signedByName = text(fields?.['signedByName']);
  if (visitId === undefined || signedByName === undefined) return null;
  const signedByRole = text(fields?.['signedByRole']);
  return {
    visitId,
    signedByName,
    ...(signedByRole === undefined ? {} : { signedByRole }),
  };
}

function taskCompletePayload(value: unknown): TaskCompletePayload | null {
  const taskId = text(record(value)?.['taskId']);
  return taskId === undefined ? null : { taskId };
}

function taskSkipPayload(value: unknown): TaskSkipPayload | null {
  const fields = record(value);
  const taskId = text(fields?.['taskId']);
  const reason = text(fields?.['reason']);
  if (taskId === undefined || reason === undefined) return null;
  return { taskId, reason };
}
