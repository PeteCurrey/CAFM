import { NextResponse, type NextRequest } from 'next/server';

/**
 * Renamed from `middleware` in Next 16; the runtime is always Node.
 *
 * This is a redirect for unauthenticated browsers, and nothing more. It is deliberately
 * NOT an authorisation check: proxy runs before the route and cannot see what the route
 * will do with the data. Authorisation lives in `src/server/auth.ts`, next to the query,
 * where it cannot be bypassed by reaching a route another way.
 */
const PUBLIC_PATHS = ['/', '/login', '/forgot-password', '/reset-password', '/portal/request'];

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (PUBLIC_PATHS.includes(pathname) || pathname.startsWith('/api/public/')) {
    return NextResponse.next();
  }

  const hasSession =
    request.cookies.has('CAFM_SESSION') ||
    (process.env.NODE_ENV !== 'production' && request.cookies.has('CAFM_DEV_SESSION'));

  if (!hasSession) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.searchParams.set('next', pathname);
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icons/).*)'],
};
