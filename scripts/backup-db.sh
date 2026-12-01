#!/usr/bin/env bash
set -Eeuo pipefail

BACKUP_DIR="${BACKUP_DIR:-./backups}"
POSTGRES_SERVICE="${POSTGRES_SERVICE:-postgres}"
RETENTION_DAYS="${RETENTION_DAYS:-7}"
TIMESTAMP="$(date -u +"%Y%m%d_%H%M%S")"
TEMP_FILE=""

cleanup() {
  if [[ -n "$TEMP_FILE" && -f "$TEMP_FILE" ]]; then
    rm -f -- "$TEMP_FILE"
  fi
}
trap cleanup EXIT

mkdir -p -- "$BACKUP_DIR"
TEMP_FILE="$(mktemp "$BACKUP_DIR/.backup_${TIMESTAMP}.XXXXXX.part")"
OUTPUT_BASENAME="${TEMP_FILE##*/}"
OUTPUT_BASENAME="${OUTPUT_BASENAME#.}"
OUTPUT_BASENAME="${OUTPUT_BASENAME%.part}.dump"
OUTPUT="$BACKUP_DIR/$OUTPUT_BASENAME"

echo "Creating PostgreSQL backup through Compose service '$POSTGRES_SERVICE'..."
docker compose exec -T "$POSTGRES_SERVICE" sh -ec \
  'pg_dump --format=custom --no-owner --no-privileges -U "$POSTGRES_USER" "$POSTGRES_DB"' \
  > "$TEMP_FILE"
# Decode the archive into the container's null device before publishing it. --list
# checks only the table of contents and can miss corrupt compressed data blocks.
docker compose exec -T "$POSTGRES_SERVICE" pg_restore --exit-on-error --file=/dev/null < "$TEMP_FILE"
mv -f -- "$TEMP_FILE" "$OUTPUT"
TEMP_FILE=""

find "$BACKUP_DIR" -type f -name 'backup_*.dump' -mtime "+$RETENTION_DAYS" -delete
echo "Backup completed and fully decoded: $OUTPUT"
