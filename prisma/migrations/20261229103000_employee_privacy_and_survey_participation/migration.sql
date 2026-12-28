ALTER TABLE "Employee" ADD COLUMN "showBirthdayToColleagues" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "PulseSurveyParticipation" (
    "surveyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    CONSTRAINT "PulseSurveyParticipation_pkey" PRIMARY KEY ("surveyId", "employeeId"),
    CONSTRAINT "PulseSurveyParticipation_surveyId_fkey" FOREIGN KEY ("surveyId")
        REFERENCES "PulseSurvey"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PulseSurveyParticipation_employeeId_fkey" FOREIGN KEY ("employeeId")
        REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "PulseSurveyParticipation_employeeId_idx" ON "PulseSurveyParticipation"("employeeId");
