-- CreateTable
CREATE TABLE "sync_mutation" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "clientMutationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "submittedByUserId" UUID,
    "deviceId" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "result" JSONB NOT NULL,

    CONSTRAINT "sync_mutation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sync_mutation_orgId_receivedAt_idx" ON "sync_mutation"("orgId", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "sync_mutation_orgId_clientMutationId_key" ON "sync_mutation"("orgId", "clientMutationId");

-- AddForeignKey
ALTER TABLE "sync_mutation" ADD CONSTRAINT "sync_mutation_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- Row-level security, following the pattern in 20261216110500_row_level_security.
-- A table without a policy is readable across tenants by the runtime role.
ALTER TABLE "sync_mutation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sync_mutation" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "sync_mutation"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());

-- No DELETE, deliberately. This table is the record of what a device claimed to have
-- done and when; removing a row would let the same mutation apply a second time. Pruning
-- old rows is housekeeping for the owner role, not something a request may do.
GRANT SELECT, INSERT, UPDATE ON "sync_mutation" TO cafm_app;
