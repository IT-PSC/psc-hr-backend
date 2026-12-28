CREATE TABLE "PayrollBatch" (
    "id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PayrollBatch_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PayrollBatch_month_key" ON "PayrollBatch"("month");

ALTER TABLE "Payslip"
    ADD COLUMN "seniority" DECIMAL(14,2),
    ADD COLUMN "payrollBatchId" TEXT,
    ADD COLUMN "calculationSnapshot" JSONB;

CREATE INDEX "Payslip_payrollBatchId_idx" ON "Payslip"("payrollBatchId");
ALTER TABLE "Payslip" ADD CONSTRAINT "Payslip_payrollBatchId_fkey"
    FOREIGN KEY ("payrollBatchId") REFERENCES "PayrollBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
