CREATE TABLE "KpiScorecard" (
    "employeeId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "notes" JSONB NOT NULL,
    "history" JSONB NOT NULL,
    "result" JSONB,
    "score" INTEGER,
    "publishedAt" TIMESTAMP(3),
    CONSTRAINT "KpiScorecard_pkey" PRIMARY KEY ("employeeId", "month"),
    CONSTRAINT "KpiScorecard_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "KpiScorecard_month_idx" ON "KpiScorecard"("month");
