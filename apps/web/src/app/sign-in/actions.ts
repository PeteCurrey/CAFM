'use server';

import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { SESSION_COOKIE } from '../../server/auth';
import { signIn } from '../../server/auth/sign-in';

export interface SignInResult {
  ok: boolean;
  error?: string;
}

/**
 * The one message every failure gets.
 *
 * Not "no such account" and not "wrong password", because the difference between those
 * two is a list of who works here, readable by anyone with a browser. An engineer holds
 * keys and alarm codes for client buildings; the list of which engineers exist is worth
 * something to someone, and it is not ours to publish.
 */
const REJECTED = 'That email address and password do not match an account.';

const Credentials = z.object({
  email: z.email().max(320),
  // Long enough for a passphrase, bounded so that a megabyte of POST body cannot buy an
  // attacker a megabyte of Argon2 work. Argon2's cost is in memory and passes, not in
  // input length, but the bound costs nothing and the absence of one invites a try.
  password: z.string().min(1).max(1024),
});

export async function signInAction(
  _previous: SignInResult | undefined,
  formData: FormData,
): Promise<SignInResult> {
  const parsed = Credentials.safeParse({
    email: String(formData.get('email') ?? '').trim(),
    password: String(formData.get('password') ?? ''),
  });

  // A malformed address is answered with the same sentence as a wrong password. Telling
  // someone their email is invalid is harmless; using a different sentence for it is not,
  // because it marks out which addresses are even candidates.
  if (!parsed.success) return { ok: false, error: REJECTED };

  let result;
  try {
    result = await signIn({
      email: parsed.data.email,
      password: parsed.data.password,
      kind: 'WEB',
    });
  } catch (error) {
    console.error('signInAction', error);
    return { ok: false, error: 'Could not sign you in. Try again shortly.' };
  }

  if (result.outcome !== 'signed-in') return { ok: false, error: REJECTED };

  const jar = await cookies();
  jar.set(SESSION_COOKIE, result.session.token, {
    httpOnly: true,
    // The `__Host-` prefix makes this mandatory in production; the browser silently drops
    // the cookie without it. Off in development, which has no TLS to be secure over.
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    expires: result.session.expiresAt,
  });

  // Outside the try: `redirect` works by throwing, and catching it here would turn a
  // successful sign-in into "could not sign you in" while the session quietly existed.
  redirect('/jobs');
}
