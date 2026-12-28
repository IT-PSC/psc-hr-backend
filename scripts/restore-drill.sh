#!/usr/bin/env bash
# Restore the latest dump into a throwaway database and compare row counts.
# Does not overwrite the live psc_hr database.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DUMP="${1:-}"
DRILL_DB="${RESTORE_DRILL_DB:-psc_hr_restore_drill}"

if [[ -z "$DUMP" ]]; then
  DUMP="$(ls -1t "$ROOT/backups"/psc_hr_*.dump 2>/dev/null | head -n 1 || true)"
fi
if [[ -z "$DUMP" || ! -f "$DUMP" ]]; then
  echo "No dump found. Run scripts/backup-db.sh first." >&2
  exit 1
fi

if ! docker ps --format '{{.Names}}' | grep -qx 'psc-hr-postgres'; then
  echo "psc-hr-postgres must be running for the restore drill" >&2
  exit 1
fi

docker exec psc-hr-postgres psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${DRILL_DB}' AND pid <> pg_backend_pid();" \
  -c "DROP DATABASE IF EXISTS ${DRILL_DB};" \
  -c "CREATE DATABASE ${DRILL_DB};"

RESTORE_DB_NAME="$DRILL_DB" "$ROOT/scripts/restore-db.sh" "$DUMP"

live_employees="$(docker exec psc-hr-postgres psql -U postgres -d psc_hr -Atc 'SELECT COUNT(*) FROM "Employee";')"
drill_employees="$(docker exec psc-hr-postgres psql -U postgres -d "$DRILL_DB" -Atc 'SELECT COUNT(*) FROM "Employee";')"
live_users="$(docker exec psc-hr-postgres psql -U postgres -d psc_hr -Atc 'SELECT COUNT(*) FROM "User";')"
drill_users="$(docker exec psc-hr-postgres psql -U postgres -d "$DRILL_DB" -Atc 'SELECT COUNT(*) FROM "User";')"

if [[ "$live_employees" != "$drill_employees" || "$live_users" != "$drill_users" ]]; then
  echo "Restore drill mismatch: employees live=$live_employees drill=$drill_employees users live=$live_users drill=$drill_users" >&2
  exit 1
fi

docker exec psc-hr-postgres psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${DRILL_DB}' AND pid <> pg_backend_pid();" \
  -c "DROP DATABASE IF EXISTS ${DRILL_DB};"

echo "Restore drill passed: employees=$drill_employees users=$drill_users dump=$(basename "$DUMP")"
