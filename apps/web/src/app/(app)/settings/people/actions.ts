'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { AuthError, requireContext } from '../../../../server/auth';
import { DomainError } from '../../../../server/services/jobs';
import {
  changeRole,
  invitePerson,
  resetPassword,
  setAccess,
  signOutDevice,
  signOutEverywhere,
} from '../../../../server/services/people';
import { ROLES } from '../../../../lib/vocabulary';

/**
 * What an administrator can do to a colleague's access.
 *
 * Split across two permissions, and the split is the point. Role and access are
 * `user.manage` — organisational acts. Passwords and devices are `user.credentials` —
 * reaching into someone's identity. Both land on administrators today; the day they need
 * to be separated, these calls already say which is which.
 *
 * Every action returns its failure rather than throwing it, so a refusal lands in the
 * form next to the button that caused it instead of on an error page with the page's
 * state lost.
 */

export interface ActionResult {
  ok: boolean;
  error?: string;
}

/** A reset answers with the password itself — once, to the browser that asked. */
export interface PasswordResult extends ActionResult {
  password?: string;
  name?: string;
}

const Uuid = z.uuid();
const Role = z.enum(ROLES);

function refuse(error: unknown, fallback: string): ActionResult {
  if (error instanceof DomainError) return { ok: false, error: error.message };
  if (error instanceof AuthError) return { ok: false, error: error.message };
  console.error('people action failed', error);
  return { ok: false, error: fallback };
}

function refreshed(membershipId?: string): void {
  revalidatePath('/settings/people');
  if (membershipId !== undefined) revalidatePath(`/settings/people/${membershipId}`);
}

const RoleChange = z.object({
  membershipId: Uuid,
  role: Role,
  // An empty string is what a `<select>` sends for "no restriction", and it is not a uuid.
  clientId: z.union([Uuid, z.literal('')]).optional(),
  subcontractorId: z.union([Uuid, z.literal('')]).optional(),
});

export async function changeRoleAction(
  _previous: ActionResult | undefined,
  formData: FormData,
): Promise<ActionResult> {
  const parsed = RoleChange.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: 'Check the role and try again.' };

  try {
    await requireContext('user.manage', (db, ctx) =>
      changeRole(db, ctx, {
        membershipId: parsed.data.membershipId,
        role: parsed.data.role,
        clientId: parsed.data.clientId === '' ? null : parsed.data.clientId ?? null,
        subcontractorId:
          parsed.data.subcontractorId === '' ? null : parsed.data.subcontractorId ?? null,
      }),
    );
  } catch (error) {
    return refuse(error, 'Could not change the role.');
  }

  refreshed(parsed.data.membershipId);
  return { ok: true };
}

const AccessChange = z.object({
  membershipId: Uuid,
  // A checkbox would be ambiguous on a page that also has a role form; the button says
  // which way it is going.
  isActive: z.enum(['true', 'false']),
});

export async function setAccessAction(
  _previous: ActionResult | undefined,
  formData: FormData,
): Promise<ActionResult> {
  const parsed = AccessChange.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: 'Unknown person.' };

  try {
    await requireContext('user.manage', (db, ctx) =>
      setAccess(db, ctx, {
        membershipId: parsed.data.membershipId,
        isActive: parsed.data.isActive === 'true',
      }),
    );
  } catch (error) {
    return refuse(error, 'Could not change their access.');
  }

  refreshed(parsed.data.membershipId);
  return { ok: true };
}

export async function resetPasswordAction(
  _previous: PasswordResult | undefined,
  formData: FormData,
): Promise<PasswordResult> {
  const parsed = Uuid.safeParse(formData.get('membershipId'));
  if (!parsed.success) return { ok: false, error: 'Unknown person.' };

  let password: string;
  try {
    const result = await requireContext('user.credentials', (db, ctx) =>
      resetPassword(db, ctx, { membershipId: parsed.data }),
    );
    password = result.password;
  } catch (error) {
    return refuse(error, 'Could not set a new password.');
  }

  refreshed(parsed.data);
  return { ok: true, password };
}

const DeviceSignOut = z.object({ membershipId: Uuid, sessionId: Uuid });

export async function signOutDeviceAction(
  _previous: ActionResult | undefined,
  formData: FormData,
): Promise<ActionResult> {
  const parsed = DeviceSignOut.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: 'Unknown device.' };

  try {
    await requireContext('user.credentials', (db, ctx) =>
      signOutDevice(db, ctx, {
        membershipId: parsed.data.membershipId,
        sessionId: parsed.data.sessionId,
      }),
    );
  } catch (error) {
    return refuse(error, 'Could not sign that device out.');
  }

  refreshed(parsed.data.membershipId);
  return { ok: true };
}

export async function signOutEverywhereAction(
  _previous: ActionResult | undefined,
  formData: FormData,
): Promise<ActionResult> {
  const parsed = Uuid.safeParse(formData.get('membershipId'));
  if (!parsed.success) return { ok: false, error: 'Unknown person.' };

  try {
    await requireContext('user.credentials', (db, ctx) =>
      signOutEverywhere(db, ctx, { membershipId: parsed.data }),
    );
  } catch (error) {
    return refuse(error, 'Could not sign their devices out.');
  }

  refreshed(parsed.data);
  return { ok: true };
}

export interface InviteResult extends ActionResult {
  membershipId?: string;
  name?: string;
  /** Null when the identity already had a password of its own. */
  initialPassword?: string | null;
  identityExisted?: boolean;
}

const Invite = z.object({
  name: z.string().trim().min(2, 'Give the name a colleague would recognise.').max(120),
  email: z.email('That does not look like an email address.').max(320),
  role: Role,
  clientId: z.union([Uuid, z.literal('')]).optional(),
  subcontractorId: z.union([Uuid, z.literal('')]).optional(),
});

/**
 * Add someone.
 *
 * The result carries the initial password, because there is nowhere else for it to go:
 * nothing is emailed, so this response is the only time anybody will see it. The screen
 * says as much.
 */
export async function invitePersonAction(
  _previous: InviteResult | undefined,
  formData: FormData,
): Promise<InviteResult> {
  const parsed = Invite.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the form.' };
  }

  let invited;
  try {
    invited = await requireContext('user.manage', (db, ctx) =>
      invitePerson(db, ctx, {
        name: parsed.data.name,
        email: parsed.data.email,
        role: parsed.data.role,
        clientId: parsed.data.clientId === '' ? null : parsed.data.clientId ?? null,
        subcontractorId:
          parsed.data.subcontractorId === '' ? null : parsed.data.subcontractorId ?? null,
      }),
    );
  } catch (error) {
    return refuse(error, 'Could not add them.');
  }

  refreshed(invited.membershipId);
  return {
    ok: true,
    membershipId: invited.membershipId,
    name: parsed.data.name,
    initialPassword: invited.initialPassword,
    identityExisted: invited.identityExisted,
  };
}
