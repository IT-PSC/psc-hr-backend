CREATE TABLE "NotificationPushDevice" (
    "token" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "lastTestAt" TIMESTAMP(3),
    CONSTRAINT "NotificationPushDevice_pkey" PRIMARY KEY ("token"),
    CONSTRAINT "NotificationPushDevice_userId_fkey" FOREIGN KEY ("userId")
        REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "NotificationPushDevice_userId_updatedAt_idx"
    ON "NotificationPushDevice"("userId", "updatedAt");
