INSERT INTO "ShiftCode" ("id", "label", "labelKm", "timeRange", "dayValue", "isOff", "updatedAt")
VALUES
  ('AM', 'Morning', 'ព្រឹក', '08:00-12:00', 0.5, false, CURRENT_TIMESTAMP),
  ('PM', 'Afternoon', 'រសៀល', '13:00-17:00', 0.5, false, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;
