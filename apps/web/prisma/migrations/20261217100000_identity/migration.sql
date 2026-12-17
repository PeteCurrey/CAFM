-- CreateEnum
CREATE TYPE "SessionKind" AS ENUM ('WEB', 'DEVICE');

-- CreateTable
CREATE TABLE "credential" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "lastSignInAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "credential_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "session" (
    "id" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "kind" "SessionKind" NOT NULL DEFAULT 'WEB',
    "deviceId" TEXT,
    "deviceName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedReason" TEXT,

    CONSTRAINT "session_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "credential_userId_key" ON "credential"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "session_tokenHash_key" ON "session"("tokenHash");

-- CreateIndex
CREATE INDEX "session_userId_orgId_idx" ON "session"("userId", "orgId");

-- CreateIndex
CREATE INDEX "session_expiresAt_idx" ON "session"("expiresAt");

-- AddForeignKey
ALTER TABLE "credential" ADD CONSTRAINT "credential_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session" ADD CONSTRAINT "session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session" ADD CONSTRAINT "session_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ── No tenant policy, and no grant at all ────────────────────────────────────
--
-- Every other table in this schema carries a `tenant_isolation` policy. These two
-- deliberately do not, and the reason is structural: reading a session is what
-- *establishes* the tenant, so a policy keyed on `app.current_org_id()` could never match
-- on the lookup that sets it. The same chicken-and-egg already forces the membership
-- lookup through the owner connection.
--
-- A policy is therefore the wrong tool, and what replaces it is stricter: `cafm_app` is
-- granted nothing on either table. Not SELECT. A forgotten `where` in a request path
-- cannot leak a password hash or a live token, because the runtime role has no privilege
-- to read the table at all — the query fails loudly instead. Only the owner connection
-- (`adminDb`) touches them, which is exactly the narrow, audited path that non-negotiable
-- 2 reserves for platform administration.
--
-- RLS is still enabled and forced, so that if a future migration grants something by
-- accident, the default-deny policy set (no policies at all = no rows) catches it.
ALTER TABLE "credential" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "credential" FORCE ROW LEVEL SECURITY;

ALTER TABLE "session" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "session" FORCE ROW LEVEL SECURITY;

REVOKE ALL ON "credential" FROM cafm_app;
REVOKE ALL ON "session" FROM cafm_app;
