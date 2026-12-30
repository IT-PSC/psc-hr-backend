BEGIN;

-- AlterTable
ALTER TABLE "ApprovalRequest" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "AttendanceDay" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "EmploymentContract" ADD COLUMN IF NOT EXISTS "managerRecommendAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "managerRecommendBy" TEXT,
ADD COLUMN IF NOT EXISTS "managerRecommendRenew" BOOLEAN;

-- AlterTable
ALTER TABLE "ErCase" ADD COLUMN IF NOT EXISTS "attachments" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN IF NOT EXISTS "notes" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN IF NOT EXISTS "timeline" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "FinApPaymentProposal" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "FinPayrollPosting" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "LeaveRequest" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- CreateTable
CREATE TABLE IF NOT EXISTS "OnboardingTraining" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "scheduledAt" TEXT NOT NULL,
    "location" TEXT,
    "attendance" TEXT NOT NULL DEFAULT 'scheduled',
    "facilitatorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OnboardingTraining_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ApSupplier" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKm" TEXT,
    "bankName" TEXT NOT NULL,
    "accountNumber" TEXT NOT NULL,
    "accountName" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApSupplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ApFxRate" (
    "id" TEXT NOT NULL,
    "khrPerUsd" DECIMAL(14,4) NOT NULL,
    "setByEmployeeId" TEXT,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "setAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApFxRate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "OnboardingTraining_caseId_idx" ON "OnboardingTraining"("caseId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "OnboardingTraining_attendance_idx" ON "OnboardingTraining"("attendance");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ApSupplier_active_idx" ON "ApSupplier"("active");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ApSupplier_currency_idx" ON "ApSupplier"("currency");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ApFxRate_setAt_idx" ON "ApFxRate"("setAt");

-- Existing databases may already have this foreign key.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'OnboardingTraining_caseId_fkey'
          AND conrelid = '"OnboardingTraining"'::regclass
    ) THEN
        ALTER TABLE "OnboardingTraining" ADD CONSTRAINT "OnboardingTraining_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "OnboardingCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

COMMIT;
