import 'server-only';
import type { Prisma } from '../../../generated/prisma/client';
import type { TenantDb } from '../db';
import type { RequestContext } from '../auth';
import { recordAudit } from '../audit';
import { DomainError } from './jobs';

/**
 * Form submission from a handset.
 *
 * A response is immutable once submitted. That is not tidiness: a completed fire alarm
 * form is the evidence that the work was done, and evidence that can be edited after the
 * fact is not evidence. Corrections are a new response, not a rewrite of the old one.
 */

export interface SubmitFormInput {
  /** The device's id for this submission. `FormResponse.clientMutationId`. */
  clientMutationId: string;
  templateId: string;
  jobId?: string;
  visitId?: string;
  taskId?: string;
  answers: Prisma.InputJsonValue;
  at?: Date;
}

export interface SubmittedForm {
  formResponseId: string;
  submittedAt: Date;
  /** True when this submission had already been recorded and was returned unchanged. */
  replayed: boolean;
}

export async function submitForm(
  db: TenantDb,
  ctx: RequestContext,
  input: SubmitFormInput,
): Promise<SubmittedForm> {
  const at = input.at ?? new Date();

  // The schema carries `@@unique([orgId, clientMutationId])` precisely so that this is a
  // lookup rather than a hope.
  const existing = await db.formResponse.findFirst({
    where: { orgId: ctx.orgId, clientMutationId: input.clientMutationId },
    select: { id: true, submittedAt: true },
  });
  if (existing) {
    return {
      formResponseId: existing.id,
      submittedAt: existing.submittedAt ?? at,
      replayed: true,
    };
  }

  const template = await db.formTemplate.findFirst({
    where: { id: input.templateId, orgId: ctx.orgId },
    select: { id: true, isPublished: true, code: true, version: true },
  });
  if (!template) throw new DomainError('No such form template', 'form_template_not_found');
  if (!template.isPublished) {
    throw new DomainError(
      'That form template is not published and cannot be submitted against',
      'form_template_unpublished',
    );
  }

  const response = await db.formResponse.create({
    data: {
      orgId: ctx.orgId,
      templateId: template.id,
      jobId: input.jobId ?? null,
      visitId: input.visitId ?? null,
      taskId: input.taskId ?? null,
      answers: input.answers,
      submittedAt: at,
      submittedByUserId: ctx.userId,
      clientMutationId: input.clientMutationId,
    },
    select: { id: true },
  });

  await recordAudit(db, ctx, {
    action: 'form.submitted',
    entityType: 'FormResponse',
    entityId: response.id,
    changes: {
      template: `${template.code} v${template.version}`,
      jobId: input.jobId ?? null,
      visitId: input.visitId ?? null,
    },
    actorKind: 'MOBILE',
  });

  return { formResponseId: response.id, submittedAt: at, replayed: false };
}
