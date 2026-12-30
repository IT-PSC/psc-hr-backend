INSERT INTO "PermissionGrant" ("id", "role", "module", "action", "scope")
VALUES
  ('sa_attendance_manage_settings', 'system_admin', 'attendance', 'manage_settings', 'company'),
  ('sa_leave_manage_settings', 'system_admin', 'leave', 'manage_settings', 'company')
ON CONFLICT ("role", "module", "action") DO UPDATE
SET "scope" = 'company';

UPDATE "PermissionGrant"
SET "scope" = 'company'
WHERE "role" = 'system_admin'
  AND "action" = 'manage_settings';
