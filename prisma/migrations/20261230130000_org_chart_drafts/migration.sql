CREATE TABLE "OrgChartDraft" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "slots" JSONB NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OrgChartDraft_pkey" PRIMARY KEY ("id")
);
