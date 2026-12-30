ALTER TABLE "PlatformSettings"
  ADD COLUMN "attendanceIpAllowlist" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
