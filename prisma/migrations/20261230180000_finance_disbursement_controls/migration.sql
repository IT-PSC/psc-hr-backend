ALTER TABLE "PscPayrollRun" ADD COLUMN "financePreparedById" TEXT;
ALTER TABLE "PscPayrollRun" ADD COLUMN "financePreparedAt" TIMESTAMP(3);
ALTER TABLE "PscPayrollRun" ADD COLUMN "financeVerifiedById" TEXT;
ALTER TABLE "PscPayrollRun" ADD COLUMN "financeVerifiedAt" TIMESTAMP(3);
ALTER TABLE "PscPayrollRun" ADD COLUMN "bankFileGeneratedAt" TIMESTAMP(3);
