-- CreateEnum
CREATE TYPE "AssetIdentifierKind" AS ENUM ('QR_TOKEN', 'CLIENT_TAG', 'BARCODE', 'NFC_TAG', 'RFID_EPC', 'SERIAL', 'GTIN');

-- CreateTable
CREATE TABLE "asset_identifier" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "kind" "AssetIdentifierKind" NOT NULL,
    "value" TEXT NOT NULL,
    "normalisedValue" TEXT NOT NULL,
    "symbology" TEXT,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "asset_identifier_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "asset_identifier_orgId_normalisedValue_idx" ON "asset_identifier"("orgId", "normalisedValue");

-- CreateIndex
CREATE INDEX "asset_identifier_orgId_assetId_idx" ON "asset_identifier"("orgId", "assetId");

-- CreateIndex
CREATE UNIQUE INDEX "asset_identifier_orgId_kind_normalisedValue_assetId_key" ON "asset_identifier"("orgId", "kind", "normalisedValue", "assetId");

-- AddForeignKey
ALTER TABLE "asset_identifier" ADD CONSTRAINT "asset_identifier_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_identifier" ADD CONSTRAINT "asset_identifier_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "asset"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Row-level security, following the pattern in 20261216110500_row_level_security.
-- A table without a policy is readable across tenants by the runtime role.
ALTER TABLE "asset_identifier" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "asset_identifier" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "asset_identifier"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "asset_identifier" TO cafm_app;
