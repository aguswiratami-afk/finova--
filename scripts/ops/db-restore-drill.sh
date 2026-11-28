#!/usr/bin/env bash
set -euo pipefail

# FINOVA Non-Production Restore Verification Drill
# Usage: RESTORE_TARGET_DATABASE_URL="postgresql://.../finova_drill" BACKUP_FILE="./backups/finova_xxx.dump" bash scripts/ops/db-restore-drill.sh
# Safety guard: refuses to run if target URL appears to point to a production database unless ALLOW_DRILL_OVERRIDE=true

if [ -z "${RESTORE_TARGET_DATABASE_URL:-}" ] || [ -z "${BACKUP_FILE:-}" ]; then
  echo "ERROR: RESTORE_TARGET_DATABASE_URL and BACKUP_FILE are required." >&2
  exit 1
fi

if [[ "$RESTORE_TARGET_DATABASE_URL" == *"prod"* ]] && [ "${ALLOW_DRILL_OVERRIDE:-false}" != "true" ]; then
  echo "ERROR: Refusing restore drill against URL containing 'prod'." >&2
  exit 1
fi

RESTORE_SOURCE="$BACKUP_FILE"
TEMP_DECRYPTED=""

if [[ "$BACKUP_FILE" == *.enc ]]; then
  if [ -z "${BACKUP_PASSPHRASE:-}" ]; then
    echo "ERROR: BACKUP_PASSPHRASE is required to decrypt $BACKUP_FILE." >&2
    exit 1
  fi
  TEMP_DECRYPTED="$(mktemp /tmp/finova_restore_XXXXXX.dump)"
  trap 'rm -f "$TEMP_DECRYPTED"' EXIT
  openssl enc -d -aes-256-cbc -pbkdf2 -in "$BACKUP_FILE" -out "$TEMP_DECRYPTED" -pass env:BACKUP_PASSPHRASE
  RESTORE_SOURCE="$TEMP_DECRYPTED"
fi

echo "==> Verifying SHA-256 checksum if present..."
if [ -f "${BACKUP_FILE}.sha256" ]; then
  sha256sum -c "${BACKUP_FILE}.sha256"
fi

echo "==> Restoring dump into isolated drill target..."
pg_restore \
  --clean \
  --if-exists \
  --no-owner \
  --no-privileges \
  --dbname="$RESTORE_TARGET_DATABASE_URL" \
  "$RESTORE_SOURCE"

echo "==> Running post-restore RLS & structural verification..."
psql "$RESTORE_TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
DO $$
DECLARE
  v_unprotected INT;
  v_migrations INT;
BEGIN
  SELECT COUNT(*) INTO v_unprotected
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity = FALSE;

  IF v_unprotected > 0 THEN
    RAISE EXCEPTION 'RESTORE DRILL FAILED: % public tables lack RLS!', v_unprotected;
  END IF;

  SELECT COUNT(*) INTO v_migrations FROM public.finova_schema_migrations;
  RAISE NOTICE 'RESTORE DRILL PASSED: 100%% RLS verified, % recorded migrations.', v_migrations;
END $$;
SQL
