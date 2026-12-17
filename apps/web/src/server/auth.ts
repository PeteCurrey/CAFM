import 'server-only';
import { cache } from 'react';
import { forbidden, unauthorized } from 'next/navigation';
import { cookies, headers } from 'next/headers';
import type { SessionKind } from '../../generated/prisma/enums';
import { adminDb, withTenant, type TenantDb } from './db';
import { resolveSession } from './auth/sessions';
import {
  membershipHas,
  membershipHasAny,
  type Permission,
  type Role,
} from '@cafm/domain/permissions';

/**
 * The authorisation boundary.
 *
 * Next's own guidance for new projects is a Data Access Layer: server-only, performs the
 * authorisation check, returns minimal DTOs. This is that layer. Pages and route handlers
 * never touch the database; they call `requireContext` and get a tenant-pinned client.
 */

export class AuthError extends Error {
  constructor(
    message: string,
    readonly status: 401 | 403,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

export interface Session {
  sessionId: string;
  userId: string;
  email: string;
  /** The tenant the user is currently acting in. */
  orgId: string;
  /** Where the token came from: a browser cookie, or a handset's bearer token. */
  kind: SessionKind;
}

/**
 * The cookie the office application signs in with.
 *
 * `__Host-` is a prefix the browser enforces, not a convention: it refuses the cookie
 * unless it is `Secure`, has no `Domain` and is pathed at `/`. That makes it impossible
 * for anything on a sibling subdomain to write a session cookie into our origin, which is
 * the attack a plain name leaves open. Dropped over plain HTTP, so development — which
 * has no TLS — uses the unprefixed name and nothing else differs.
 */
export const SESSION_COOKIE =
  process.env.NODE_ENV === 'production' ? '__Host-cafm_session' : 'cafm_session';

export interface MembershipContext {
  membershipId: string;
  userId: string;
  orgId: string;
  role: Role;
  scopes: string[];
  /** Set for CLIENT memberships: visibility is confined to this client. */
  clientId: string | null;
  /** Set for SUBCONTRACTOR memberships. */
  subcontractorId: string | null;
}

/**
 * Reads the session.
 *
 * Two transports, one table. A browser sends the session cookie; a handset sends
 * `Authorization: Bearer`, because a React Native app has no cookie jar worth relying on
 * and an explicit header is what its HTTP transport already builds. Both carry the same
 * opaque token and resolve through the same row, so there is exactly one definition of
 * what a valid session is and one place to revoke it.
 *
 * The header is read first. A request that carries both is a handset talking to an origin
 * that happens to have a stale cookie, and the credential it deliberately attached should
 * win over one the browser attached for it.
 *
 * `cache` is React's per-request memo, so a page that checks a permission in six places
 * resolves the token once. It is not a cross-request cache: a revoked session stops
 * working on the next request, which is the entire reason these are not JWTs.
 */
export const getSession = cache(async (): Promise<Session | null> => {
  const token = (await bearerToken()) ?? (await cookieToken());
  if (token === null) return null;

  const resolved = await resolveSession(token);
  if (resolved === null) return null;

  return {
    sessionId: resolved.sessionId,
    userId: resolved.userId,
    email: resolved.email,
    orgId: resolved.orgId,
    kind: resolved.kind,
  };
});

async function bearerToken(): Promise<string | null> {
  const header = (await headers()).get('authorization');
  if (header === null) return null;

  const [scheme, ...rest] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer') return null;

  const token = rest.join(' ').trim();
  return token.length > 0 ? token : null;
}

async function cookieToken(): Promise<string | null> {
  const value = (await cookies()).get(SESSION_COOKIE)?.value;
  return value !== undefined && value.length > 0 ? value : null;
}

/**
 * Resolve the caller's membership in the tenant they are acting in.
 *
 * Read with the owner connection because a membership lookup is what establishes the
 * tenant in the first place — it cannot itself be tenant-scoped. It is the one query in
 * the application allowed to do that, and it is scoped to a single `(userId, orgId)` pair.
 */
export const getMembership = cache(async (): Promise<MembershipContext | null> => {
  const session = await getSession();
  if (!session) return null;

  const membership = await adminDb.membership.findFirst({
    where: {
      userId: session.userId,
      orgId: session.orgId,
      isActive: true,
      org: { archivedAt: null, status: { in: ['TRIAL', 'ACTIVE'] } },
    },
    select: {
      id: true, userId: true, orgId: true, role: true, scopes: true,
      clientId: true, subcontractorId: true,
    },
  });

  if (!membership) return null;

  return {
    membershipId: membership.id,
    userId: membership.userId,
    orgId: membership.orgId,
    role: membership.role as Role,
    scopes: membership.scopes,
    clientId: membership.clientId,
    subcontractorId: membership.subcontractorId,
  };
});

export interface RequestContext extends MembershipContext {
  email: string;
}

/**
 * The single entry point for request-serving code.
 *
 * Throws 401 when there is no session or no active membership, 403 when the membership
 * does not carry `permission`. On success, runs `fn` with a tenant-pinned client.
 *
 *   const jobs = await requireContext('job.read', (db, ctx) =>
 *     db.job.findMany({ where: { orgId: ctx.orgId, status: 'OPEN' } }),
 *   );
 *
 * The `where orgId` is still written by hand — belt — and row-level security refuses the
 * query if it is forgotten — braces.
 */
export async function requireContext<T>(
  permission: Permission,
  fn: (db: TenantDb, ctx: RequestContext) => Promise<T>,
): Promise<T> {
  const session = await getSession();
  if (!session) throw new AuthError('Not signed in', 401);

  const membership = await getMembership();
  if (!membership) throw new AuthError('No active membership for this organisation', 401);

  if (!membershipHas(membership, permission)) {
    throw new AuthError(`Permission denied: ${permission}`, 403);
  }

  const ctx: RequestContext = { ...membership, email: session.email };
  return withTenant(membership.orgId, (db) => fn(db, ctx));
}

/**
 * A device pushing work it did offline.
 *
 * Different from `requireContext` in one way that matters: a sync batch is many
 * operations, each needing its own permission and — crucially — its own transaction.
 * `withTenant` wraps everything it runs in a single transaction, so a batch run inside
 * one call would roll back the first eleven mutations because the twelfth was refused.
 * An engineer would lose a morning's work to one bad entry.
 *
 * So this resolves the caller once and hands back a runner that opens a transaction per
 * mutation. The door is still gated on a named permission — `sync.push` to send work,
 * `sync.pull` to read it — which is what non-negotiable 3 requires; each mutation is then
 * checked against its own.
 */
export interface SyncSession {
  readonly ctx: RequestContext;
  /** Whether this membership holds a permission, for the per-mutation check. */
  allows(permission: Permission): boolean;
  /** Run one unit of work in its own tenant-pinned transaction. */
  run<T>(fn: (db: TenantDb, ctx: RequestContext) => Promise<T>): Promise<T>;
}

export async function openSyncSession(permission: Permission): Promise<SyncSession> {
  const session = await getSession();
  if (!session) throw new AuthError('Not signed in', 401);

  const membership = await getMembership();
  if (!membership) throw new AuthError('No active membership for this organisation', 401);

  if (!membershipHas(membership, permission)) {
    throw new AuthError(`Permission denied: ${permission}`, 403);
  }

  const ctx: RequestContext = { ...membership, email: session.email };

  return {
    ctx,
    allows: (permission) => membershipHas(membership, permission),
    run: (fn) => withTenant(membership.orgId, (db) => fn(db, ctx)),
  };
}

/**
 * As `requireContext`, but satisfied by any one of `permissions`.
 *
 * For capabilities two permissions can express — `job.read` for the whole tenant and
 * `job.read.assigned` for your own work both open the jobs screen; what they then see is
 * narrowed by `visibilityFilter`, not by the gate.
 */
export async function requireContextAny<T>(
  permissions: readonly Permission[],
  fn: (db: TenantDb, ctx: RequestContext) => Promise<T>,
): Promise<T> {
  const session = await getSession();
  if (!session) throw new AuthError('Not signed in', 401);

  const membership = await getMembership();
  if (!membership) throw new AuthError('No active membership for this organisation', 401);

  if (!membershipHasAny(membership, permissions)) {
    throw new AuthError(`Permission denied: one of ${permissions.join(', ')}`, 403);
  }

  const ctx: RequestContext = { ...membership, email: session.email };
  return withTenant(membership.orgId, (db) => fn(db, ctx));
}

/**
 * For operations on the caller's own row, and nothing else.
 *
 * Non-negotiable 3 says a bare session check is never sufficient, and it is right: it
 * exists to stop broad data access hiding behind "they're logged in". Editing your own
 * name is the one case where identity *is* the authorisation, because there is no
 * permission that could express it — every member has it, over exactly one row.
 *
 * The constraint that keeps this from becoming a loophole lives in the callee: anything
 * reached through here must be pinned to `ctx.userId`. If an operation takes an id from
 * the caller, it is not self-scoped and belongs behind `requireContext` with a named
 * permission instead.
 */
export async function requireMember<T>(
  fn: (db: TenantDb, ctx: RequestContext) => Promise<T>,
): Promise<T> {
  const session = await getSession();
  if (!session) throw new AuthError('Not signed in', 401);

  const membership = await getMembership();
  if (!membership) throw new AuthError('No active membership for this organisation', 401);

  const ctx: RequestContext = { ...membership, email: session.email };
  return withTenant(membership.orgId, (db) => fn(db, ctx));
}

/**
 * `requireContext` for a page, answering a refusal with a status instead of an error.
 *
 * A thrown `AuthError` reaches the error boundary, and the browser gets a 500 — which
 * says "we broke" when the truth is "you may not". Pages go through here so a denial is a
 * 403 with the forbidden UI, and a missing session is a 401.
 *
 * Server actions deliberately keep `requireContext`: an action that navigates to a
 * forbidden page loses the form, where returning the refusal into the form does not.
 */
export async function requirePage<T>(
  permission: Permission,
  fn: (db: TenantDb, ctx: RequestContext) => Promise<T>,
): Promise<T> {
  try {
    return await requireContext(permission, fn);
  } catch (error) {
    throw asInterrupt(error);
  }
}

/** As `requirePage`, satisfied by any one of `permissions`. */
export async function requirePageAny<T>(
  permissions: readonly Permission[],
  fn: (db: TenantDb, ctx: RequestContext) => Promise<T>,
): Promise<T> {
  try {
    return await requireContextAny(permissions, fn);
  } catch (error) {
    throw asInterrupt(error);
  }
}

/** As `requireMember`, for a page. */
export async function requireMemberPage<T>(
  fn: (db: TenantDb, ctx: RequestContext) => Promise<T>,
): Promise<T> {
  try {
    return await requireMember(fn);
  } catch (error) {
    throw asInterrupt(error);
  }
}

/**
 * Turn an `AuthError` into the matching Next interrupt, and re-throw anything else.
 *
 * `forbidden()` and `unauthorized()` work by throwing, so this never returns normally for
 * an `AuthError`; the `throw` at each call site is what makes that obvious to a reader
 * and to the type checker.
 */
function asInterrupt(error: unknown): never {
  if (error instanceof AuthError) {
    if (error.status === 403) forbidden();
    if (error.status === 401) unauthorized();
  }
  throw error;
}

/** Assert a permission without opening a transaction. For rendering decisions. */
export async function can(permission: Permission): Promise<boolean> {
  const membership = await getMembership();
  return membership ? membershipHas(membership, permission) : false;
}

/** As `can`, satisfied by any one of `permissions`. */
export async function canAny(permissions: readonly Permission[]): Promise<boolean> {
  const membership = await getMembership();
  return membership ? membershipHasAny(membership, permissions) : false;
}

/**
 * Narrowing for roles whose visibility is a subset of the tenant.
 *
 * A CLIENT membership may only see its own client's records; a SUBCONTRACTOR only work
 * assigned to it; an ENGINEER only visits assigned to them. RLS pins the tenant but
 * cannot express these, so every list query composes this into its `where`.
 */
/**
 * The visits one device may hold, for the handset pull.
 *
 * Deliberately not `visibilityFilter`, and deliberately without its `default: {}`. That
 * one narrows a tenant-wide query by role, and an office role falls through it to see
 * everything, which is right for a screen behind `job.read`. This one answers a different
 * question — "which visits is *this caller* attending" — and the answer for a role with no
 * assignments is none, not all. An admin who installs the app sees an empty day.
 *
 * Keeping the fall-through out is the whole point: it means no role, present or future,
 * can turn the handset endpoint into a tenant dump.
 */
export function assignedVisitFilter(ctx: MembershipContext) {
  if (ctx.role === 'SUBCONTRACTOR') {
    // Assignments name the firm, not the individual, so a subcontractor's device sees
    // what the firm was given. Their membership carries no subcontractor: nothing.
    return ctx.subcontractorId
      ? { assignments: { some: { subcontractorId: ctx.subcontractorId } } }
      : { id: '00000000-0000-0000-0000-000000000000' };
  }
  return { assignments: { some: { userId: ctx.userId } } };
}

export function visibilityFilter(ctx: MembershipContext) {
  switch (ctx.role) {
    case 'CLIENT':
      return ctx.clientId
        ? { clientId: ctx.clientId }
        : // A CLIENT membership with no client attached sees nothing, rather than everything.
          { clientId: '00000000-0000-0000-0000-000000000000' };
    case 'SUBCONTRACTOR':
      return ctx.subcontractorId
        ? { visits: { some: { assignments: { some: { subcontractorId: ctx.subcontractorId } } } } }
        : { id: '00000000-0000-0000-0000-000000000000' };
    case 'ENGINEER':
      return { visits: { some: { assignments: { some: { userId: ctx.userId } } } } };
    default:
      return {};
  }
}
