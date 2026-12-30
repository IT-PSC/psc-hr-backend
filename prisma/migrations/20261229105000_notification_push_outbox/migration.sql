ALTER TABLE "Notification"
    ADD COLUMN "dedupKey" TEXT,
    ADD COLUMN "pushAt" TIMESTAMP(3),
    ADD COLUMN "pushAttempts" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX "Notification_pushAt_idx" ON "Notification"("pushAt");

CREATE UNIQUE INDEX "Notification_userId_dedupKey_key" ON "Notification"("userId", "dedupKey");
