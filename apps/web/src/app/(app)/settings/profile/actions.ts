'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { AuthError, requireMember } from '../../../../server/auth';
import { DomainError } from '../../../../server/services/jobs';
import { updateOwnProfile } from '../../../../server/services/settings';

export interface SaveResult {
  ok: boolean;
  error?: string;
}

const Profile = z.object({
  name: z.string().trim().min(2, 'Give the name a colleague would recognise.').max(120),
  // Deliberately loose: UK mobile, landline, international and extension formats are all
  // legitimate, and a strict pattern would reject real numbers to no benefit.
  phone: z.string().trim().max(40).optional(),
});

/**
 * Save your own details.
 *
 * No permission is named because there is none to name: this edits the caller's own row,
 * and the service pins it to `ctx.userId` rather than trusting anything in the form.
 */
export async function saveProfileAction(
  _previous: SaveResult | undefined,
  formData: FormData,
): Promise<SaveResult> {
  const parsed = Profile.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the form.' };
  }

  try {
    await requireMember((db, ctx) =>
      updateOwnProfile(db, ctx, {
        name: parsed.data.name,
        phone: parsed.data.phone === undefined || parsed.data.phone === '' ? null : parsed.data.phone,
      }),
    );
  } catch (error) {
    if (error instanceof DomainError || error instanceof AuthError) {
      return { ok: false, error: error.message };
    }
    console.error('saveProfileAction', error);
    return { ok: false, error: 'Could not save your details.' };
  }

  revalidatePath('/settings/profile');
  revalidatePath('/settings/people');
  return { ok: true };
}
