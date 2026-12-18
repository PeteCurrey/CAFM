# 0007 — Sessions are rows in our database, not claims in a token

Status: accepted
Date: 2026-12-17

## Context

Until now the office screens were opened with a hand-made `CAFM_DEV_SESSION` cookie: a
base64 JSON blob that `getSession` accepted in development and ignored in production, with
a page that listed the seeded memberships and let you click one. It was honest scaffolding
and it had to go before anything ran on real hardware, because the handset could not
authenticate at all — `authHeaders()` returned `{}`.

So the question is what replaces it, and the answer has to serve two very different
clients from one definition of "signed in":

- A browser in an office, on a machine a colleague can walk up to.
- A handset in a van, which is offline by design and whose whole value proposition is that
  it keeps working in a plant room with no signal.

A third constraint sits over both. This is a compliance system: the records it produces are
certificates and the evidence behind them, and an engineer's account is the authority
behind a signature. Who held which session, and when it stopped being valid, is an audit
question before it is a convenience question.

## Decision

**Opaque tokens, stored as hashes, resolved against a `session` row on every request.**

A sign-in mints 32 bytes from the platform CSPRNG, hands the client the base64url of it,
and stores only `sha256(token)`. Two transports carry the same token: an http-only cookie
for the browser, `Authorization: Bearer` for the handset. Both resolve through
`resolveSession`, so there is exactly one definition of a valid session and one place to
revoke it.

**Not a JWT.** The usual argument for one is that it saves a database read. We do not save
it: `getMembership` reads on every request anyway, because authorisation is per-tenant and
a role carried in a claim is a role we would have to trust after it changed. Having paid
for the read, a signed token buys nothing and costs the thing we most need — a leaver, a
handset left on a roof, a membership withdrawn mid-shift all have to take effect now, not
when a token expires.

**Argon2id for passwords, at OWASP's first recommended configuration** (19 MiB, t=2, p=1;
about 17 ms per hash on the development machine). The parameters are encoded in the stored
hash, so raising the cost later needs no migration: `needsRehash` reads them back and the
next successful sign-in writes a stronger row. The comparison is deliberately one-sided —
a hash *stronger* than the current build writes is left alone, because rewriting it would
silently downgrade everyone who signed in after the change.

**Different lifetimes for the two kinds of session.**

| | absolute | idle |
|---|---|---|
| `WEB` | 7 days | 24 hours |
| `DEVICE` | 90 days | 30 days |

The idle window rolls from `lastSeenAt`, which is written at most every five minutes — idle
expiry needs to know roughly when a session was last used, and a write on every
authenticated read would be a write on every page in the application. The handset's ninety
days is the deliberate one: an engineer who has to re-authenticate in a basement cannot
work, and a handset that demanded it weekly would fail on the week that mattered. The
device is cut off instead by revoking its row, which is why `deviceId` is on it.

**The credential and session tables are granted to nobody.**

Every other table in this schema is protected by a `tenant_isolation` policy, so a query
that forgets `where orgId` returns nothing. These two cannot have one: reading a session is
what *establishes* the tenant, so a policy keyed on `app.current_org_id()` could never
match on the lookup that sets it. The same chicken-and-egg already forces the membership
lookup through the owner connection.

What replaces the policy is stricter. `cafm_app` — the role every request-serving query
runs as — is granted nothing on `credential` or `session`. Not SELECT. A request path that
reaches for a password hash or a live token fails loudly rather than returning something.
RLS is still enabled and forced on both, so that a future migration which grants something
by accident meets a default-deny policy set behind it.

**Every failure answers the same way.** No such account, wrong password, locked, archived
user, no active membership, right password for a tenant you are not in: one `rejected`, one
sentence on screen. An unknown address still pays for a full Argon2 verification against a
dummy hash, because returning early would make the indistinguishable answers
distinguishable with a stopwatch. For a contractor whose engineers hold keys and alarm
codes for client buildings, the list of which engineers exist is itself worth having.

**Lockout, capped low.** Four free attempts, then a lock doubling from thirty seconds to a
ceiling of fifteen minutes. A correct password during a lock is still refused but does not
extend it.

## Consequences

**A tenant switch mints a new session and revokes the old one.** A session is pinned to one
`orgId`, so switching cannot be an update: a token whose meaning changes under the holder is
a token with no fixed meaning, and a copy of it in a proxy log would quietly gain access to
the tenant it used to reach. The caller's current session is the authentication for the
switch — the password is not re-asked, and must not be, or the switch becomes a second
place to guess it.

**Changing a password ends every session the user holds, in every tenant.** A credential is
platform-level, so a compromised one is compromised everywhere.

**Signing out revokes before it clears the cookie.** Clearing alone would leave a live token
in whatever took a copy — and "signed out" would mean only that this browser had stopped
sending it. Sign-out is POST, because a GET sign-out is a URL anyone can put in an `img` tag
on another site.

**The handset refuses to sign out while work is unsent.** The mirror holds another
engineer's assignments, including client site access notes, and the outbox holds work nobody
can re-enter. An engineer who signs out on a forecourt with no signal would take a morning
of attendance times, outcomes and photographs with them, and the first anyone would know is
a certificate that cannot be issued. Nothing in the app can recover that, so it is not
allowed.

**The device id is now generated once and kept in the keychain.** It was
`Constants.sessionId`, which looked stable and is not — it changes on every app launch. The
server derives evidence storage keys from it and revocation is by it, so a device whose id
changed overnight would file this morning's photographs under a second identity and could
not be cut off by the one in its session row. Stored with
`AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`, as is the token: after first unlock so the outbox can
flush while the phone is locked in a van, this-device-only so a token cannot be restored
from a backup onto a replacement phone.

**There is no development bypass any more.** The seed sets a real password on every seeded
account and prints it. A second way in is a second thing to get wrong.

## What this does not do, and what has to come next

- **No rate limiting by address or by IP.** Per-credential lockout is the control we have,
  and it cuts both ways: anyone who knows an engineer's email can hold their account shut
  for up to fifteen minutes. The cap is low for exactly that reason, but the complementary
  control belongs at the edge and cannot be built inside a request handler.
- **No password reset by email**, because there is no mail provider. An administrator sets
  a new password at `/settings/people/[id]`, reads it out, and every device the identity
  holds is signed out on the way through. Self-service lives at `/settings/profile`, which
  re-asks the old password and mints a replacement session so the browser doing the asking
  survives. What is still missing is the unattended path: a person locked out at seven in
  the morning needs an administrator awake.
- **No forced change at next sign-in.** An administrator-set password is a real password,
  not a one-time one: nothing makes the person replace it. `Credential` would need a
  `mustChangeAt` and every authenticated route an interstitial, which is a bigger change
  than it sounds and is not worth it before the mail provider that would make the whole
  question different.
- **A weak password is refused only by length**, and only on the self-service path —
  twelve characters, no composition rules, deliberately. An administrator-generated one is
  four words and a number from a 128-word list, about 38 bits, which is a handover
  password and says so on the screen.
- **No multi-factor, and no SSO.** Both are expected for enterprise clients and neither is
  Phase 1. The seam is `signIn`: a second factor is a step inside it, and an external
  identity provider replaces the credential check while leaving the session table — and
  therefore revocation, audit and tenant pinning — exactly as it is.
- ~~No session list in the office UI.~~ Built: `/settings/people/[id]` lists every
  session the person holds *in this tenant*, live and ended, and signs out one device or
  all of them. The tenant scoping is the load-bearing part — the same engineer may be
  mid-shift for another contractor on the same handset, and `revokeSessionsForUserInOrg`
  exists alongside `revokeAllForUser` to keep those two cases apart. A password change
  still reaches every tenant, because a credential is platform-wide.
- **Expired rows are revoked when next presented, not swept.** The table grows. A periodic
  delete of rows revoked long ago is a maintenance job nobody needs yet.
