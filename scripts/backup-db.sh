#!/usr/bin/env bash
# Logical backup of the PSC HRM PostgreSQL database.
# Usage: DATABASE_URL=postgresql://... ./scripts/backup-db.sh [output-dir]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT_DIR="${1:-$ROOT/backups}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$OUT_DIR"

if [[ -z "${DATABASE_URL:-}" && -f "$ROOT/.env" ]]; then
  # shellcheck disable=SC1091
  set -a
  source "$ROOT/.env"
  set +a
fi

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "DATABASE_URL is required" >&2
  exit 1
fi

FILE="$OUT_DIR/psc_hr_${STAMP}.dump"

dump_with_docker() {
  docker exec psc-hr-postgres pg_dump -U postgres -d psc_hr --format=custom --no-owner > "$FILE"
}

if command -v pg_dump >/dev/null 2>&1; then
  pg_dump --format=custom --no-owner --dbname="$DATABASE_URL" --file="$FILE"
elif command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' | grep -qx 'psc-hr-postgres'; then
  dump_with_docker
else
  echo "pg_dump is required, or the psc-hr-postgres container must be running" >&2
  exit 1
fi

echo "$FILE"
