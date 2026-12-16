'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { AuthError, requireContext } from '../../../../server/auth';
import { DomainError, createJob } from '../../../../server/services/jobs';
import { PRIORITIES } from '../../../../lib/vocabulary';

export interface NewJobResult {
  ok: boolean;
  error?: string;
}

const NewJob = z.object({
  siteId: z.uuid('Choose a site.'),
  title: z.string().trim().min(5, 'Give the job a title an engineer would understand.').max(200),
  description: z.string().trim().max(4000).optional(),
  priority: z.enum(PRIORITIES),
  type: z.enum(['REACTIVE', 'PPM', 'REMEDIAL', 'PROJECT', 'INSPECTION', 'QUOTED_WORKS']),
  assetId: z.union([z.uuid(), z.literal('')]).optional(),
});

/**
 * Raise a job.
 *
 * The client is derived from the site rather than taken from the form: a form that posts
 * both can post a mismatched pair, and `createJob` would reject it — but deriving it here
 * means there is nothing to reject. The SLA clock starts now, which is right for a job
 * logged by hand; a job raised from an inbound request inherits that request's receipt
 * time instead, which is `createJob`'s `slaStartAt`.
 */
export async function createJobAction(
  _previous: NewJobResult | undefined,
  formData: FormData,
): Promise<NewJobResult> {
  const parsed = NewJob.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the form.' };
  }
  const input = parsed.data;

  let created: { id: string } | undefined;
  try {
    created = await requireContext('job.write', async (db, ctx) => {
      const site = await db.site.findFirst({
        where: { id: input.siteId, orgId: ctx.orgId, archivedAt: null },
        select: { id: true, clientId: true },
      });
      if (!site) throw new DomainError('That site no longer exists', 'site_not_found');

      return createJob(db, ctx, {
        clientId: site.clientId,
        siteId: site.id,
        title: input.title,
        description: input.description || undefined,
        priority: input.priority,
        type: input.type,
        assetId: input.assetId || null,
      });
    });
  } catch (error) {
    if (error instanceof DomainError) return { ok: false, error: error.message };
    if (error instanceof AuthError) return { ok: false, error: error.message };
    console.error('createJob failed', error);
    return { ok: false, error: 'Something went wrong. The job was not raised.' };
  }

  revalidatePath('/jobs');
  revalidatePath('/schedule');
  // Outside the try: `redirect` works by throwing, and catching it here would swallow it.
  redirect(`/jobs/${created.id}`);
}
