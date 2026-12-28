INSERT INTO "PermissionGrant" ("id", "role", "module", "action", "scope")
SELECT 'employee-timesheet-create', 'employee', 'timesheet', 'create', 'own'
WHERE EXISTS (
  SELECT 1 FROM "PermissionGrant"
  WHERE "role" = 'employee' AND "module" = 'timesheet' AND "action" = 'view'
)
ON CONFLICT ("role", "module", "action") DO NOTHING;
