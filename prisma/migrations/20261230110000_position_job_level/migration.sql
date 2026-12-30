ALTER TABLE "Position"
  ADD COLUMN "jobLevel" INTEGER,
  ADD CONSTRAINT "Position_jobLevel_range" CHECK ("jobLevel" BETWEEN 1 AND 10);
