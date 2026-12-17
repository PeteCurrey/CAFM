-- AddForeignKey
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_uploadedByUserId_fkey" FOREIGN KEY ("uploadedByUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
