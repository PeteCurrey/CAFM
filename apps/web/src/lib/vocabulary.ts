import type { ClockStopReason, JobPriority, MembershipRole } from '../../generated/prisma/enums';

/**
 * Enum labels, in one place.
 *
 * These are read by server components, client components and server actions alike, so
 * they live outside all three. Typing the records against the generated enums means
 * adding a value to the schema without labelling it here fails the build rather than
 * reaching a dispatcher as `AWAITING_CLIENT_ACCESS`.
 */

export const CLOCK_STOP_REASONS = [
  'AWAITING_CLIENT_ACCESS',
  'AWAITING_PARTS',
  'AWAITING_QUOTE_APPROVAL',
  'AWAITING_THIRD_PARTY',
  'AWAITING_CLIENT_INFORMATION',
  'OUT_OF_SCOPE_PENDING_INSTRUCTION',
] as const satisfies readonly ClockStopReason[];

export const CLOCK_STOP_LABEL: Record<ClockStopReason, string> = {
  AWAITING_CLIENT_ACCESS: 'Awaiting access',
  AWAITING_PARTS: 'Awaiting parts',
  AWAITING_QUOTE_APPROVAL: 'Awaiting quote approval',
  AWAITING_THIRD_PARTY: 'Awaiting third party',
  AWAITING_CLIENT_INFORMATION: 'Awaiting information from the client',
  OUT_OF_SCOPE_PENDING_INSTRUCTION: 'Out of scope, awaiting instruction',
};

export const PRIORITIES = [
  'P1_EMERGENCY',
  'P2_URGENT',
  'P3_ROUTINE',
  'P4_PLANNED',
] as const satisfies readonly JobPriority[];

export const PRIORITY_LABEL: Record<JobPriority, string> = {
  P1_EMERGENCY: 'P1 — emergency',
  P2_URGENT: 'P2 — urgent',
  P3_ROUTINE: 'P3 — routine',
  P4_PLANNED: 'P4 — planned',
};

/**
 * Roles, in the order a person would think about them: inward from the owner.
 *
 * `satisfies` against the generated enum, so adding a role to the schema and forgetting
 * this list fails the build rather than producing a role picker that cannot offer it.
 */
export const ROLES = [
  'OWNER',
  'ADMIN',
  'OPERATIONS',
  'FINANCE',
  'ENGINEER',
  'SUBCONTRACTOR',
  'CLIENT',
  'AUDITOR',
] as const satisfies readonly MembershipRole[];

/** Roles as a person would say them. AUDITOR is read-only across the tenant. */
export const ROLE_LABEL: Record<MembershipRole, string> = {
  OWNER: 'Owner',
  ADMIN: 'Administrator',
  OPERATIONS: 'Operations',
  FINANCE: 'Finance',
  ENGINEER: 'Engineer',
  SUBCONTRACTOR: 'Subcontractor',
  CLIENT: 'Client',
  AUDITOR: 'Auditor',
};
