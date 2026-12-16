import 'server-only';
import { z } from 'zod';
import type { Prisma } from '../../../generated/prisma/client';
import type { SyncSession } from '../auth';
import { DomainError } from '../services/jobs';
import { SYNC_HANDLERS } from './handlers';

/** One entry as the handset sends it. */
export const incomingMutation = z.object({
  /** The device's id for this mutation, stable across retries. The dedupe key. */
  id: z.string().min(1).max(200),
  /** The ordered stream it belongs to, normally a job id. Recorded, not enforced here. */
  stream: z.string().min(1).max(200),
  name: z.string().min(1).max(100),
  payload: z.unknown(),
  occurredAt: z.string().min(1),
});

export type IncomingMutation = z.infer<typeof incomingMutation>;

export const syncRequest = z.object({
  deviceId: z.string().max(200).optional(),
  mutations: z.array(incomingMutation).min(1).max(200),
});

export type MutationResult =
  /** Applied, or already had been. */
  | { id: string; status: 'accepted'; result: unknown; replayed: boolean }
  /** Refused on its merits. Sending it again unchanged will be refused again. */
  | { id: string; status: 'rejected'; code: string; message: string }
  /** We broke, not the device. Worth trying again. */
  | { id: string; status: 'failed'; message: string }
  /** Not attempted, because something earlier in its stream did not go through. */
  | { id: string; status: 'skipped'; message: string };

/** Thrown to abort the transaction while still returning a structured refusal. */
class Refused extends Error {
  constructor(
    readonly code: string,
    readonly detail: string,
  ) {
    super(detail);
    this.name = 'Refused';
  }
}

/** Prisma's "an expected record was not found" — `findFirstOrThrow` on another tenant's row. */
const PRISMA_NOT_FOUND = 'P2025';

function prismaCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('code' in error)) return null;
  const code = (error as { code: unknown }).code;
  return typeof code === 'string' ? code : null;
}

/**
 * Apply one mutation, exactly once.
 *
 * The record of the mutation id is written **before** the handler runs, not after. That
 * ordering is the whole mechanism: the unique index on `(orgId, clientMutationId)` means
 * a concurrent duplicate blocks on the index and then loses, so the handler cannot run
 * twice in parallel. Writing the record afterwards would leave a window in which two
 * requests both find nothing and both apply the work.
 *
 * Everything happens in one transaction, so a handler that throws takes the record with
 * it and the device is free to try again. A handler that *refuses* also rolls back —
 * a refusal is not an outcome worth remembering, because the engineer may fix the cause
 * (produce the certificate, reopen the visit) and legitimately send the same work again.
 */
export async function applyMutation(
  session: SyncSession,
  incoming: IncomingMutation,
  deviceId: string | null,
): Promise<MutationResult> {
  const handler = SYNC_HANDLERS[incoming.name];
  if (!handler) {
    return {
      id: incoming.id,
      status: 'rejected',
      code: 'unknown_mutation',
      message: `This server does not handle ${incoming.name}`,
    };
  }

  if (!session.allows(handler.permission)) {
    return {
      id: incoming.id,
      status: 'rejected',
      code: 'forbidden',
      message: `Permission denied: ${handler.permission}`,
    };
  }

  const occurredAt = new Date(incoming.occurredAt);
  if (Number.isNaN(occurredAt.getTime())) {
    return {
      id: incoming.id,
      status: 'rejected',
      code: 'invalid_occurred_at',
      message: 'occurredAt is not a date',
    };
  }

  try {
    return await session.run(async (db, ctx) => {
      // Claim the id first, with ON CONFLICT DO NOTHING rather than a caught exception:
      // in Postgres a failed statement aborts the whole transaction, so there would be
      // no way to read the existing row afterwards. A duplicate arriving at the same
      // moment blocks on the unique index until this transaction commits and then
      // claims nothing, which is what stops the handler running twice.
      const claim = await db.syncMutation.createMany({
        data: [
          {
            orgId: ctx.orgId,
            clientMutationId: incoming.id,
            name: incoming.name,
            submittedByUserId: ctx.userId,
            deviceId,
            occurredAt,
            result: {},
          },
        ],
        skipDuplicates: true,
      });

      if (claim.count === 0) {
        const already = await db.syncMutation.findFirst({
          where: { orgId: ctx.orgId, clientMutationId: incoming.id },
          select: { result: true },
        });
        return {
          id: incoming.id,
          status: 'accepted' as const,
          result: already?.result ?? null,
          replayed: true,
        };
      }

      let result: unknown;
      try {
        result = await handler.run(db, ctx, incoming.payload, { occurredAt, deviceId });
      } catch (error) {
        if (error instanceof DomainError) throw new Refused(error.code, error.message);
        if (error instanceof z.ZodError) {
          throw new Refused('invalid_payload', summarise(error));
        }
        if (prismaCode(error) === PRISMA_NOT_FOUND) {
          // The row is not in this tenant, or no longer exists. Retrying will never find
          // it, so this is a refusal and not a failure — otherwise a handset would keep
          // asking about a job that was cancelled out from under it.
          throw new Refused('not_found', 'That record does not exist in this organisation');
        }
        // Anything else is ours, not the device's. Let it become a 500 so the handset
        // retries rather than throwing the engineer's work away.
        throw error;
      }

      // Normalised to JSON before it is stored *and* before it is returned, so that a
      // replay answers with exactly the same shape as the original. A handler returning
      // a Date would otherwise give a Date the first time and an ISO string the second.
      const stored = toJson(result);

      await db.syncMutation.update({
        where: { orgId_clientMutationId: { orgId: ctx.orgId, clientMutationId: incoming.id } },
        data: { result: stored },
      });

      return { id: incoming.id, status: 'accepted' as const, result: stored, replayed: false };
    });
  } catch (error) {
    if (error instanceof Refused) {
      return { id: incoming.id, status: 'rejected', code: error.code, message: error.detail };
    }
    throw error;
  }
}

function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
}

function summarise(error: z.ZodError): string {
  const first = error.issues[0];
  if (!first) return 'The payload did not match what this mutation expects';
  const path = first.path.join('.');
  return path ? `${path}: ${first.message}` : first.message;
}


/**
 * Apply a batch, respecting the order within each stream.
 *
 * Streams are independent, so one job being refused must not hold up another — the same
 * rule the client's queue follows, for the same reason. Within a stream the order is
 * load-bearing, so the first entry that does not go through stops the rest: applying a
 * visit completion after its arrival was refused would record a visit that finished
 * without starting.
 *
 * Entries left unattempted come back as `skipped`, which is not a failure. The device
 * still holds them and will send them again behind whatever it fixes.
 */
export async function applyBatch(
  session: SyncSession,
  mutations: readonly IncomingMutation[],
  deviceId: string | null,
): Promise<MutationResult[]> {
  const streams = new Map<string, IncomingMutation[]>();
  for (const mutation of mutations) {
    const list = streams.get(mutation.stream);
    if (list) list.push(mutation);
    else streams.set(mutation.stream, [mutation]);
  }

  const results = new Map<string, MutationResult>();

  // Streams run one after another rather than in parallel: they each open a transaction
  // per mutation, and a handset's batch is small. Concurrency here would buy a few
  // milliseconds and cost a connection pool.
  for (const stream of streams.values()) {
    let blocked = false;
    for (const mutation of stream) {
      if (blocked) {
        results.set(mutation.id, {
          id: mutation.id,
          status: 'skipped',
          message: 'An earlier entry for this job did not go through',
        });
        continue;
      }

      let outcome: MutationResult;
      try {
        outcome = await applyMutation(session, mutation, deviceId);
      } catch (error) {
        outcome = {
          id: mutation.id,
          status: 'failed',
          message: error instanceof Error ? error.message : 'Unknown error',
        };
      }

      results.set(mutation.id, outcome);
      if (outcome.status !== 'accepted') blocked = true;
    }
  }

  // Back in the order they were sent, so the device can match them up positionally.
  return mutations.map(
    (m) =>
      results.get(m.id) ?? {
        id: m.id,
        status: 'failed' as const,
        message: 'No result was produced for this mutation',
      },
  );
}
