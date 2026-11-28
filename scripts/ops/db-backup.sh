#!/usr/bin/env bash
set -euo pipefail

# FINOVA Encrypted Logical Backup Script
# Usage: DATABASE_URL="postgresql://..." BACKUP_DIR="./backups" bash scripts/ops/db-backup.sh
# Optional: BACKUP_PASSPHRASE (recommended in CI/Ops secret manager for AES-256 encryption)

if [ -z "${DATABASE_URL:-}" ]; then
  echo "ERROR: DATABASE_URL is not set." >&2
  exit 1
fi

BACKUP_DIR="${BACKUP_DIR:-./backups}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
RAW_DUMP="$BACKUP_DIR/finova_${TIMESTAMP}.dump"

mkdir -p "$BACKUP_DIR"

echo "==> Creating compressed PostgreSQL custom-format dump..."
pg_dump "$DATABASE_URL" \
  --format=custom \
  --no-owner \
  --no-privileges \
  --file="$RAW_DUMP"

if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
  if ! command -v openssl >/dev/null 2>&1; then
    echo "ERROR: openssl is required when BACKUP_PASSPHRASE is set." >&2
    rm -f "$RAW_DUMP"
    exit 1
  fi
  ENC_FILE="${RAW_DUMP}.enc"
  openssl enc -aes-256-cbc -pbkdf2 -salt -in "$RAW_DUMP" -out "$ENC_FILE" -pass env:BACKUP_PASSPHRASE
  rm -f "$RAW_DUMP"
  sha256sum "$ENC_FILE" > "${ENC_FILE}.sha256"
  echo "==> Encrypted backup created: $ENC_FILE"
else
  sha256sum "$RAW_DUMP" > "${RAW_DUMP}.sha256"
  echo "==> Unencrypted dump created (set BACKUP_PASSPHRASE in production): $RAW_DUMP"
fi
