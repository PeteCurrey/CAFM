import { z } from 'zod';
import { getSession } from '../../../../server/auth';
import { signIn, signOut } from '../../../../server/auth/sign-in';

/**
 * Where a handset gets its token.
 *
 * Separate from the web sign-in because the two hand the credential back differently: a
 * browser gets an http-only cookie it cannot read, a device gets a token in the body that
 * it puts in the keychain and sends as a bearer header. The verification underneath is
 * the same function, so there is one definition of what a correct password is and one
 * lockout counter, whichever door was tried.
 *
 * `deviceId` is required, and it is why a lost handset is recoverable: the session row
 * carries it, so the one phone left on a roof can be cut off without signing the engineer
 * out of everything else they hold.
 */

const DeviceSignIn = z.object({
  email: z.email().max(320),
  password: z.string().min(1).max(1024),
  /** Stable per installation, generated on the device. */
  deviceId: z.string().trim().min(8).max(128),
  /** What a person would call this handset in a list of sessions to revoke. */
  deviceName: z.string().trim().max(120).optional(),
  /** Which tenant to enter, for the rare account that is in more than one. */
  orgId: z.uuid().optional(),
});

export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return problem(400, 'malformed_json', 'The request body is not JSON');
  }

  const parsed = DeviceSignIn.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return problem(
      400,
      'malformed_request',
      issue ? `${issue.path.join('.')}: ${issue.message}` : 'The request body is not valid',
    );
  }

  const result = await signIn({
    email: parsed.data.email,
    password: parsed.data.password,
    kind: 'DEVICE',
    deviceId: parsed.data.deviceId,
    deviceName: parsed.data.deviceName ?? null,
    orgId: parsed.data.orgId ?? null,
  });

  if (result.outcome !== 'signed-in') {
    // One answer for every failure — unknown address, wrong password, locked, archived,
    // not a member of the tenant asked for. The device has nothing to do with the
    // difference and an attacker would.
    return problem(401, 'rejected', 'That email address and password do not match an account');
  }

  return Response.json({
    token: result.session.token,
    expiresAt: result.session.expiresAt.toISOString(),
    userId: result.userId,
    orgId: result.orgId,
    organisations: result.organisations,
  });
}

/**
 * Sign this handset out.
 *
 * Authenticated by the token it is revoking, which is the only credential it needs: a
 * request that holds the token is either the device or someone who has already stolen it,
 * and in both cases revoking is the right outcome.
 */
export async function DELETE(request: Request): Promise<Response> {
  const header = request.headers.get('authorization');
  const token = header?.toLowerCase().startsWith('bearer ')
    ? header.slice('bearer '.length).trim()
    : '';

  if (token.length === 0) {
    return problem(401, 'unauthenticated', 'No bearer token');
  }

  const session = await getSession();
  await signOut(
    token,
    session === null ? null : { userId: session.userId, orgId: session.orgId },
  );

  return new Response(null, { status: 204 });
}

function problem(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}
