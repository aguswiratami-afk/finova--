#!/usr/bin/env bash
set -euo pipefail

# FINOVA PostgreSQL RLS, Precision, SoD & OCC Verification Runner
# Usage: DATABASE_URL="postgresql://..." bash scripts/ops/db-verify-rls.sh

if [ -z "${DATABASE_URL:-}" ]; then
  echo "ERROR: DATABASE_URL is not set." >&2
  exit 1
fi

TEST_FILE="supabase/tests/0001_database_and_rls_tests.sql"

if [ ! -f "$TEST_FILE" ]; then
  echo "ERROR: Test file $TEST_FILE not found." >&2
  exit 1
fi

echo "==> Executing PostgreSQL RLS, Tenant FK, SoD & Precision verification..."
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$TEST_FILE"
echo "==> PostgreSQL RLS & Integrity verification PASSED."
