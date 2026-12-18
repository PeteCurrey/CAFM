-- AlterTable
ALTER TABLE "visit" ADD COLUMN     "signatureEvidenceId" UUID,
ADD COLUMN     "signedAt" TIMESTAMP(3),
ADD COLUMN     "signedByName" TEXT,
ADD COLUMN     "signedByRole" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "visit_signatureEvidenceId_key" ON "visit"("signatureEvidenceId");

-- AddForeignKey
ALTER TABLE "visit" ADD CONSTRAINT "visit_signatureEvidenceId_fkey" FOREIGN KEY ("signatureEvidenceId") REFERENCES "evidence"("id") ON DELETE SET NULL ON UPDATE CASCADE;

