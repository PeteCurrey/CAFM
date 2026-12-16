'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { AuthError, requireContext } from '../../../../server/auth';
import {
  DomainError,
  acknowledgeJob,
  cancelJob,
  changePriority,
  endClockStop,
  startClockStop,
} from '../../../../server/services/jobs';
import { scheduleVisit } from '../../../../server/services/visits';
import { CLOCK_STOP_REASONS, PRIORITIES } from '../../../../lib/vocabulary';

/**
 * What the office can do to a job.
 *
 * Each action does three things and nothing else: validate the form, name the permission,
 * call the service. The business rules — idempotency, SLA recomputation, the audit entry —
 * live in the service, because the engineer app and any future integration call the same
 * functions and must not be able to skip them.
 *
 * Errors come back as a value rather than thrown, so the form can show them. An
 * unrecognised failure is deliberately not detailed to the caller.
 */

export interface ActionResult {
  ok: boolean;
  error?: string;
}

const Uuid = z.uuid();


/** Turn a thrown error into something a form can show, without leaking internals. */
async function run(jobId: string, fn: () => Promise<void>): Promise<ActionResult> {
  try {
    await fn();
  } catch (error) {
    if (error instanceof DomainError) return { ok: false, error: error.message };
    if (error instanceof AuthError) return { ok: false, error: error.message };
    console.error('job action failed', error);
    return { ok: false, error: 'Something went wrong. The change was not saved.' };
  }

  revalidatePath(`/jobs/${jobId}`);
  revalidatePath('/jobs');
  revalidatePath('/schedule');
  return { ok: true };
}

export async function acknowledgeJobAction(
  _previous: ActionResult | undefined,
  formData: FormData,
): Promise<ActionResult> {
  const parsed = Uuid.safeParse(formData.get('jobId'));
  if (!parsed.success) return { ok: false, error: 'Unknown job.' };

  return run(parsed.data, () =>
    requireContext('job.write', (db, ctx) => acknowledgeJob(db, ctx, parsed.data)),
  );
}

const PriorityForm = z.object({
  jobId: Uuid,
  priority: z.enum(PRIORITIES),
  reason: z.string().trim().max(500).optional(),
});

export async function changePriorityAction(
  _previous: ActionResult | undefined,
  formData: FormData,
): Promise<ActionResult> {
  const parsed = PriorityForm.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: 'Choose a priority.' };
  const { jobId, priority, reason } = parsed.data;

  return run(jobId, async () => {
    await requireContext('job.write', (db, ctx) =>
      changePriority(db, ctx, jobId, priority, reason || undefined),
    );
  });
}

const ClockStopForm = z.object({
  jobId: Uuid,
  reason: z.enum(CLOCK_STOP_REASONS),
  note: z.string().trim().max(500).optional(),
});

export async function startClockStopAction(
  _previous: ActionResult | undefined,
  formData: FormData,
): Promise<ActionResult> {
  const parsed = ClockStopForm.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: 'Choose a reason for stopping the clock.' };
  const { jobId, reason, note } = parsed.data;

  return run(jobId, async () => {
    await requireContext('job.write', (db, ctx) =>
      startClockStop(db, ctx, jobId, reason, note || undefined),
    );
  });
}

export async function endClockStopAction(
  _previous: ActionResult | undefined,
  formData: FormData,
): Promise<ActionResult> {
  const parsed = ClockStopForm.omit({ note: true }).safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: 'Unknown clock stop.' };
  const { jobId, reason } = parsed.data;

  return run(jobId, async () => {
    await requireContext('job.write', (db, ctx) => endClockStop(db, ctx, jobId, reason));
  });
}

const CancelForm = z.object({
  jobId: Uuid,
  reason: z.string().trim().min(3, 'Say why.').max(500),
});

export async function cancelJobAction(
  _previous: ActionResult | undefined,
  formData: FormData,
): Promise<ActionResult> {
  const parsed = CancelForm.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { ok: false, error: 'A cancellation needs a reason — it goes on the audit trail.' };
  }
  const { jobId, reason } = parsed.data;

  return run(jobId, async () => {
    await requireContext('job.write', (db, ctx) => cancelJob(db, ctx, jobId, reason));
  });
}

const ScheduleForm = z.object({
  jobId: Uuid,
  plannedStartAt: z.string().trim().min(1, 'Pick a date and time.'),
  durationMinutes: z.coerce.number().int().min(15).max(24 * 60).default(120),
  assignee: z.string().trim().optional(),
});

/**
 * Schedule a visit.
 *
 * The form sends a local datetime (`2026-12-16T09:00`) with no zone, as a browser always
 * does. It is interpreted in the *organisation's* timezone, not the server's and not the
 * browser's, so a dispatcher in another country scheduling for a UK site gets UK time.
 */
export async function scheduleVisitAction(
  _previous: ActionResult | undefined,
  formData: FormData,
): Promise<ActionResult> {
  const parsed = ScheduleForm.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the form.' };
  }
  const { jobId, plannedStartAt, durationMinutes, assignee } = parsed.data;

  return run(jobId, async () => {
    const { fromZonedTime } = await import('date-fns-tz');

    await requireContext('job.dispatch', async (db, ctx) => {
      const org = await db.organisation.findFirstOrThrow({
        where: { id: ctx.orgId },
        select: { timezone: true },
      });

      const start = fromZonedTime(plannedStartAt, org.timezone);
      if (Number.isNaN(start.getTime())) throw new DomainError('That is not a valid time', 'bad_time');

      const [kind, id] = (assignee ?? '').split(':');
      const assignees =
        kind === 'user' && id
          ? [{ userId: id }]
          : kind === 'sub' && id
            ? [{ subcontractorId: id }]
            : [];

      await scheduleVisit(db, ctx, {
        jobId,
        plannedStartAt: start,
        plannedEndAt: new Date(start.getTime() + durationMinutes * 60_000),
        assignees,
      });
    });
  });
}
