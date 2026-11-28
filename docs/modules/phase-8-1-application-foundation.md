# FINOVA — Phase 8.1: Application Foundation Documentation

## 1. Blueprint vs Repository Gap Audit
- **DEC-006 (Runtime Alignment):** The AI Studio sandbox starter uses Vite 8 + React 19 + Express (`server.ts`) on port `3000`, whereas FINOVA Stages 6–7 targeted Next.js 16 App Router. To deliver a genuinely runnable, testable, live-preview application while keeping modular clean architecture, Phase 8.1 implements Express (`server.ts`) + React SPA (`src/`) with framework-agnostic domain boundaries (`src/lib/*`, `src/features/*`, `src/types/*`, `src/i18n/*`).
- **Database Execution Pending:** `supabase/migrations/0001..0014.sql`, `supabase/seed/0001..0003.sql`, and `supabase/tests/0001_database_and_rls_tests.sql` exist on disk, but `psql`/`supabase` CLI is absent in this container and `.env` has no live `SUPABASE_URL`/`SUPABASE_ANON_KEY`.
- **Dual-Mode Server Auth:** `server/auth-store.ts` delegates to live `@supabase/supabase-js` Auth + RLS when `SUPABASE_URL` & `SUPABASE_ANON_KEY` are configured, and falls back to a server-only `scrypt`-hashed Sandbox Auth Store in preview when unconfigured (with non-production-only dev sample helper).

## 2. Security & Financial Controls Implemented
- **Signed HttpOnly Cookies:** `finova_session` and `finova_company_id` are HMAC-SHA256 signed using `SESSION_SECRET` (or ephemeral `crypto.randomBytes(32)`) and verified with `crypto.timingSafeEqual`.
- **CSRF Origin Validation:** Mutating `/api/*` requests reject mismatched `Origin` headers against `Host` / `X-Forwarded-Host`.
- **Tenant Isolation:** Switching to or forging a `company_id` outside active user memberships returns `403 TENANT_ACCESS_DENIED`.
- **Decimal Arithmetic:** `src/lib/financial/decimal.ts` uses `decimal.js` (`HALF_UP` / `HALF_EVEN`) and returns `null` on zero-denominator ratios.

## 3. Known Limitations & Next Phase
- PostgreSQL migrations (`0001..0014.sql`) and `Migration 0015` (Strategic Planning & Outbox/Webhooks) remain to be executed against a live Supabase instance.
- Phases 8.2–8.14 module routes are protected behind authentication and render `ModuleGatePage` until their respective sprints execute.
