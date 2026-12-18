import {
  applyIntents,
  hasUnsentVisitChange,
  unsentTaskIds,
  type HandsetVisit,
  type QueuedIntent,
} from '@cafm/domain';
import { syncEngine } from '../sync/client';
import {
  unsentPhotosIn,
  unsentSignatureIn,
  type UnsentPhoto,
  type UnsentSignature,
} from './evidence';
import { workMirror } from './mirror';

export interface VisitView {
  /** The mirrored record with unsent intent laid over it: what to render. */
  visit: HandsetVisit;
  /** The same record as the office last described it, for "sent / not sent". */
  confirmed: HandsetVisit;
  /** Tasks with a change still in the queue. */
  unsentTasks: Set<string>;
  /** Whether the visit's own state is waiting to go. */
  unsentVisit: boolean;
  /** Photographs taken here that the office has not got yet, oldest first. */
  unsentPhotos: UnsentPhoto[];
  /** A signature captured here that the office has not got yet. */
  unsentSignature: UnsentSignature | null;
}

/**
 * One visit, as it should appear right now.
 *
 * Two sources, read together: the mirror for what the office knows, and the outbox for
 * what this engineer has done since. Neither alone is right in the gap between a tap and
 * a successful send, and that gap is the normal case rather than the exception.
 *
 * Both reads come off the same database, so this is cheap enough to do on every render
 * that matters and needs no cache to go stale.
 */
export async function readVisit(visitId: string): Promise<VisitView | null> {
  const mirror = await workMirror();
  const confirmed = await mirror.get(visitId);
  if (confirmed === null) return null;

  const engine = await syncEngine();
  const entries = await engine.queued(confirmed.job.id);
  // Uploads share the stream but say nothing a visit card shows, so only mutations are
  // laid over the record. `flatMap` rather than filter-then-map, because a filter does not
  // narrow the union and the alternative is a cast.
  const intents: QueuedIntent[] = entries.flatMap((record) =>
    record.entry.type === 'mutation'
      ? [
          {
            name: record.entry.name,
            payload: record.entry.payload,
            occurredAt: record.entry.occurredAt,
          },
        ]
      : [],
  );

  return {
    visit: applyIntents(confirmed, intents),
    confirmed,
    unsentTasks: unsentTaskIds(intents),
    unsentVisit: hasUnsentVisitChange(visitId, intents),
    // From the same read: the photographs are in the queue the intents came from, and
    // going back to disk for them would be a second answer to the same question.
    unsentPhotos: unsentPhotosIn(entries),
    unsentSignature: unsentSignatureIn(entries, visitId),
  };
}
