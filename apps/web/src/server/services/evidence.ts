import 'server-only';
import type { EvidenceKind } from '../../../generated/prisma/enums';
import type { TenantDb } from '../db';
import type { RequestContext } from '../auth';
import { recordAudit } from '../audit';
import { DomainError } from './jobs';

/**
 * Photos, signatures and documents captured in the field.
 *
 * The file itself is already in object storage by the time this runs — the handset
 * uploads it separately, because a 3MB photo must not ride inside a mutation that is
 * being retried on a bad connection. This records what the file *is* and what it belongs
 * to, which is the part that matters to an auditor.
 */

export interface AttachEvidenceInput {
  kind: EvidenceKind;
  /** Where the upload landed. Produced by the upload endpoint, not by the device. */
  storageKey: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  /** SHA-256 of the bytes, so a later swap is detectable. */
  checksum?: string;
  jobId?: string;
  visitId?: string;
  taskId?: string;
  formResponseId?: string;
  formFieldId?: string;
  caption?: string;
  /** When the engineer took it, which is not when it synced. */
  capturedAt?: Date;
  capturedLatitude?: number;
  capturedLongitude?: number;
  deviceId?: string;
}

export async function attachEvidence(
  db: TenantDb,
  ctx: RequestContext,
  input: AttachEvidenceInput,
): Promise<{ evidenceId: string; replayed: boolean }> {
  if (input.storageKey.trim().length === 0) {
    throw new DomainError('Evidence needs a storage key', 'evidence_storage_key_required');
  }
  if (!input.jobId && !input.visitId && !input.taskId && !input.formResponseId) {
    throw new DomainError(
      'Evidence must belong to a job, visit, task or form response',
      'evidence_unattached',
    );
  }

  // The storage key is derived from the device's blob id, so the same file arriving twice
  // is the retry case and not a second photo. Attaching it twice would put a duplicate in
  // front of an auditor.
  const existing = await db.evidence.findFirst({
    where: { orgId: ctx.orgId, storageKey: input.storageKey },
    select: { id: true },
  });
  if (existing) return { evidenceId: existing.id, replayed: true };

  const evidence = await db.evidence.create({
    data: {
      orgId: ctx.orgId,
      kind: input.kind,
      storageKey: input.storageKey,
      filename: input.filename,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      checksum: input.checksum ?? null,
      jobId: input.jobId ?? null,
      visitId: input.visitId ?? null,
      taskId: input.taskId ?? null,
      formResponseId: input.formResponseId ?? null,
      formFieldId: input.formFieldId ?? null,
      caption: input.caption ?? null,
      capturedAt: input.capturedAt ?? null,
      capturedLatitude: input.capturedLatitude ?? null,
      capturedLongitude: input.capturedLongitude ?? null,
      deviceId: input.deviceId ?? null,
      uploadedByUserId: ctx.userId,
    },
    select: { id: true },
  });

  await recordAudit(db, ctx, {
    action: 'evidence.attached',
    entityType: 'Evidence',
    entityId: evidence.id,
    changes: {
      kind: input.kind,
      filename: input.filename,
      sizeBytes: input.sizeBytes,
      jobId: input.jobId ?? null,
      visitId: input.visitId ?? null,
    },
    actorKind: 'MOBILE',
  });

  return { evidenceId: evidence.id, replayed: false };
}
