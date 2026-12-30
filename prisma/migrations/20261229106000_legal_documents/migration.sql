ALTER TABLE "PolicyDocument" ADD COLUMN "category" TEXT NOT NULL DEFAULT 'policy';
CREATE INDEX "PolicyDocument_category_uploadedAt_idx" ON "PolicyDocument"("category", "uploadedAt");
