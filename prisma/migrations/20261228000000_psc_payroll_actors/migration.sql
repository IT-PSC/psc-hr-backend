-- Persist PSC payroll actors so maker/checker can be enforced without a new assignment table.
ALTER TABLE "PscPayrollRun" ADD COLUMN "submittedById" TEXT;
ALTER TABLE "PscPayrollRun" ADD COLUMN "approvedById" TEXT;
ALTER TABLE "PscPayrollRun" ADD COLUMN "paidById" TEXT;
