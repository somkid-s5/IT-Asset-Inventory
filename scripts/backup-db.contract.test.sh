#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKUP_SCRIPT="$SCRIPT_DIR/backup-db.sh"
TEST_DIR="$(mktemp -d)"
FAKE_BIN="$TEST_DIR/bin"
BACKUP_DIR="$TEST_DIR/backups"
mkdir -p "$FAKE_BIN"
trap 'rm -rf -- "$TEST_DIR"' EXIT

cat > "$FAKE_BIN/docker" <<'DOCKER_STUB'
#!/usr/bin/env bash
set -Eeuo pipefail
printf '%s\n' "$*" >> "$BACKUP_TEST_COMMAND_LOG"

if [[ "${1:-}" != compose || "${2:-}" != exec || "${3:-}" != -T || "${4:-}" != postgres ]]; then
  echo "Unexpected Docker command: $*" >&2
  exit 90
fi

case "${5:-}" in
  sh)
    printf 'PGDMP synthetic backup fixture\n'
    ;;
  pg_restore)
    if [[ "${6:-}" != --exit-on-error || "${7:-}" != --file=/dev/null || "$#" -ne 7 ]]; then
      echo "Unexpected container pg_restore command: $*" >&2
      exit 91
    fi
    cat > "$BACKUP_TEST_VALIDATED_DUMP"
    if [[ "${BACKUP_TEST_FAIL_VALIDATION:-0}" == 1 ]]; then
      echo 'Synthetic archive validation failure.' >&2
      exit 94
    fi
    if [[ "$(head -c 5 "$BACKUP_TEST_VALIDATED_DUMP")" != PGDMP ]]; then
      echo 'Container pg_restore received an invalid custom dump' >&2
      exit 92
    fi
    printf 'validated synthetic archive payload\n'
    ;;
  *)
    echo "Unexpected Compose exec command: $*" >&2
    exit 93
    ;;
esac
DOCKER_STUB
chmod +x "$FAKE_BIN/docker"

cat > "$FAKE_BIN/pg_restore" <<'PG_RESTORE_STUB'
#!/usr/bin/env bash
echo 'Host pg_restore must not be required by the backup script.' >&2
exit 77
PG_RESTORE_STUB
chmod +x "$FAKE_BIN/pg_restore"

cat > "$FAKE_BIN/date" <<'DATE_STUB'
#!/usr/bin/env bash
if [[ "$*" != '-u +%Y%m%d_%H%M%S' ]]; then
  echo "Unexpected date command: $*" >&2
  exit 95
fi
printf '20261115_120000\n'
DATE_STUB
chmod +x "$FAKE_BIN/date"

export BACKUP_TEST_COMMAND_LOG="$TEST_DIR/docker-commands.log"
export BACKUP_TEST_VALIDATED_DUMP="$TEST_DIR/validated.dump"
if ! BACKUP_DIR="$BACKUP_DIR" POSTGRES_SERVICE=postgres PATH="$FAKE_BIN:$PATH" \
  bash "$BACKUP_SCRIPT" > "$TEST_DIR/run.log" 2>&1; then
  cat "$TEST_DIR/run.log" >&2
  echo 'Expected the backup script to validate the archive inside the PostgreSQL container.' >&2
  exit 1
fi
if ! BACKUP_DIR="$BACKUP_DIR" POSTGRES_SERVICE=postgres PATH="$FAKE_BIN:$PATH" \
  bash "$BACKUP_SCRIPT" > "$TEST_DIR/repeated-run.log" 2>&1; then
  cat "$TEST_DIR/repeated-run.log" >&2
  echo 'A second backup with the same timestamp should produce a distinct file.' >&2
  exit 1
fi

mapfile -t backups < <(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'backup_*.dump' -print)
if [[ "${#backups[@]}" -ne 2 ]]; then
  echo "Expected two distinct backups for the same timestamp, found ${#backups[@]}." >&2
  exit 1
fi
if [[ "$(head -c 5 "${backups[0]}")" != PGDMP ]]; then
  echo 'Published backup does not contain a custom-format archive.' >&2
  exit 1
fi
if [[ ! -f "$BACKUP_TEST_VALIDATED_DUMP" ]]; then
  echo 'The container pg_restore validation command did not consume the dump.' >&2
  exit 1
fi
if ! grep -q 'compose exec -T postgres pg_restore --exit-on-error --file=/dev/null' "$BACKUP_TEST_COMMAND_LOG"; then
  echo 'The backup payload was not decoded with pg_restore in the PostgreSQL container.' >&2
  exit 1
fi
if find "$BACKUP_DIR" -maxdepth 1 -type f -name '*.part' | grep -q .; then
  echo 'A temporary partial backup was left behind.' >&2
  exit 1
fi

FAILED_BACKUP_DIR="$TEST_DIR/failed-backups"
mkdir -p "$FAILED_BACKUP_DIR"
if BACKUP_DIR="$FAILED_BACKUP_DIR" POSTGRES_SERVICE=postgres \
  BACKUP_TEST_FAIL_VALIDATION=1 PATH="$FAKE_BIN:$PATH" \
  bash "$BACKUP_SCRIPT" > "$TEST_DIR/failure.log" 2>&1; then
  echo 'Expected archive validation failure to abort backup publication.' >&2
  exit 1
fi
if find "$FAILED_BACKUP_DIR" -maxdepth 1 -type f \( -name 'backup_*.dump' -o -name '*.part' \) | grep -q .; then
  echo 'A backup artifact remained after validation failed.' >&2
  exit 1
fi

echo 'Backup contract passed: repeated runs do not overwrite, container payload decoding publishes atomically, and validation failure leaves no artifact.'
