#!/usr/bin/env bash
# Restore a PSC HRM custom-format dump created by backup-db.sh.
# Usage: DATABASE_URL=postgresql://... ./scripts/restore-db.sh path/to/file.dump
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DUMP="${1:-}"
TARGET_DB="${RESTORE_DB_NAME:-}"

if [[ -z "$DUMP" || ! -f "$DUMP" ]]; then
  echo "Usage: $0 path/to/psc_hr.dump" >&2
  exit 1
fi

if [[ -z "${DATABASE_URL:-}" && -f "$ROOT/.env" ]]; then
  # shellcheck disable=SC1091
  set -a
  source "$ROOT/.env"
  set +a
fi

if [[ -z "${DATABASE_URL:-}" && -z "$TARGET_DB" ]]; then
  echo "DATABASE_URL is required" >&2
  exit 1
fi

restore_with_docker() {
  local db="$1"
  docker exec -i psc-hr-postgres pg_restore --clean --if-exists --no-owner -U postgres -d "$db" < "$DUMP"
}

if command -v pg_restore >/dev/null 2>&1 && [[ -n "${DATABASE_URL:-}" && -z "$TARGET_DB" ]]; then
  pg_restore --clean --if-exists --no-owner --dbname="$DATABASE_URL" "$DUMP"
elif command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' | grep -qx 'psc-hr-postgres'; then
  restore_with_docker "${TARGET_DB:-psc_hr}"
else
  echo "pg_restore is required, or the psc-hr-postgres container must be running" >&2
  exit 1
fi

echo "Restored $DUMP"
