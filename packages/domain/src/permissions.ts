/**
 * What each role may do. Authentication answers "who are you"; this answers "what may
 * you do here", and the two are never conflated. Every request path resolves a
 * Membership and checks a permission — never merely "is there a session".
 */

export const PERMISSIONS = [
  'org.manage',
  'billing.manage',
  'user.manage',
  // Deliberately not folded into `user.manage`. Changing a colleague's role or
  // withdrawing their access is an organisational act; setting their password and cutting
  // their handset off reaches into their identity, which is a different thing to be
  // trusted with. Both land on ADMIN today, and the day a support desk needs the first
  // without the second there is a permission to grant rather than a refactor to do.
  'user.credentials',
  'client.read',
  'client.write',
  'site.read',
  'site.write',
  'asset.read',
  'asset.write',
  'contract.read',
  'contract.write',
  'job.read',
  'job.read.assigned',
  'job.write',
  'job.dispatch',
  'visit.read.assigned',
  'visit.complete',
  'sync.push',
  'sync.pull',
  'quote.read',
  'quote.write',
  'quote.approve',
  'cost.read',
  'invoice.read',
  'invoice.write',
  'invoice.approve',
  'purchase.write',
  'compliance.read',
  'evidence.read',
  'certificate.read',
  'certificate.issue',
  'report.financial',
  'report.operational',
  'ai.assist',
  'ai.act',
  'audit.read',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export type Role =
  | 'OWNER'
  | 'ADMIN'
  | 'OPERATIONS'
  | 'FINANCE'
  | 'ENGINEER'
  | 'SUBCONTRACTOR'
  | 'CLIENT'
  | 'AUDITOR';

const OPERATIONS: Permission[] = [
  'client.read', 'site.read', 'site.write', 'asset.read', 'asset.write',
  'contract.read', 'job.read', 'job.write', 'job.dispatch', 'quote.read', 'quote.write',
  'compliance.read', 'evidence.read', 'certificate.read', 'report.operational',
  'ai.assist', 'ai.act',
];

const FINANCE: Permission[] = [
  'client.read', 'client.write', 'site.read', 'contract.read', 'contract.write',
  'job.read', 'quote.read', 'quote.write', 'quote.approve', 'cost.read',
  'invoice.read', 'invoice.write', 'invoice.approve', 'purchase.write',
  // A disputed invoice is argued with photographs, so finance can see them.
  'evidence.read',
  'report.financial', 'report.operational', 'ai.assist',
];

const ADMIN: Permission[] = [
  ...new Set<Permission>([
    ...OPERATIONS, ...FINANCE,
    'user.manage', 'user.credentials', 'asset.write', 'certificate.issue', 'audit.read',
    'ai.act',
    'sync.push', 'sync.pull',
  ]),
];

/**
 * Engineers see their own work and nothing commercial. Note the absence of `cost.read`,
 * `invoice.read` and `report.financial`: this is what stops an engineer — or an
 * engineer's AI assistant — reading company revenue.
 */
const ENGINEER: Permission[] = [
  'job.read.assigned', 'visit.read.assigned', 'visit.complete', 'sync.push', 'sync.pull',
  'site.read', 'asset.read', 'asset.write', 'certificate.issue', 'certificate.read',
  'compliance.read', 'evidence.read', 'ai.assist',
];

const SUBCONTRACTOR: Permission[] = [
  'job.read.assigned', 'visit.read.assigned', 'visit.complete', 'asset.read',
  'evidence.read', 'sync.push', 'sync.pull',
];

/** Client-side users: their own estate, their own compliance evidence, nothing of ours. */
const CLIENT: Permission[] = [
  'site.read', 'asset.read', 'job.read', 'compliance.read', 'certificate.read',
  // The photographs of their own estate, narrowed to their own jobs by
  // `visibilityFilter`. Evidence is most of what a client is paying for.
  'evidence.read',
  'quote.read', 'invoice.read',
];

const AUDITOR: Permission[] = [
  'client.read', 'site.read', 'asset.read', 'contract.read', 'job.read',
  'compliance.read', 'evidence.read', 'certificate.read', 'cost.read', 'invoice.read',
  'report.financial', 'report.operational', 'audit.read',
];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  OWNER: PERMISSIONS,
  ADMIN,
  OPERATIONS,
  FINANCE,
  ENGINEER,
  SUBCONTRACTOR,
  CLIENT,
  AUDITOR,
};

export function roleHas(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

/** Role grants, plus any per-membership additions. */
export function membershipHas(
  membership: { role: Role; scopes?: readonly string[] },
  permission: Permission,
): boolean {
  if (roleHas(membership.role, permission)) return true;
  return membership.scopes?.includes(permission) ?? false;
}

/** True if the membership holds any of `permissions`. */
export function membershipHasAny(
  membership: { role: Role; scopes?: readonly string[] },
  permissions: readonly Permission[],
): boolean {
  return permissions.some((p) => membershipHas(membership, p));
}

/**
 * Permission sets for capabilities that more than one permission can satisfy.
 *
 * `job.read` and `job.read.assigned` are deliberately distinct — one is the whole tenant,
 * the other is your own work — but "may this person open the jobs screen at all" is a
 * single question, and asking it in one place stops it being asked two different ways.
 */
export const JOB_READ_ANY: readonly Permission[] = ['job.read', 'job.read.assigned'];
export const VISIT_READ_ANY: readonly Permission[] = ['job.read', 'visit.read.assigned'];
