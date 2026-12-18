import 'server-only';
import { z } from 'zod';
import type { HandsetMutationName } from '@cafm/domain/handset-intent';
import type { Permission } from '@cafm/domain/permissions';
import { EvidenceKind, VisitOutcome } from '../../../generated/prisma/enums';
import type { TenantDb } from '../db';
import type { RequestContext } from '../auth';
import { transitionVisit, completeVisit, signVisit } from '../services/visits';
import { completeTask, skipTask } from '../services/tasks';
import { submitForm } from '../services/forms';
import { attachEvidence } from '../services/evidence';

/**
 * What a handset is allowed to ask the server to do.
 *
 * Each entry names its own permission, so a batch is not gated once at the door and then
 * trusted — `sync.push` says you may submit work at all, and this says what that work may
 * be. There is no generic "apply this change" mutation, on purpose: the set of things a
 * device can do is a list someone has to read and agree to.
 *
 * Every handler must be idempotent. Delivery is at-least-once (non-negotiable 12) and the
 * mutation-id record in `dispatch` is the second line of defence, not the first.
 */

export interface SyncHandlerContext {
  readonly occurredAt: Date;
  readonly deviceId: string | null;
}

export interface SyncHandler {
  readonly permission: Permission;
  run(
    db: TenantDb,
    ctx: RequestContext,
    payload: unknown,
    meta: SyncHandlerContext,
  ): Promise<unknown>;
}

const uuid = z.string().uuid();

function handler<S extends z.ZodType>(
  permission: Permission,
  schema: S,
  run: (
    db: TenantDb,
    ctx: RequestContext,
    input: z.infer<S>,
    meta: SyncHandlerContext,
  ) => Promise<unknown>,
): SyncHandler {
  return {
    permission,
    run: (db, ctx, payload, meta) => run(db, ctx, schema.parse(payload) as z.infer<S>, meta),
  };
}

/**
 * Every mutation a handset may send.
 *
 * Keyed by `HandsetMutationName` rather than by `string`, so the vocabulary the device
 * compiles and the one the server implements cannot drift apart: adding a name to the
 * contract without a handler fails to compile here, and a handler for a name the contract
 * does not carry fails too. The device would otherwise discover the mismatch by having a
 * morning's work rejected as `unknown_mutation`.
 */
export const SYNC_HANDLERS: Readonly<Record<HandsetMutationName, SyncHandler>> = {
  'visit.travel': handler(
    'visit.complete',
    z.object({ visitId: uuid }),
    (db, ctx, input, meta) =>
      transitionVisit(db, ctx, input.visitId, 'TRAVELLING', meta.occurredAt),
  ),

  'visit.arrive': handler(
    'visit.complete',
    z.object({
      visitId: uuid,
      // All three optional together, because a handset with no permission, no signal or
      // no patience sends an arrival with no position at all — and must still be heard.
      latitude: z.number().min(-90).max(90).optional(),
      longitude: z.number().min(-180).max(180).optional(),
      /** The device's error estimate. Bounded so a nonsense field cannot reach the row. */
      accuracyM: z.number().min(0).max(1_000_000).optional(),
      /** Passed through as the device reported it; see `ArrivalLocation.mocked`. */
      mocked: z.boolean().optional(),
    }),
    (db, ctx, input, meta) =>
      transitionVisit(
        db,
        ctx,
        input.visitId,
        'ON_SITE',
        meta.occurredAt,
        input.latitude !== undefined && input.longitude !== undefined
          ? {
              latitude: input.latitude,
              longitude: input.longitude,
              accuracyM: input.accuracyM ?? null,
              mocked: input.mocked ?? null,
            }
          : undefined,
      ),
  ),

  'visit.complete': handler(
    'visit.complete',
    z.object({
      visitId: uuid,
      // Taken from the generated enum rather than retyped. A hand-written list drifts
      // from the schema silently, and the drift shows up as a handset that cannot close
      // a job.
      outcome: z.enum(VisitOutcome),
      outcomeNotes: z.string().max(4_000).optional(),
      recommendation: z.string().max(4_000).optional(),
    }),
    (db, ctx, input, meta) =>
      completeVisit(db, ctx, {
        visitId: input.visitId,
        outcome: input.outcome,
        ...(input.outcomeNotes === undefined ? {} : { outcomeNotes: input.outcomeNotes }),
        ...(input.recommendation === undefined ? {} : { recommendation: input.recommendation }),
        at: meta.occurredAt,
      }),
  ),

  'task.complete': handler(
    'visit.complete',
    z.object({ taskId: uuid, notes: z.string().max(4_000).optional() }),
    (db, ctx, input, meta) =>
      completeTask(db, ctx, {
        taskId: input.taskId,
        at: meta.occurredAt,
        ...(input.notes === undefined ? {} : { notes: input.notes }),
      }),
  ),

  'task.skip': handler(
    'visit.complete',
    z.object({ taskId: uuid, reason: z.string().min(1).max(4_000) }),
    (db, ctx, input, meta) =>
      skipTask(db, ctx, { taskId: input.taskId, reason: input.reason, at: meta.occurredAt }),
  ),

  'form.submit': handler(
    'visit.complete',
    z.object({
      clientMutationId: z.string().min(1).max(200),
      templateId: uuid,
      jobId: uuid.optional(),
      visitId: uuid.optional(),
      taskId: uuid.optional(),
      answers: z.record(z.string(), z.json()),
    }),
    (db, ctx, input, meta) =>
      submitForm(db, ctx, {
        clientMutationId: input.clientMutationId,
        templateId: input.templateId,
        ...(input.jobId === undefined ? {} : { jobId: input.jobId }),
        ...(input.visitId === undefined ? {} : { visitId: input.visitId }),
        ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
        answers: input.answers,
        at: meta.occurredAt,
      }),
  ),

  'visit.sign': handler(
    'visit.complete',
    z.object({
      visitId: uuid,
      signedByName: z.string().min(1).max(200),
      signedByRole: z.string().max(200).optional(),
      // Written by the upload endpoint; the device sends `{ $blob }` and the engine
      // substitutes. A device that could name a key could sign with someone else's hand.
      storageKey: z.string().min(1).max(500),
      filename: z.string().min(1).max(255),
      mimeType: z.string().min(1).max(127),
      sizeBytes: z.number().int().positive(),
      checksum: z.string().max(128).optional(),
    }),
    (db, ctx, input, meta) =>
      signVisit(db, ctx, {
        visitId: input.visitId,
        signedByName: input.signedByName,
        ...(input.signedByRole === undefined ? {} : { signedByRole: input.signedByRole }),
        storageKey: input.storageKey,
        filename: input.filename,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        ...(input.checksum === undefined ? {} : { checksum: input.checksum }),
        at: meta.occurredAt,
        ...(meta.deviceId === null ? {} : { deviceId: meta.deviceId }),
      }),
  ),

  'evidence.attach': handler(
    'visit.complete',
    z.object({
      kind: z.enum(EvidenceKind),
      // Written by the upload endpoint, never chosen by the device: a handset that could
      // pick its own storage key could point evidence at somebody else's file.
      storageKey: z.string().min(1).max(500),
      filename: z.string().min(1).max(255),
      mimeType: z.string().min(1).max(127),
      sizeBytes: z.number().int().positive(),
      checksum: z.string().max(128).optional(),
      jobId: uuid.optional(),
      visitId: uuid.optional(),
      taskId: uuid.optional(),
      formResponseId: uuid.optional(),
      formFieldId: z.string().max(200).optional(),
      caption: z.string().max(1_000).optional(),
      capturedAt: z.string().optional(),
      capturedLatitude: z.number().min(-90).max(90).optional(),
      capturedLongitude: z.number().min(-180).max(180).optional(),
    }),
    (db, ctx, input, meta) =>
      attachEvidence(db, ctx, {
        kind: input.kind,
        storageKey: input.storageKey,
        filename: input.filename,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        ...(input.checksum === undefined ? {} : { checksum: input.checksum }),
        ...(input.jobId === undefined ? {} : { jobId: input.jobId }),
        ...(input.visitId === undefined ? {} : { visitId: input.visitId }),
        ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
        ...(input.formResponseId === undefined ? {} : { formResponseId: input.formResponseId }),
        ...(input.formFieldId === undefined ? {} : { formFieldId: input.formFieldId }),
        ...(input.caption === undefined ? {} : { caption: input.caption }),
        capturedAt: input.capturedAt ? new Date(input.capturedAt) : meta.occurredAt,
        ...(input.capturedLatitude === undefined
          ? {}
          : { capturedLatitude: input.capturedLatitude }),
        ...(input.capturedLongitude === undefined
          ? {}
          : { capturedLongitude: input.capturedLongitude }),
        ...(meta.deviceId === null ? {} : { deviceId: meta.deviceId }),
      }),
  ),
};

/**
 * The handler for a name a device sent, or `undefined`.
 *
 * `Object.hasOwn` rather than a bare index: the name arrives from a handset, and
 * `__proto__` or `constructor` would otherwise resolve to something that is not a handler
 * at all and is not ours. The caller turns `undefined` into a rejection the device can
 * read.
 */
export function handlerFor(name: string): SyncHandler | undefined {
  if (!Object.hasOwn(SYNC_HANDLERS, name)) return undefined;
  return SYNC_HANDLERS[name as HandsetMutationName];
}
