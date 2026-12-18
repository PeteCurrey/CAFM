'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { AuthError, SESSION_COOKIE, getSession, requireMember } from '../../../../server/auth';
import { changeOwnPassword } from '../../../../server/auth/sign-in';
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

/**
 * The shortest a password may be.
 *
 * Length and nothing else — no character classes, no forced mixture. Composition rules
 * produce `Password1!` and a note on the monitor, which is the outcome both NCSC and NIST
 * now advise against; length is the thing that actually costs an attacker. Twelve is the
 * floor, not the advice: the passwords this system generates are four words and a number,
 * and a person copying that shape will land comfortably above it.
 */
const MINIMUM_PASSWORD = 12;

const PasswordChange = z
  .object({
    current: z.string().min(1, 'Enter your current password.').max(1024),
    next: z
      .string()
      .min(MINIMUM_PASSWORD, `Use at least ${MINIMUM_PASSWORD} characters.`)
      .max(1024),
    confirm: z.string().max(1024),
  })
  .refine((value) => value.next === value.confirm, {
    message: 'The two new passwords do not match.',
  })
  .refine((value) => value.next !== value.current, {
    message: 'That is the password you already have.',
  });

/**
 * Change your own password.
 *
 * Self-scoped, so `requireMember` rather than a named permission — the same reasoning as
 * `saveProfileAction`, and the same constraint: nothing here takes a user id from the
 * form. It is used only to establish who is asking; the work then happens outside that
 * transaction, because `changeOwnPassword` opens its own and a nested one would deadlock
 * against it.
 *
 * `setPassword` revokes every session the identity holds, including this browser's, so
 * the replacement it hands back is written into the cookie here. Without that, changing
 * your password would sign you out — correct, but indistinguishable from a failure and
 * guaranteed to produce a support call.
 */
export async function changePasswordAction(
  _previous: SaveResult | undefined,
  formData: FormData,
): Promise<SaveResult> {
  const parsed = PasswordChange.safeParse({
    current: String(formData.get('current') ?? ''),
    next: String(formData.get('next') ?? ''),
    confirm: String(formData.get('confirm') ?? ''),
  });

  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the form.' };
  }

  try {
    const session = await getSession();
    const who = await requireMember(async (_db, ctx) => ({
      userId: ctx.userId,
      orgId: ctx.orgId,
    }));

    const result = await changeOwnPassword({
      userId: who.userId,
      orgId: who.orgId,
      kind: session?.kind ?? 'WEB',
      current: parsed.data.current,
      next: parsed.data.next,
    });

    // One message for a wrong password and for a locked credential, as everywhere else:
    // the caller has nothing to do with the difference and an attacker would.
    if (result.outcome !== 'changed') {
      return { ok: false, error: 'That is not your current password.' };
    }

    const jar = await cookies();
    jar.set(SESSION_COOKIE, result.session.token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      expires: result.session.expiresAt,
    });
  } catch (error) {
    if (error instanceof DomainError || error instanceof AuthError) {
      return { ok: false, error: error.message };
    }
    console.error('changePasswordAction', error);
    return { ok: false, error: 'Could not change your password.' };
  }

  revalidatePath('/settings/profile');
  return { ok: true };
}
