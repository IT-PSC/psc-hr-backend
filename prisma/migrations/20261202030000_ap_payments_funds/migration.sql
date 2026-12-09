-- A/P funds (bank / petty cash) and payment ledger

CREATE TABLE "ApFund" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'bank',
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "balance" DECIMAL(14,2) NOT NULL,
    "ownerEmployeeId" TEXT,
    "branchId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApFund_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ApFund_active_idx" ON "ApFund"("active");
CREATE INDEX "ApFund_kind_idx" ON "ApFund"("kind");
CREATE INDEX "ApFund_branchId_idx" ON "ApFund"("branchId");

CREATE TABLE "ApPayment" (
    "id" TEXT NOT NULL,
    "paidAt" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "fundId" TEXT NOT NULL,
    "sourceCurrency" TEXT NOT NULL DEFAULT 'USD',
    "sourceAmount" DECIMAL(14,2) NOT NULL,
    "fxRateUsed" DECIMAL(14,4) NOT NULL DEFAULT 4100,
    "transactionRef" TEXT NOT NULL,
    "recordedById" TEXT,
    "allocations" JSONB NOT NULL,
    "reversed" BOOLEAN NOT NULL DEFAULT false,
    "reverseReason" TEXT,
    "reversedAt" TIMESTAMP(3),
    "reversedById" TEXT,
    "operationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApPayment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ApPayment_operationId_key" ON "ApPayment"("operationId");
CREATE INDEX "ApPayment_fundId_idx" ON "ApPayment"("fundId");
CREATE INDEX "ApPayment_paidAt_idx" ON "ApPayment"("paidAt");
CREATE INDEX "ApPayment_reversed_idx" ON "ApPayment"("reversed");
