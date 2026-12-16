import { ALWAYS_OPEN, type CoverageCalendar } from '@cafm/domain/coverage';
import type { TenantDb } from '../db.js';

/**
 * Loads the coverage calendar a job's SLA is measured against.
 *
 * Where a job has no contract, or the contract names no calendar, cover is treated as
 * 24/7. That is the safe default: it makes targets *tighter*, so a missing calendar shows
 * up as an apparent breach to be investigated rather than silently granting the contractor
 * unlimited time.
 */
export async function loadCoverageCalendar(
  db: TenantDb,
  orgId: string,
  contractId: string | null | undefined,
): Promise<CoverageCalendar> {
  if (!contractId) return ALWAYS_OPEN;

  const contract = await db.contract.findFirst({
    where: { id: contractId, orgId },
    select: {
      coverageCalendar: {
        select: {
          timezone: true,
          isAlwaysOpen: true,
          holidays: true,
          windows: { select: { dayOfWeek: true, startMinute: true, endMinute: true } },
        },
      },
    },
  });

  const calendar = contract?.coverageCalendar;
  if (!calendar) return ALWAYS_OPEN;

  return {
    timezone: calendar.timezone,
    isAlwaysOpen: calendar.isAlwaysOpen,
    holidays: calendar.holidays,
    windows: calendar.windows,
  };
}
