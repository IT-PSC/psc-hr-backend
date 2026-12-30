ALTER TABLE "PlatformSettings" ADD COLUMN "punchCheckInAlertAt" TEXT;
ALTER TABLE "PlatformSettings" ADD COLUMN "punchCheckOutAlertAt" TEXT;
ALTER TABLE "PlatformSettings" ADD COLUMN "punchCheckInOffsetMin" INTEGER NOT NULL DEFAULT 30;
ALTER TABLE "PlatformSettings" ADD COLUMN "punchCheckOutOffsetMin" INTEGER NOT NULL DEFAULT 30;

ALTER TABLE "NotificationPreference" ADD COLUMN "telegramLinked" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "NotificationPreference" ADD COLUMN "telegramLinkCode" TEXT;
ALTER TABLE "NotificationPreference" ADD COLUMN "telegramLinkExpiresAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "NotificationPreference_telegramLinkCode_key" ON "NotificationPreference"("telegramLinkCode");

UPDATE "PermissionGrant"
SET "scope" = 'company'
WHERE "role" = 'hr' AND "module" = 'settings' AND "action" = 'view';
