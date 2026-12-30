ALTER TABLE "Employee"
  ADD COLUMN "jobLevel" INTEGER,
  ADD CONSTRAINT "Employee_jobLevel_range" CHECK ("jobLevel" BETWEEN 1 AND 10);
