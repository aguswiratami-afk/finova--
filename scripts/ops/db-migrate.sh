#!/usr/bin/env bash
set -euo pipefail

# FINOVA Ordered PostgreSQL Migration Runner
# Usage: DATABASE_URL="postgresql://..." bash scripts/ops/db-migrate.sh

if [ -z "${DATABASE_URL:-}" ]; then
  echo "ERROR: DATABASE_URL is not set." >&2
  exit 1
fi

MIGRATIONS_DIR="supabase/migrations"

if [ ! -d "$MIGRATIONS_DIR" ]; then
  echo "ERROR: Directory $MIGRATIONS_DIR not found." >&2
  exit 1
fi

echo "==> Ensuring schema_migrations ledger table exists..."
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
CREATE TABLE IF NOT EXISTS public.finova_schema_migrations (
  filename TEXT PRIMARY KEY,
  checksum_sha256 TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
SQL

for file in $(ls "$MIGRATIONS_DIR"/*.sql | sort); do
  base="$(basename "$file")"
  checksum="$(sha256sum "$file" | awk '{print $1}')"

  existing_checksum="$(psql "$DATABASE_URL" -tAc "SELECT checksum_sha256 FROM public.finova_schema_migrations WHERE filename = '$base';" | tr -d '[:space:]')"

  if [ -n "$existing_checksum" ]; then
    if [ "$existing_checksum" != "$checksum" ]; then
      echo "ERROR: Checksum drift detected for already-applied migration $base!" >&2
      echo "  Recorded: $existing_checksum" >&2
      echo "  Current : $checksum" >&2
      exit 1
    fi
    echo "  [SKIP] $base (already applied, checksum verified)"
    continue
  fi

  echo "  [APPLY] $base ..."
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$file"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "INSERT INTO public.finova_schema_migrations (filename, checksum_sha256) VALUES ('$base', '$checksum');"
done

echo "==> All FINOVA migrations verified and applied cleanly."
