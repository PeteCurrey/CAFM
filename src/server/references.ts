import type { TenantDb } from './db.js';

export type SequenceKind = 'JOB' | 'QUOTE' | 'INVOICE' | 'PO' | 'CERT' | 'REQUEST';

const SEGMENT: Record<SequenceKind, string> = {
  JOB: 'J',
  QUOTE: 'Q',
  INVOICE: 'I',
  PO: 'P',
  CERT: 'C',
  REQUEST: 'R',
};

/**
 * Allocate the next human-facing reference, e.g. `EFM-J-2026-00001`.
 *
 * Taken from a counter row under a row lock rather than `count(*) + 1`: counting races
 * under concurrency and renumbers from the start after any deletion. Must be called
 * inside the same transaction as the row it numbers, so a rolled-back create does not
 * burn a number.
 */
export async function nextReference(
  db: TenantDb,
  orgId: string,
  kind: SequenceKind,
  opts: { prefix: string; year?: number },
): Promise<string> {
  const year = opts.year ?? new Date().getUTCFullYear();

  const rows = await db.$queryRaw<{ lastValue: number }[]>`
    INSERT INTO number_sequence ("id", "orgId", "kind", "year", "lastValue")
    VALUES (gen_random_uuid(), ${orgId}::uuid, ${kind}, ${year}, 1)
    ON CONFLICT ("orgId", "kind", "year")
    DO UPDATE SET "lastValue" = number_sequence."lastValue" + 1
    RETURNING "lastValue"
  `;

  const value = rows[0]?.lastValue;
  if (value === undefined) throw new Error(`nextReference: allocation failed for ${kind}`);

  return `${opts.prefix}-${SEGMENT[kind]}-${year}-${String(value).padStart(5, '0')}`;
}
