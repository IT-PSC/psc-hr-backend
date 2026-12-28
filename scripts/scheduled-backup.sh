#!/usr/bin/env bash
# Scheduled backup: dump locally, copy off-host, prune old dumps.
# Required for production: BACKUP_OFFHOST_DIR pointing at another disk, mount, or synced folder.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LOCAL_DIR="${BACKUP_LOCAL_DIR:-$ROOT/backups}"
OFFHOST_DIR="${BACKUP_OFFHOST_DIR:-}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"

if [[ -z "$OFFHOST_DIR" ]]; then
  echo "BACKUP_OFFHOST_DIR is required for scheduled off-host backups" >&2
  exit 1
fi

mkdir -p "$LOCAL_DIR" "$OFFHOST_DIR"
DUMP="$("$ROOT/scripts/backup-db.sh" "$LOCAL_DIR")"
cp "$DUMP" "$OFFHOST_DIR/"
find "$LOCAL_DIR" "$OFFHOST_DIR" -name 'psc_hr_*.dump' -mtime +"$RETENTION_DAYS" -delete
echo "Off-host copy: $OFFHOST_DIR/$(basename "$DUMP")"
