'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { AuthError, requireContext } from '../../../../server/auth';
import { DomainError } from '../../../../server/services/jobs';
import { updateOrganisation } from '../../../../server/services/settings';

export interface SaveResult {
  ok: boolean;
  error?: string;
}

const Organisation = z.object({
  name: z.string().trim().min(2, 'The organisation needs a name.').max(160),
  legalName: z.string().trim().max(160).optional(),
  timezone: z.string().trim().min(1),
  vatNumber: z.string().trim().max(32).optional(),
  vatRate: z.string().trim().regex(/^\d{1,3}(\.\d{1,2})?$/u, 'VAT rate looks like 20 or 20.00.'),
});

const blankToNull = (value: string | undefined) =>
  value === undefined || value === '' ? null : value;

export async function saveOrganisationAction(
  _previous: SaveResult | undefined,
  formData: FormData,
): Promise<SaveResult> {
  const parsed = Organisation.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the form.' };
  }
  const input = parsed.data;

  try {
    await requireContext('org.manage', (db, ctx) =>
      updateOrganisation(db, ctx, {
        name: input.name,
        legalName: blankToNull(input.legalName),
        timezone: input.timezone,
        vatNumber: blankToNull(input.vatNumber),
        vatRate: input.vatRate,
      }),
    );
  } catch (error) {
    if (error instanceof DomainError || error instanceof AuthError) {
      return { ok: false, error: error.message };
    }
    console.error('saveOrganisationAction', error);
    return { ok: false, error: 'Could not save the organisation.' };
  }

  // The time zone reaches every rendered date in the tenant, so this is not confined to
  // the settings screen.
  revalidatePath('/', 'layout');
  return { ok: true };
}
