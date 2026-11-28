# FINOVA — Tahap 11: Deployment, DevOps, Infrastructure & Production Operations Blueprint

**Tanggal Penyusunan:** 2026-11-28  
**Versi Codebase Acuan:** `finova-platform@0.1.0`  
**Status Kelulusan Tahap 11:** **`APPROVED FOR STAGING SETUP / NOT READY FOR PRODUCTION LAUNCH`** *(Arsitektur, CI/CD, skrip operasional, security headers, health probes, dan 12 runbook Tahap 11 selesai disusun; peluncuran produksi tetap diblokir hingga blocker Tahap 10 & bukti live DB/restore terpenuhi)*

---

## 1. Executive Summary

Tahap 11 menetapkan cetak biru infrastruktur, pipeline CI/CD, manajemen konfigurasi & secret, operasi migrasi database PostgreSQL/Supabase, strategi performa, backup & disaster recovery, observabilitas, incident response, keamanan operasional, tata kelola rilis, estimasi driver biaya, serta 12 runbook operasional untuk platform **FINOVA** (Enterprise Multi-Company Financial Planning, Budgeting, Control & Management Intelligence).

Seluruh rancangan ini disusun selaras dengan hasil **Tahap 1–10** (`docs/modules/phase-8-1-application-foundation.md`, `docs/analytics/tahap-9-analytics-blueprint.md`, dan `docs/qa/tahap-10-qa-security-readiness-report.md`) serta kondisi aktual repository:
- **Runtime Aktual:** Backend Express (`server.ts` / `server/app.ts`) yang melayani API `/api/*` + bundling frontend SPA React 19 + Vite 8 + Tailwind CSS v4 (`dist/`), terhubung ke Supabase Auth & PostgreSQL (`supabase/migrations/0001..0016.sql`) serta Gemini AI server-side (`@google/genai`).
- **Implementasi Teknis Nyata pada Tahap 11:** Penambahan security headers (CSP, `X-Content-Type-Options`, `Permissions-Policy`, `Strict-Transport-Security` kondisional HTTPS), strict CORS allowlist, probe `/api/health`, `/api/health/live`, `/api/health/ready`, endpoint `/api/metrics` terproteksi, logger terstruktur dengan redaksi otomatis kredensial & nominal finansial (`server/observability.ts`), `Dockerfile` multi-stage non-root, workflow GitHub Actions (`.github/workflows/ci-pr.yml`, `deploy-staging.yml`, `deploy-production.yml`), skrip migrasi/RLS/backup/restore (`scripts/ops/*.sh`), serta test integrasi `tests/integration/devops-readiness.test.ts`.
- **Kejujuran Operasional:** Belum ada akun produksi eksternal, kredensial Supabase/Cloud provider live, maupun drill restore pada database target di lingkungan saat ini; seluruh status kesiapan diukur berbasis bukti objektif.

---

## 2. Current Infrastructure Assessment

| Komponen | Kondisi Saat Ini di Repository | Celah / Keterbatasan |
| :--- | :--- | :--- |
| **Runtime Aplikasi** | `npm run dev` / `npm start` (`tsx server.ts`) pada port `3000`; `npm run build` (`vite build`) menghasilkan `dist/`. *(Catatan deviasi dari blueprint awal Tahap 4/6: blueprint menyebut Next.js App Router, namun implementasi aktual memakai Express + Vite SPA).* | Belum di-containerize & belum di-deploy ke target hosting production eksternal; proses state sandbox masih *in-memory* jika `SUPABASE_URL` belum diisi. |
| **Database & Schema** | 16 file SQL (`supabase/migrations/0001..0016.sql`), 3 file seed (`supabase/seed/`), dan suite uji RLS SQL (`supabase/tests/0001_database_and_rls_tests.sql`). | Migrasi belum dieksekusi di PostgreSQL/Supabase live; koneksi pooler & database staging/prod belum di-provision. |
| **Authentication & Secrets** | HMAC-SHA256 cookie signing (`SESSION_SECRET` dengan fallback ephemeral dev), Supabase JWT scoping (`src/lib/supabase/server.ts`), `GEMINI_API_KEY` server-only. | `SESSION_SECRET`, `SUPABASE_*`, dan `GEMINI_API_KEY` production belum disetel di secret manager hosting. |
| **Security & Network** | Ditambahkan pada Tahap 11: CSP, HSTS kondisional, `no-store` API, rate limiter auth, CSRF Origin check, dan strict CORS allowlist. | TLS edge, WAF, dan DNS custom domain masih harus dikonfigurasi pada cloud load balancer / CDN. |
| **Observability** | Ditambahkan pada Tahap 11: JSON logger ber-redaksi (`server/observability.ts`), `/api/health/live`, `/api/health/ready`, `/api/metrics`. | Belum terhubung ke log sink eksternal (Cloud Logging / Datadog / Sentry) dan alerting pager. |
| **Backup & DR** | Skrip `scripts/ops/db-backup.sh` & `db-restore-drill.sh` ditambahkan pada Tahap 11. | Belum ada scheduled backup object storage & belum pernah dilakukan restore drill pada DB live. |

---

## 3. Target Production Architecture

Arsitektur produksi memisahkan dengan tegas edge network, compute container stateless, database multi-tenant terisolasi RLS, object storage privat, dan layanan background worker:

```text
[Client Browser / Enterprise CFO & Controllers]
        │  HTTPS (TLS 1.3) + HSTS + CSP
        ▼
[DNS + Edge WAF / Rate Limit / CDN]  (Cloudflare / Cloud Load Balancing)
        │
        ▼
[Stateless App Runtime — Google Cloud Run / Managed Container]
  ├── Express API Server (/api/*) + Vite Static SPA (dist/)
  ├── Signed HttpOnly Session + Strict Tenant Context (company_id)
  ├── Health Probes (/api/health/live, /api/health/ready)
  ├── Server-Side Gemini AI Client (GEMINI_API_KEY)
  └── Structured JSON Logs (Redacted) ──▶ [Observability / SIEM / Error Tracking]
        │
        ├────▶ [Supabase Managed PostgreSQL (Asia-Southeast / Singapore)]
        │        ├── Transaction Pooler (Port 6543) for App Queries
        │        ├── Direct Connection (Port 5432) for Controlled Migrations Only
        │        ├── FORCE ROW LEVEL SECURITY on 100% Tenant Tables
        │        └── Automated Daily Snapshots + PITR WAL Archiving
        │
        ├────▶ [Supabase Auth] (JWT, MFA Enforcement for Approvers, Audit Events)
        │
        └────▶ [Private Object Storage Buckets] (Signed Short-Lived URLs Only)
                 ├── finova-imports-private/<company_id>/...
                 └── finova-exports-private/<company_id>/...
```

**Prinsip Kunci:**
1. **Stateless Compute:** Express server tidak boleh menyimpan sesi atau file import finansial secara permanen di disk lokal container pada production; sesi diverifikasi lewat token/Supabase JWT dan file berada di private object storage.
2. **Defense-in-Depth Multi-Tenancy:** Isolasi `company_id` ditegakkan ganda: di layer aplikasi (`resolveTenantContext` + `assertPermission`) dan di layer database (`FORCE ROW LEVEL SECURITY` dengan JWT user, bukan bypassing dengan service role).
3. **Residency & Latency Wilayah Indonesia:** Primary database dan compute region ditempatkan di kawasan Asia Tenggara (mis. `ap-southeast-1` / Singapura atau `asia-southeast2` / Jakarta bila tersedia pada provider) untuk latensi rendah dan kepatuhan tata kelola data regional.

---

## 4. Provider Evaluation

Karena stack aktual FINOVA adalah **Express + Vite SPA + Supabase PostgreSQL**, evaluasi provider berfokus pada hosting container/Node.js yang kompatibel dengan long-running/stateless server `tsx server.ts` serta integrasi Supabase:

| Kriteria | **Opsi Utama: Google Cloud Run + Cloudflare + Supabase Managed** | **Opsi Alternatif A: AWS ECS Fargate / App Runner + CloudFront + Supabase** | **Opsi Alternatif B: Vercel (Frontend/Serverless) + Supabase** |
| :--- | :--- | :--- | :--- |
| **Kompatibilitas Stack Aktual** | Sangat Tinggi — `Dockerfile` mengeksekusi `npm start` (`tsx server.ts`) tanpa rewrite ke serverless functions. | Sangat Tinggi — Menjalankan image Docker yang sama persis. | Sedang-Rendah — Membutuhkan refactor Express monolith (`server/app.ts`) menjadi Vercel Serverless Functions / Next.js Route Handlers. |
| **Biaya & Skala Awal** | Pay-per-request / scale-to-zero untuk staging; `min-instances=1` untuk production agar bebas cold start. | Relatif lebih tinggi biaya minimum task `Fargate` yang selalu aktif. | Tier awal murah, tetapi timeout fungsi serverless & biaya bandwidth ekspor berat dapat meningkat tajam. |
| **Region Availability** | Tersedia `asia-southeast2` (Jakarta) & `asia-southeast1` (Singapore). | Tersedia `ap-southeast-3` (Jakarta) & `ap-southeast-1` (Singapore). | Edge global, namun region compute serverless terbatas dibandingkan opsi VPC Jakarta penuh. |
| **Keamanan & Isolasi Jaringan** | IAM granular, Secret Manager terenkripsi, VPC connector jika memakai Private Link, terintegrasi Cloudflare WAF. | Kontrol VPC/Security Group sangat matang, namun beban konfigurasi IAM & networking tinggi. | Baik untuk aplikasi web standar, tetapi kontrol egress IP statis & batas eksekusi Excel/PDF besar terbatas. |
| **Beban Operasional** | Rendah-Sedang — Tidak perlu mengelola OS/VM patching. | Tinggi — Perlu manajemen ALB, ECS cluster, IAM roles, VPC subnets. | Rendah untuk frontend, tinggi untuk memigrasi backend Express. |
| **Vendor Lock-in** | Rendah — Berbasis container OCI standar (`Dockerfile`). | Rendah-Sedang — Container OCI + konfigurasi AWS. | Tinggi pada runtime serverless spesifik Vercel. |

**Keputusan Rekomendasi:**
- **Arsitektur Utama:** **Google Cloud Run** (compute container OCI berbasis `Dockerfile`) di belakang **Cloudflare** (DNS, TLS, WAF, DDoS, rate limiting) + **Supabase Managed PostgreSQL/Auth/Storage** (Pro/Team Plan dengan PITR aktif sesuai verifikasi dashboard resmi provider sebelum go-live).
- **Arsitektur Alternatif:** **AWS ECS Fargate** (jika klien enterprise mewajibkan akun AWS privat dengan AWS WAF & KMS) menggunakan image container yang sama.
- *Catatan:* Klaim SLA resmi dan harga aktual masing-masing paket **wajib diverifikasi ulang** pada halaman pricing & SLA resmi Supabase, Google Cloud, dan Cloudflare saat penandatanganan kontrak production.

---

## 5. Environment Strategy

| Aspek | **1. Local Development** | **2. Development / Integration** | **3. Staging** | **4. Production** |
| :--- | :--- | :--- | :--- | :--- |
| **Tujuan** | Pengembangan fitur harian & unit/integration tests. | Integrasi branch fitur, uji CI otomatis & demo internal. | Simulasi pra-rilis identik production, E2E, load test, & uji migrasi. | Layanan live bagi perusahaan pelanggan FINOVA. |
| **Infrastruktur** | Laptop developer (`tsx server.ts` + Vite HMR) atau Supabase CLI lokal. | Container preview / Cloud Run dev service (`min-instances=0`). | Cloud Run staging (`min-instances=1`), Cloudflare proxy staging. | Cloud Run prod (`min-instances>=2`), auto-scaling + Cloudflare WAF. |
| **Database** | Sandbox in-memory atau Postgres Docker lokal (`supabase start`). | Project Supabase Dev terpisah (`finova-dev`). | Project Supabase Staging terpisah (`finova-staging`). | Project Supabase Production terdedikasi (`finova-prod`). |
| **Authentication** | Sandbox demo (`COMP-DEMO-01/02`) diizinkan hanya saat Supabase belum dikonfigurasi. | Supabase Auth Dev + akun test. | Supabase Auth Staging (MFA diuji). | Supabase Auth Production (Demo sandbox **diblokir**; `REQUIRE_SUPABASE_READY=true`). |
| **Data Policy** | Hanya synthetic seed (`0003_development_sample.sql`). **Dilarang** data klien. | Synthetic data & anonymized test fixtures. | Data sintetis berskala besar / teranonimkan penuh. **Dilarang** menyalin raw PII/keuangan production. | Data pelanggan terisolasi ketat per `company_id`. |
| **Access Control** | Developer penuh secara lokal. | Tim engineering melalui PR merge. | Engineering Lead / QA via branch `staging`. | Prinsip *least privilege*: tidak ada akses DB ad-hoc permanen; wajib approval & audit ticket. |
| **Logging & Backup** | Console lokal; tidak perlu backup. | Log debug/info ter-redaksi; snapshot harian opsional. | JSON log terpusat (retensi 14–30 hari); uji restore migrasi sebelum prod. | JSON log immutable (retensi min 1 tahun audit, 90 hari app); Daily Backup + PITR. |
| **Promotion Policy** | PR wajib lolos `ci-pr.yml`. | Merge ke `main`/`staging` memicu deploy dev/staging. | Lulus smoke test, E2E, migrasi & approval PO/Ops. | Tag `v*.*.*` + manual approval GitHub `environment: production`. |

---

## 6. Domain, DNS, TLS, dan Network

Gunakan placeholder domain berikut (ganti sesuai kepemilikan domain organisasi sebelum provisioning):
- **Domain Utama / Landing:** `finova-enterprise.example`
- **Aplikasi Production:** `app.finova-enterprise.example`
- **Staging:** `staging-app.finova-enterprise.example`
- **Development:** `dev-app.finova-enterprise.example`

**Konfigurasi DNS & TLS:**
- `CNAME app` → Endpoint Load Balancer / Cloud Run Custom Domain (Proxy aktif di Cloudflare dengan mode **TLS Full Strict**).
- `CNAME staging-app` → Endpoint Staging (dilindungi Cloudflare Access / IP allowlist internal bila bukan demo publik).
- `CAA` record membatasi penerbit sertifikat TLS hanya ke CA resmi provider (Let's Encrypt / Google Trust Services).
- **Redirect Policy:** Seluruh trafik HTTP (`:80`) dialihkan permanen `301` ke HTTPS (`:443`); `Strict-Transport-Security: max-age=31536000; includeSubDomains` aktif otomatis di `server/app.ts` hanya saat request HTTPS terdeteksi (`x-forwarded-proto: https`).

**Security Headers & CORS Aktual (`server/app.ts`):**
- `Content-Security-Policy`: `default-src 'self'; script-src 'self' (plus 'unsafe-inline' 'unsafe-eval' hanya di non-prod); style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; connect-src 'self' <SUPABASE_URL> wss://*.supabase.co; object-src 'none'; base-uri 'self'; frame-ancestors <CSP_FRAME_ANCESTORS>`. *(Di production hosting, set `CSP_FRAME_ANCESTORS='self'` atau `'none'` sesuai kebutuhan embedding; default non-prod mendukung iframe preview).*
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- `Cache-Control: no-store, private` dan `Pragma: no-cache` khusus untuk seluruh `/api/*`.
- **CORS Policy:** Tidak pernah memakai `*`. Origin diizinkan hanya jika persis cocok dengan daftar `ALLOWED_CORS_ORIGINS`.
- **Rate Limiting:** Layer aplikasi menerapkan sliding-window rate limiter pada `/api/auth/login` (12 req/menit/IP+email) & `/api/auth/register` (10 req/menit/IP), diperkuat oleh Edge WAF rate limiting (mis. 60 req/menit/IP untuk `/api/auth/*` dan 300 req/menit/IP untuk `/api/*`).

---

## 7. Environment Variables & Secret Management

Inventaris variabel aktual yang dibaca langsung oleh kode (`server/env.ts`, `server/ai-assistant.ts`, `src/lib/supabase/server.ts`, `src/config/env.ts`):

| Nama Variable | Tujuan | Env | Klasifikasi | Wajib? | Sumber / Cara Mendapatkannya | Risiko Jika Bocor | Jadwal Rotasi |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `NODE_ENV` | Mengatur mode server (`development`/`production`) & CSP script policy | All | Public Config | Ya | Ditetapkan di runtime environment | Rendah | — |
| `PORT` | Port HTTP server (`3000`) | All | Public Config | Ya | Runtime / Container config | Rendah | — |
| `APP_URL` | Base URL aplikasi untuk redirect/referensi | All | Public Config | Disarankan | Domain hosting environment | Rendah | — |
| `ALLOWED_CORS_ORIGINS` | Daftar origin CORS yang diizinkan (dipisah koma) | Stg/Prod | Public Config | Opsional | Konfigurasi domain resmi | Sedang (misconfig CORS) | Saat domain berubah |
| `REQUIRE_SUPABASE_READY` | Memaksa `/api/health/ready` mengembalikan `503` jika Supabase belum terhubung | Prod (`true`) | Public Config | Ya (Prod) | Env runtime | Rendah | — |
| `CSP_FRAME_ANCESTORS` | Membatasi `frame-ancestors` pada header CSP (`'self'` di prod) | All | Public Config | Opsional | Kebijakan keamanan hosting | Sedang (clickjacking) | — |
| `LOG_LEVEL` | Tingkat log terstruktur (`debug`/`info`/`warn`/`error`) | All | Public Config | Opsional | Env runtime (`info` di prod) | Rendah | — |
| `VITE_APP_NAME` | Nama brand di client bundle (`FINOVA`) | All | Public (`VITE_`) | Ya | Build env Vite | Tidak ada | — |
| `VITE_SUPABASE_URL` | URL project Supabase untuk client browser | All | Public (`VITE_`) | Ya (Live) | Supabase Dashboard → API | Rendah (publik) | — |
| `VITE_SUPABASE_ANON_KEY` | Public anon key Supabase untuk client browser | All | Public (`VITE_`) | Ya (Live) | Supabase Dashboard → API | Rendah (dilindungi RLS) | 180 hari / insiden |
| `SUPABASE_URL` | URL Supabase untuk backend Express | All | Server Config | Ya (Live) | Supabase Dashboard → API | Rendah | — |
| `SUPABASE_ANON_KEY` | Anon key untuk membuat client user-scoped JWT | All | Server Config | Ya (Live) | Supabase Dashboard → API | Rendah | 180 hari / insiden |
| `SUPABASE_SERVICE_ROLE_KEY` | **Kunci admin bypass RLS** — hanya untuk job server tepercaya | Stg/Prod | **CRITICAL SECRET** | Ya (Live Ops) | Supabase Dashboard → API (Secret) | **Kritis: bypass seluruh RLS multi-tenant** | **90 hari / segera jika bocor** |
| `SESSION_SECRET` | Kunci HMAC-SHA256 penandatangan cookie sesi & `company_id` *(tidak ditaruh di `.env.example` agar tidak terpakai statis)* | Stg/Prod | **CRITICAL SECRET** | Ya (Prod) | Generate `openssl rand -hex 32` di Secret Manager | **Kritis: pemalsuan cookie sesi & tenant** | **90 hari / insiden** |
| `GEMINI_API_KEY` | Kunci API `@google/genai` di `server/ai-assistant.ts` | Stg/Prod | **SECRET** | Opsional (AI) | Google Cloud / AI Studio Secret Manager | Tinggi: penyalahgunaan kuota/tagihan AI | **90 hari** |
| `METRICS_BEARER_TOKEN` | Token scrape `/api/metrics` bagi sistem monitoring | Stg/Prod | **SECRET** | Opsional | Generate `openssl rand -hex 24` | Sedang: paparan metrik trafik | 90 hari |
| `DATABASE_URL` | String koneksi PostgreSQL langsung untuk CI/CD & runbook migrasi/backup (`psql`/`pg_dump`) | CI/Ops Only | **CRITICAL SECRET** | Ya (Migrasi) | Supabase → Database Connection String (Direct) | **Kritis: akses penuh database** | **90 hari / pergantian DBA** |

**Aturan Wajib Secret Management:**
- Secrets production disimpan **eksklusif** di Google Secret Manager / Cloud Run Secrets & GitHub Environment Secrets (`production` / `staging`).
- **Dilarang keras** memberi prefix `VITE_` pada `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET`, `GEMINI_API_KEY`, atau `DATABASE_URL`.
- Deployment preview / PR **tidak boleh** mewarisi secret `production`.

---

## 8. CI/CD Architecture

Repository mengimplementasikan 3 workflow GitHub Actions di `.github/workflows/`:

1. **Pull Request Gate (`.github/workflows/ci-pr.yml`):**
   - Trigger: `pull_request` ke `main` dan `staging`.
   - Langkah aktual (sesuai `package.json` & `bun.lock`):
     1. `bun install --frozen-lockfile`
     2. `npm run lint` (`tsc --noEmit`)
     3. `npm test` (`vitest run` — unit + integrasi + security audit tests)
     4. `npm run build` (`vite build`)
     5. `bun audit` (pemindaian kerentanan dependensi)
     6. `gitleaks/gitleaks-action@v2` (secret scanning seluruh riwayat commit)
     7. Ephemeral `supabase/postgres:15.6.1.143` service container mengeksekusi `scripts/ops/db-migrate.sh` (`0001..0016.sql`), `0001_reference_data.sql`, `0002_industry_templates.sql`, dan `scripts/ops/db-verify-rls.sh` (`supabase/tests/0001_database_and_rls_tests.sql`).
2. **Staging Deployment (`.github/workflows/deploy-staging.yml`):**
   - Trigger: push ke branch `staging` atau manual `workflow_dispatch`.
   - Menjalankan build artifact `dist/`, mengaplikasikan migrasi + verifikasi RLS ke staging DB (jika `STAGING_DATABASE_URL` dikonfigurasi), memicu webhook deploy staging, dan mengecek `/api/health/live` serta `/api/health/ready`.
3. **Production Release (`.github/workflows/deploy-production.yml`):**
   - Trigger: tag semver `v*.*.*` atau `workflow_dispatch` yang mewajibkan input `release_tag` dan `backup_checkpoint_id`.
   - Wajib melalui GitHub Environment `production` dengan **manual reviewer approval** (minimal 1 Engineering Lead + 1 Product/Ops Owner), mengeksekusi migrasi kompatibel maju, deploy hook, serta validasi post-deploy `/api/health/live` dan `/api/health/ready`.

**Branch Protection Rules (Wajib diaktifkan pemilik repo GitHub):**
- Branch `main` & `staging`: wajib PR, minimal 1 reviewer (2 untuk rilis prod), status checks `quality-and-tests`, `secret-scan`, dan `postgres-migrations-and-rls` wajib hijau, larangan force-push dan bypass admin.

---

## 9. Database Migration Operations

Seluruh perubahan skema database menggunakan file SQL bernomor urut di `supabase/migrations/` (`0001` s.d. `0016`) dan dieksekusi oleh `scripts/ops/db-migrate.sh` yang mencatat checksum SHA-256 ke tabel `public.finova_schema_migrations`.

**Pemisahan Jenis Perubahan:**
- **Schema Migration (`supabase/migrations/*.sql`):** DDL tabel, constraint, view, trigger, function, index, dan RLS policy. Wajib diuji di CI ephemeral Postgres & Staging sebelum Production.
- **Reference Seed (`supabase/seed/0001_reference_data.sql`, `0002_industry_templates.sql`):** Data referensi wajib yang bersifat idempoten (`ON CONFLICT DO NOTHING/UPDATE`). Aman dijalankan di semua environment.
- **Development Seed (`supabase/seed/0003_development_sample.sql`):** **Dilarang keras** dieksekusi di Staging/Production.
- **Data Migration:** Skrip DML terpisah yang bersifat idempoten, dijalankan dalam batch terukur (`COMMIT` per chunk) agar tidak mengunci tabel `transactions` atau `budget_lines` dalam jangka panjang.

**Pola Wajib Expand-and-Contract (Untuk Breaking Schema Change):**
1. **Expand:** Tambah kolom/tabel baru (`NULL` atau ber-default) dan trigger sinkronisasi dual-write jika perlu; deploy migrasi.
2. **Dual-Support App:** Deploy aplikasi versi baru yang membaca/menulis kompatibel dengan skema lama & baru.
3. **Backfill & Validate:** Jalankan backfill data secara batch dan verifikasi checksum/row count.
4. **Switch Reads:** Arahkan aplikasi penuh ke kolom/struktur baru.
5. **Contract:** Hapus kolom/tabel lama pada rilis terpisah setelah jendela aman terlewati (min 1 siklus rilis).

**Aturan Keamanan Migrasi:**
- **Dilarang** mengedit file migrasi yang sudah diterapkan (`db-migrate.sh` akan menggagalkan proses jika terjadi checksum drift).
- **Dilarang** menjalankan `DROP TABLE`, `DROP COLUMN`, atau `TRUNCATE` di production tanpa backup tervalidasi dan persetujuan eksplisit DBA + Release Manager.
- Setiap tabel baru pada migrasi wajib langsung memiliki `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, dan diuji dalam `supabase/tests/0001_database_and_rls_tests.sql`.

---

## 10. Database Performance Strategy

Beban utama FINOVA meliputi agregasi multi-periode (`v_management_pnl`, `v_budget_vs_actual_commitment`), materialized view `mv_monthly_management_summary`, dashboard multi-company, perhitungan rolling forecast, batch import aktual besar, dan pencatatan `audit_logs`.

| Aspek | Strategi Operasional |
| :--- | :--- |
| **Connection Pooling** | Aplikasi Node/Express menggunakan **Supabase Transaction Pooler (Supavisor port `6543`)** untuk request HTTP berkonkurensi tinggi. Migrasi DDL/backup memakai **Direct Connection (`5432`)** secara terbatas. |
| **Query & Index** | Memanfaatkan indeks komposit `0013_indexes.sql` & `0016_analytics_and_intelligence.sql` (selalu diawali `company_id`). Pembuatan indeks baru di tabel besar wajib memakai `CREATE INDEX CONCURRENTLY` (di luar transaksi DDL tunggal) agar tidak memblokir write. |
| **Materialized Views** | `mv_monthly_management_summary` direfresh dengan `REFRESH MATERIALIZED VIEW CONCURRENTLY` secara terjadwal atau dipicu asinkron setelah posting batch aktual / publikasi budget (bukan di dalam transaksi HTTP user). |
| **Klasifikasi Eksekusi Proses** | - **Langsung (Synchronous):** Auth, switching perusahaan, What-If in-memory/snapshot ringan, approval tunggal, lookup KPI dari MV.<br>- **Batch / Background Job:** Import Excel/CSV ribuan baris, refresh MV lintas perusahaan, generasi PDF/XLSX multi-sheet besar, pengiriman webhook `outbox_events`, sinkronisasi data makroekonomi & berita. |
| **Slow Query & Lock Monitoring** | Aktifkan `pg_stat_statements` dan `log_min_duration_statement = 500ms`; batasi `statement_timeout` sesi aplikasi (mis. `15s`) agar query pelaporan tidak memicu antrean koneksi. |
| **Retention & Archival** | `audit_logs`, `approval_actions`, dan `ai_interaction_logs` berstatus immutable (retensi aktif min 1–7 tahun sesuai regulasi korporasi/perpajakan; partisi tahunan disiapkan ketika jumlah baris menembus >10 juta baris). |

---

## 11. Backup Strategy

| Aset | Frekuensi Backup | Retensi | Enkripsi & Penyimpanan |
| :--- | :--- | :--- | :--- |
| **PostgreSQL Production DB** | Snapshot harian otomatis Supabase + Point-in-Time Recovery (PITR WAL kontinyu pada paket Pro+PITR) + `scripts/ops/db-backup.sh` pra-rilis | Daily: 30 hari; Pra-rilis: 90 hari; PITR: 7–14 hari (sesuai tier aktif) | AES-256 at-rest + `openssl aes-256-cbc -pbkdf2` pada dump eksternal + checksum `.sha256` di private encrypted bucket |
| **Uploaded Import & Export Files** | Replikasi lintas-zona object storage + lifecycle versioning | Import source: 1 tahun; Export artifacts: 90 hari | Server-side encryption bucket privat (tidak ada akses publik) |
| **Konfigurasi & Kode** | Setiap commit di GitHub (repo privat terproteksi) | Permanen (Git history) | TLS & akses MFA; **secrets tidak pernah masuk Git** |
| **Migration History** | Tercatat di Git (`supabase/migrations/`) dan tabel `public.finova_schema_migrations` | Permanen | Ikut ter-snapshot bersama DB |

**Target RPO & RTO Awal (Target Operasional Internal — Bukan Jaminan SLA Otomatis Provider):**
- **Target RPO (Recovery Point Objective):** `<= 15 menit` dengan PITR aktif (atau `<= 24 jam` jika masih memakai daily snapshot sebelum PITR diaktifkan — *go-live production wajib mengaktifkan PITR*).
- **Target RTO (Recovery Time Objective):** `<= 2 jam` untuk pemulihan layanan database & redeploy aplikasi.
- **Verifikasi Restore Wajib:** Backup dianggap **TIDAK VALID** sampai skrip `scripts/ops/db-restore-drill.sh` berhasil me-restore ke database drill terisolasi dan memverifikasi 100% tabel `public` memiliki RLS aktif. Drill wajib dilaksanakan minimal **1 kali per bulan** dan sebelum rilis mayor.

---

## 12. Disaster Recovery Plan

Ringkasan 12 skenario pemulihan bencana (prosedur langkah demi langkah tersedia di `docs/devops/runbooks.md` Runbook #6):

| # | Skenario | Deteksi | Severity | Immediate Response & Recovery |
| :--- | :--- | :--- | :--- | :--- |
| 1 | **Database Corruption** | Error checksum/constraint PG, `/api/health/ready` gagal, lonjakan `5xx` | **SEV-1** | Aktifkan mode maintenance edge; hentikan write workers; lakukan PITR ke timestamp sebelum korupsi; verifikasi rekonsiliasi saldo & RLS sebelum buka trafik. |
| 2 | **Accidental Data Deletion** | Laporan user / audit log mutasi tak terduga | **SEV-1 / SEV-2** | Identifikasi waktu tepat via `audit_logs`; restore PITR ke **branch/instance temporary**, ekstrak hanya baris milik tenant terdampak, lalu sinkronkan kembali tanpa memutar mundur tenant lain. |
| 3 | **Failed Migration** | CI/CD exit code != 0 atau error SQL post-deploy | **SEV-1 / SEV-2** | Hentikan rollout aplikasi; jika migrasi gagal sebelum commit transaksi tunggal, perbaiki via *forward-fix*; jika merusak data eksisting, restore snapshot checkpoint pra-rilis. |
| 4 | **Production Deployment Failure** | Smoke test `/api/health/ready` gagal atau error rate >2% dalam 10 menit | **SEV-2** | Segera arahkan traffic Cloud Run / hosting kembali ke revisi container sehat sebelumnya (`Rollback Runbook #2`). |
| 5 | **Supabase Service Disruption** | Status page Supabase gangguan / koneksi timeout menyeluruh | **SEV-1** | Aktifkan halaman status gangguan di Cloudflare; hentikan retry agresif worker agar tidak overload; ikuti status provider; siapkan fallback read-only snapshot jika outage > RTO. |
| 6 | **Hosting Provider Outage** | Cloud Run region gagal health check dari probe eksternal | **SEV-1** | Redeploy container image OCI terverifikasi ke region cadangan (`asia-southeast1`) dan arahkan DNS Cloudflare ke origin sekunder. |
| 7 | **Credential Leakage** | Alert Gitleaks, temuan audit, atau anomali akses `/api/metrics` / AI | **SEV-1** | Cabut & rotasi segera secret terdampak (`SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET`, `GEMINI_API_KEY`) mengikuti `Runbook #8`; invalidasi seluruh sesi aktif; audit log akses. |
| 8 | **Storage Failure** | Gagal baca/tulis bucket upload/export | **SEV-2** | Blokir sementara fitur upload/export di UI/API (`503` terstruktur) tanpa mengganggu modul transaksi inti; sinkronkan ulang dari replika storage. |
| 9 | **Data Import Corruption** | Ketidakcocokan rekonsiliasi total batch impor (`DataQuality`) | **SEV-2** | Isolasi `batch_id` impor bermasalah; jalankan kompensasi/rollback batch spesifik per `company_id`; informasikan Finance Controller tenant terkait. |
| 10 | **Tenant Data Exposure** | Laporan anomali akses, kegagalan tes RLS, atau bukti IDOR | **SEV-1 (Kritis)** | **Segera matikan endpoint terdampak / aktifkan maintenance**, kunci sesi user/tenant, amankan seluruh log & bukti (jangan dihapus), tentukan daftar `company_id` terdampak, lakukan containment & notifikasi hukum/kontrak. |
| 11 | **Region Outage** | Gangguan infrastruktur seluruh AZ/region utama | **SEV-1** | Aktifkan DR failover ke region sekunder menggunakan backup/PITR lintas-region terenkripsi dan update DNS TTL rendah (`60s`). |
| 12 | **Ransomware / Kompromi Akses** | Perubahan hak istimewa tak sah, akses admin luar jam/IP asing | **SEV-1** | Putuskan seluruh kredensial IAM/GitHub/Supabase, bekukan pipeline CI/CD, rotasi seluruh kunci, audit seluruh perubahan skema/member sejak titik kompromi, bangun ulang infrastruktur bersih dari Git + backup bersih. |

---

## 13. Observability Architecture

- **Application Monitoring (`server/observability.ts` + `/api/metrics` + Error Tracker):**
  - Availability (`/api/health/live`, `/api/health/ready` dipantau eksternal tiap 30–60 detik).
  - Request latency (p50, p95, p99), HTTP 4xx/5xx rate, error exceptions, AI service `503` rate.
  - Korelasi penuh setiap request menggunakan `X-Request-Id` dan `X-Correlation-Id`.
- **Database Monitoring (Supabase Observability / Postgres):**
  - Jumlah koneksi aktif vs batas pooler, `pg_stat_statements` slow queries (>500ms), CPU/Memory/IOPS/Disk utilization, lock waits & deadlocks, WAL lag.
- **Business & Financial Operations Monitoring:**
  - Kegagalan import aktual/anggaran, kegagalan approval/SoD block (`SOD_BLOCKED`), antrean `outbox_events` berstatus `DEAD_LETTER`, anomali volume transaksi mendadak, dan ketidakselarasan `reconciliation_proof` (`unreconciled_fact_count > 0`).
- **Security Monitoring:**
  - Lonjakan `401`/`403`/`429` (`auth_failures_count`, `rate_limit_hits_count`), perubahan role admin/keanggotaan perusahaan, percobaan CSRF origin mismatch, dan query akses lintas tenant.
- **Aturan Privasi Log:** Fungsi `redactSensitiveData()` secara otomatis mengganti field sensitif (`password`, `secret`, `token`, `key`, `authorization`, `cookie`, `amount*`, `salary`, `payroll`, `revenue`, `budget`, `actual`, `commitment`) menjadi `[REDACTED]` sebelum ditulis ke stdout/log sink.

---

## 14. Alerting Strategy

| Metrik / Kondisi | Threshold Warning | Threshold Critical (Page On-Call) | Saluran Notifikasi | Eskalasi |
| :--- | :--- | :--- | :--- | :--- |
| `/api/health/ready` gagal | 1 probe gagal | 2 probe berurutan gagal (>= 1 menit) | PagerDuty / Opsgenie + Slack `#finova-ops-alerts` | SRE → Infra Lead (10 mnt) → CTO |
| Error Rate HTTP 5xx | > 1% selama 5 menit | > 3% selama 3 menit | Slack `#finova-ops-alerts` + Pager | Backend Lead → SRE |
| Latensi API p95 (`/api/analytics/overview`) | > 500 ms (10 mnt) | > 1500 ms (5 mnt) | Slack `#finova-ops-alerts` | DBA + Backend Lead |
| DB Connections / Pool Utilization | > 75% | > 90% | Slack `#finova-db-alerts` + Pager | DBA → SRE |
| Failed Logins / Rate Limit `429` Spike | > 30 hits / 5 menit | > 100 hits / 5 menit | Slack `#finova-sec-alerts` | Security Engineer |
| Outbox Events `DEAD_LETTER` atau `unreconciled_fact_count > 0` | >= 1 event | >= 5 events / gagal rekonsiliasi | Slack `#finova-finance-ops` | Release / Finance Ops Lead |
| Cross-Tenant Access Anomaly / RLS Failure | **Langsung Critical** | >= 1 kejadian terverifikasi | Pager + `#finova-sec-alerts` + Email CISO/Owner | **Immediate SEV-1 Escalation** |

---

## 15. Incident Response

- **SEV-1 (Kritis):** Kebocoran data, paparan lintas tenant, korupsi database, atau down total layanan produksi. Respons awal `<= 15 menit`, update status tiap `30 menit`. Owner: Incident Commander (Production Ops Lead) + Security Lead.
- **SEV-2 (Tinggi):** Gangguan besar fitur keuangan utama (gagal approval, gagal ekspor/impor, error 5xx parsial >3%) tanpa paparan data. Respons `<= 30 menit`, update tiap `1 jam`.
- **SEV-3 (Sedang):** Gangguan fitur sekunder (mis. AI Assistant unavailable karena kuota eksternal) dengan workaround manual. Respons `<= 4 jam kerja`.
- **SEV-4 (Rendah):** Masalah UI minor tanpa dampak integritas angka/keamanan. Ditangani pada sprint berikutnya.

**Protokol Khusus Cross-Tenant Data Exposure (Wajib):**
1. **Containment instan:** Blokir endpoint atau rute terkait di WAF / cabut sesi terdampak.
2. **Preservasi bukti:** Jangan me-restart atau menghapus log audit/akses/database snapshot saat investigasi forensik berjalan.
3. **Scope identification:** Pastikan `company_id`, akun pengguna, dan baris tabel apa saja yang terekspos melalui korelasi `request_id` dan log PostgreSQL.
4. **Kepatuhan & Notifikasi:** Evaluasi kewajiban pelaporan insiden perlindungan data pribadi (UU PDP Indonesia / kontrak enterprise) bersama pimpinan & legal sebelum mengeluarkan pernyataan resmi.
5. **Postmortem Blameless:** Wajib terbit maksimal 48 jam setelah penutupan insiden disertai perbaikan kode & regression test permanen.

---

## 16. Security Operations

Checklist kontrol keamanan operasional berkelanjutan:
- [ ] MFA perangkat keras / TOTP wajib bagi seluruh akun GitHub, Cloud Console, Supabase Dashboard, DNS Cloudflare, dan role `APPROVER`/`CFO`/`COMPANY_OWNER` di produksi.
- [ ] Review akses produksi dan anggota organisasi Supabase/GitHub/Cloud setiap **90 hari**.
- [ ] Rotasi berkala `SESSION_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, dan `METRICS_BEARER_TOKEN` setiap **90 hari**.
- [ ] Pemindaian dependensi otomatis (`bun audit` + Dependabot/Renovate) pada setiap PR dan mingguan.
- [ ] Pengujian regresi RLS PostgreSQL (`scripts/ops/db-verify-rls.sh`) wajib lulus di setiap perubahan skema.
- [ ] Backup database dienkripsi dan kunci dekripsi dipisah dari media penyimpanan backup.
- [ ] Peninjauan audit log (`audit_logs`, `security_events`) dan proteksi anti-tampering (`REVOKE UPDATE, DELETE`).
- [ ] Penanganan file upload dibatasi ekstensi, ukuran, dan validasi tipe MIME di server sebelum diproses.

---

## 17. File Storage Operations

Untuk fitur upload aktual Excel/CSV & ekspor PDF/Excel yang dijadwalkan aktif penuh pada sprint operasional berikutnya:
- **Isolasi Bucket:** Seluruh bucket **wajib PRIVATE** (`public = false`). Struktur kunci objek diawali `<company_id>/...` dan dilindungi Supabase Storage RLS policy berbasis keanggotaan `company_id`.
- **Signed URL Policy:** Download ekspor hanya melalui **Signed URL berumur pendek (maks 5 menit)** yang diterbitkan server setelah memverifikasi izin `report.export` / `actual.read`.
- **Validasi Upload:**
  - Tipe diizinkan: `.xlsx`, `.xls`, `.csv`, `.pdf` (lampiran).
  - Validasi *magic bytes* / MIME server-side (bukan sekadar ekstensi file nama).
  - Batas ukuran maksimum: `15 MiB` (sesuai `supabase/config.toml` `[storage] file_size_limit = "15MiB"`).
  - Pemindaian malware (ClamAV / cloud scanner) sebelum worker parsing mengekstrak workbook.
- **Cleanup:** File sementara hasil ekspor/parsing dibersihkan maksimal 24 jam setelah job selesai melalui lifecycle policy bucket.

---

## 18. Background Job Operations

| Job / Proses | Trigger | Queue / Scheduler | Retry Policy | Timeout | Idempotency & Anti-Duplikasi | Dead-Letter & Monitoring |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Actual Excel/CSV Import** | Upload user + konfirmasi validasi | Async job worker (`transaction_import_batches`) | Maks 3x backoff | 5 menit | `idempotency_key` per batch + hash file; blokir posting ulang batch berstatus `POSTED` | Status `FAILED` + laporan baris error per `batch_id` |
| **MV Refresh (`mv_monthly_management_summary`)** | Post import / Publish budget / Cron 15 mnt | PostgreSQL `pg_cron` / Worker | 3x | 2 menit | `REFRESH MATERIALIZED VIEW CONCURRENTLY` (non-blocking) | Log durasi & kegagalan ke monitor DB |
| **Outbound Webhooks (`outbox_events`)** | Event domain (`budget.published`, `risk.alert.created`) | Transactional Outbox Poller (`0015`) | Exponential backoff maks 5x | 15 detik/call | Header `X-Finova-Delivery-Id` + `outbox_event_id` unik | Status berubah ke `DEAD_LETTER` (`0015`) + alert Slack |
| **PDF / Excel Multi-Sheet Export** | Permintaan user (`report.export`) | Worker antrean | 2x | 2 menit | Key cache berdasarkan `(company_id, filter_hash, data_version)` | Status gagal dengan pesan aman ke user |
| **Rolling Forecast & Scenario Batch** | Trigger manual / jadwal penutupan bulan | Worker analitik | 3x | 3 menit | Kunci komposit `(company_id, forecast_run_id)` | Notifikasi ke pemilik anggaran |
| **Macro Economic & News Sync** | Cron harian/mingguan (`06:00 WIB`) | Cloud Scheduler → Endpoint internal terproteksi | 3x backoff | 60 detik | Upsert berdasarkan `(indicator_code, observation_date, source)` | Alert jika sinkronisasi sumber resmi gagal > 2 hari |

---

## 19. Release Management

- **SemVer Versioning:** `MAJOR.MINOR.PATCH` (`v1.0.0`, `v1.1.0`, `v1.1.1-hotfix.1`).
- **Siklus Rilis Standar:** Feature Branch → PR (CI Pass) → Merge `staging` → Automated Staging Deploy + Smoke/E2E → Create Tag `vX.Y.Z` → Backup Checkpoint → GitHub `production` Manual Approval → Deploy Production → Post-Deploy Verification (`15 menit` observasi).
- **Hotfix & Emergency Release:** Branch `hotfix/*` dari tag production aktif → PR dipercepat dengan tes regresi → Staging singkat atau verifikasi container terisolasi → Approval ganda (Engineering Lead + Production Ops Lead).
- **Kriteria Rollback Otomatis/Manual:**
  1. `/api/health/ready` gagal dalam 3 menit setelah rollout.
  2. Error HTTP `5xx` melebihi `2%` atau kegagalan autentikasi sistemik.
  3. Terdeteksi anomali data keuangan atau dugaan pelanggaran isolasi tenant.
  *Catatan kritis:* Rollback container aplikasi **tidak otomatis membatalkan migrasi SQL**; karena itu setiap rilis wajib menggunakan migrasi forward-compatible (*expand-and-contract*).

---

## 20. Cost Management

Estimasi driver biaya operasional (bukan daftar harga resmi; angka riil harus dikonfirmasi pada pricing calculator resmi provider sebelum pengadaan):

| Komponen Biaya | **Development** | **MVP Production** (1–10 tenant) | **Growth** (10–100 tenant) | **Enterprise Scale** (100+ tenant) |
| :--- | :--- | :--- | :--- | :--- |
| **Compute Hosting (Cloud Run)** | Free / minimal (scale-to-zero) | `min-instances=1` (1–2 vCPU, 1 GiB RAM) | `min-instances=2..4` + worker terpisah | Multi-region auto-scale + worker pool terdedikasi |
| **Database (Supabase PostgreSQL)** | Free tier / lokal Docker | Pro Plan + PITR Add-on (wajib untuk RPO finansial) | Pro/Team Plan + Compute Upgrade (Medium/Large) | Dedicated Compute + Read Replica untuk reporting berat |
| **Storage & Bandwidth** | Minimal | < 50 GB | 50–500 GB + retensi arsip audit | > 500 GB + lifecycle archival dingin |
| **DNS, WAF & CDN (Cloudflare)** | Free | Pro Plan (WAF managed rules) | Pro / Business | Business / Enterprise (SLA & custom WAF rules) |
| **Observability & Error Tracking** | Console lokal | Tier dasar Sentry / Cloud Logging | Retensi log 90 hari + alerting Pager | SIEM / Long-term immutable audit archive |
| **Email Transaksional & Gemini AI** | Sandbox / kuota dev | Pay-as-you-go berbasis jumlah user & query AI | Budget cap & rate limit AI per perusahaan | Enterprise quota & cost allocation per tenant |

**Pengendalian Biaya & Upgrade Trigger:**
- Tetapkan **billing alert** di GCP/Supabase/AI Studio pada ambang `50%`, `80%`, dan `100%` anggaran bulanan.
- Rate limit & audit kuota AI per `company_id` mencegah satu tenant menghabiskan kuota `GEMINI_API_KEY`.
- **Upgrade Trigger:** CPU DB rata-rata > 65% selama 1 jam puncak, pool koneksi > 75%, atau waktu refresh MV melebihi 30 detik.

---

## 21. Production Readiness Checklist

Status wajib diisi jujur sesuai bukti yang benar-benar telah dijalankan saat ini:

| Domain | Item Pemeriksaan | Status | Bukti / Catatan Audit |
| :--- | :--- | :--- | :--- |
| **Infrastructure** | Dockerfile multi-stage non-root & skrip start port 3000 siap | **Passed** | `Dockerfile`, `.dockerignore`, `package.json` terverifikasi |
| **Infrastructure** | Hosting production (Cloud Run/ECS) & Supabase Prod ter-provision | **Not Started** | Menunggu akun & otorisasi pemilik produk |
| **DNS & TLS** | Domain production, Cloudflare DNS & TLS Full Strict terkonfigurasi | **Not Started** | Menunggu kepemilikan domain & setup Cloudflare |
| **Security Headers** | CSP, HSTS kondisional HTTPS, `nosniff`, `Permissions-Policy`, `no-store` API | **Passed** | Teruji otomatis di `tests/integration/devops-readiness.test.ts` |
| **CORS Policy** | Strict `ALLOWED_CORS_ORIGINS` (tanpa wildcard `*`) | **Passed** | Teruji otomatis di `devops-readiness.test.ts` |
| **Env & Secrets** | `.env.example` aman tanpa secret nyata; `SESSION_SECRET` production di Secret Manager | **In Progress** | Template `.env.example` selesai; Secret Manager prod belum diisi |
| **Auth & RBAC** | Hash `scrypt`, HMAC cookie, CSRF origin, 28 izin & anti eskalasi owner | **Passed** | Teruji otomatis (`auth-and-tenant-isolation`, `qa-security-audit`) |
| **Database Migration** | Skrip terurut `0001..0016` + pelacakan checksum `db-migrate.sh` siap | **In Progress** | File SQL & skrip siap; **belum dieksekusi di DB staging/prod live** |
| **RLS Live Test** | Uji isolasi RLS langsung pada PostgreSQL live (`0001_database_and_rls_tests.sql`) | **Blocked** | Menunggu `DATABASE_URL` Staging/CI Postgres live |
| **CI/CD Pipeline** | Workflow PR, Staging & Production ber-approval tersedia di `.github/workflows/` | **Passed (Config)** | File workflow siap; butuh aktifasi secrets di repository GitHub |
| **Health & Metrics** | `/api/health`, `/api/health/live`, `/api/health/ready`, `/api/metrics` terproteksi | **Passed** | Teruji otomatis di `devops-readiness.test.ts` |
| **Log Redaction** | Redaksi kredensial & angka sensitif di `server/observability.ts` | **Passed** | Teruji otomatis di `devops-readiness.test.ts` |
| **Observability Sink** | Integrasi log eksternal, APM, & alerting pager aktif | **Not Started** | Menunggu provisioning Cloud Logging / Sentry / PagerDuty |
| **Backup & Restore** | Skrip backup terenkripsi & drill restore non-prod (`db-backup.sh`, `db-restore-drill.sh`) | **In Progress** | Skrip tersedia; **restore drill pada DB live belum pernah dijalankan** |
| **Core Modules (8.2–8.7)** | Modul Budget Lifecycle, Actual Import, Commitment Workflow, PDF/XLSX Export | **Failed (Blocker Tahap 10)** | Masih berstatus `ModuleGatePage` per laporan Tahap 10 |
| **E2E & Load Test** | Pengujian browser Playwright & uji beban k6 terhadap DB Staging | **Not Started** | Belum dijalankan |
| **Runbooks & Policy** | 12 Runbook operasional lengkap tersedia & terdokumentasi | **Passed** | Tersedia di `docs/devops/runbooks.md` |
| **Release Approval** | Persetujuan go-live resmi dari Product Owner, Security & Ops Lead | **Blocked** | Menunggu penutupan blocker Tahap 10 & checklist staging |

---

## 22. Operational Runbooks

Seluruh **12 Runbook Operasional** lengkap (masing-masing memuat *Tujuan, Prasyarat, Penanggung Jawab, Langkah Eksekusi, Validasi Hasil, Failure Handling, dan Escalation*) tersimpan pada dokumen pendamping:
👉 **`docs/devops/runbooks.md`**
1. Deployment Runbook
2. Rollback Runbook
3. Database Migration Runbook
4. Backup Runbook
5. Restore Runbook
6. Disaster Recovery Runbook (mencakup seluruh 12 skenario bencana)
7. Incident Response Runbook (SEV-1 s.d. SEV-4 + Cross-Tenant Exposure Protocol)
8. Secret Rotation Runbook
9. Production Access Policy
10. Monitoring & Alerting Guide
11. Release Management Guide
12. Environment Configuration Guide

---

## 23. Implementation Changes

Perubahan teknis nyata yang telah diimplementasikan dan diverifikasi pada repository pada Tahap 11:
- **`server/env.ts`:** Penambahan konfigurasi environment operasional (`APP_URL`, `ALLOWED_CORS_ORIGINS`, `REQUIRE_SUPABASE_READY`, `LOG_LEVEL`, `METRICS_BEARER_TOKEN`, `CSP_FRAME_ANCESTORS`, `serviceVersion`, `hasExplicitSessionSecret`, `geminiConfigured`).
- **`server/observability.ts`:** Implementasi `redactSensitiveData()`, `logStructuredEvent()`, dan `opsMetrics` (`total_requests`, `status_4xx_count`, `status_5xx_count`, `auth_failures_count`, `rate_limit_hits_count`, `avg_latency_ms`).
- **`server/app.ts`:** Penambahan middleware security headers (CSP, `X-Content-Type-Options`, `Permissions-Policy`, HSTS kondisional HTTPS), strict CORS allowlist tanpa wildcard, endpoint `/api/health/live`, `/api/health/ready`, `/api/metrics` terproteksi (`crypto.timingSafeEqual` / RBAC `audit.read`), serta pencatatan telemetri request yang aman.
- **`.env.example`:** Pembaruan template konfigurasi environment aman sesuai variabel aktual codebase.
- **`Dockerfile` & `.dockerignore`:** Definisi build container produksi multi-stage non-root Node 22 Alpine dengan `HEALTHCHECK`.
- **`.github/workflows/ci-pr.yml`, `deploy-staging.yml`, `deploy-production.yml`:** Pipeline CI/CD lengkap mencakup lint, Vitest, Vite build, `bun audit`, Gitleaks, verifikasi migrasi + RLS PostgreSQL pada service container, serta gate approval rilis produksi.
- **`scripts/ops/db-migrate.sh`, `db-verify-rls.sh`, `db-backup.sh`, `db-restore-drill.sh`:** Skrip otomasi migrasi ber-checksum SHA-256, eksekusi tes RLS SQL, backup terenkripsi AES-256, dan restore drill dengan pengaman anti-produksi.
- **`tests/integration/devops-readiness.test.ts`:** Suite uji otomatis untuk memverifikasi probe kesehatan, gating `503 NOT_READY`, header keamanan, CORS allowlist, proteksi `/api/metrics`, dan redaksi log sensitif.
- **`docs/devops/tahap-11-devops-production-operations.md` & `docs/devops/runbooks.md`:** Cetak biru operasi produksi dan 12 runbook lengkap.

---

## 24. Risks & Mitigations

| ID Risiko | Deskripsi Risiko | Dampak | Mitigasi |
| :--- | :--- | :--- | :--- |
| `OPS-RISK-01` | Migrasi `0001..0016.sql` & suite RLS `0001_database_and_rls_tests.sql` belum pernah dieksekusi di PostgreSQL/Supabase live. | Kritis | Jalankan pipeline `ci-pr.yml` di GitHub Actions & terapkan ke Supabase Staging sebelum mengaktifkan mode produksi. |
| `OPS-RISK-02` | Penyimpangan arsitektur antara blueprint awal (Next.js App Router) dan implementasi aktual (Express + Vite SPA). | Sedang | Putuskan secara formal apakah runtime produksi mempertahankan arsitektur container Express + Vite SPA (`Dockerfile`) atau akan dimigrasi ke Next.js sebelum skala enterprise. |
| `OPS-RISK-03` | Backup tanpa PITR atau tanpa bukti restore drill dapat menyebabkan kehilangan data transaksi keuangan > 1 jam. | Kritis | Wajibkan paket Supabase dengan PITR aktif dan jalankan `scripts/ops/db-restore-drill.sh` bulanan. |
| `OPS-RISK-04` | `opsMetrics` & rate limiter saat ini bersifat in-memory per instance container. | Sedang | Di multi-instance Cloud Run, tambahkan rate limiting pada Cloudflare WAF dan ekspor metrik ke Cloud Monitoring / Redis terpusat pada tahap skala lanjut. |
| `OPS-RISK-05` | `SESSION_SECRET` memiliki fallback ephemeral di memori jika env belum disetel; jika multi-instance berjalan tanpa secret eksplisit, sesi cookie akan gagal diverifikasi antar container. | Tinggi | Set `SESSION_SECRET` eksplisit di Secret Manager dan jadikan `checks.session_secret_explicit === true` sebagai syarat wajib pre-flight produksi. |

---

## 25. Outstanding Decisions

Keputusan berikut memerlukan persetujuan eksplisit **Pemilik Produk / CTO / Architecture Board** sebelum masuk ke deployment staging/production:
1. **Konfirmasi Target Compute Runtime:** Mengesahkan **Google Cloud Run + Cloudflare + Supabase Managed** (menggunakan `Dockerfile` Express + Vite SPA saat ini) atau meminta migrasi ke AWS ECS / Next.js.
2. **Pemilihan Region Data Residency:** Menetapkan apakah seluruh database & compute berada di **Singapore (`ap-southeast-1`)** atau **Jakarta (`asia-southeast2`)** sesuai persyaratan kepatuhan pelanggan.
3. **Alokasi Anggaran Tier Supabase PITR & Cloud WAF:** Persetujuan aktivasi add-on PITR Supabase dan paket WAF berbayar sebelum menerima data pelanggan nyata.
4. **Prioritas Penutupan Modul Blocker Tahap 10:** Penjadwalan sprint implementasi modul Fase 8.2–8.7 (Budget Lifecycle, Actual Excel Import, Commitment Workflow, PDF/XLSX Export) sebelum membuka akses produksi kepada tenant eksternal.

---

## 26. Definition of Done

| Kriteria DoD Tahap 11 | Status | Bukti |
| :--- | :--- | :--- |
| 1. Production architecture terdokumentasi | **Terpenuhi** | Bagian 3 & 4 dokumen ini |
| 2. Environment strategy ditetapkan | **Terpenuhi** | Bagian 5 & `.env.example` |
| 3. Secret management dirancang | **Terpenuhi** | Bagian 7 & `server/env.ts` |
| 4. CI/CD pipeline tersedia & terdokumentasi | **Terpenuhi** | Bagian 8 & `.github/workflows/*.yml` |
| 5. Database migration process terdokumentasi | **Terpenuhi** | Bagian 9 & `scripts/ops/db-migrate.sh` |
| 6. Backup & restore process tersedia | **Terpenuhi** | Bagian 11, `db-backup.sh`, `db-restore-drill.sh` |
| 7. Disaster recovery plan tersedia | **Terpenuhi** | Bagian 12 & `docs/devops/runbooks.md` (#6) |
| 8. Monitoring & alerting dirancang | **Terpenuhi** | Bagian 13–14, `server/observability.ts`, `/api/health/*`, `/api/metrics` |
| 9. Incident response runbook tersedia | **Terpenuhi** | Bagian 15 & `docs/devops/runbooks.md` (#7) |
| 10. Production readiness checklist dapat diaudit | **Terpenuhi** | Bagian 21 (berstatus jujur berbasis bukti) |
| 11. Seluruh risiko kritis memiliki mitigasi | **Terpenuhi** | Bagian 24 (`OPS-RISK-01` s.d. `05`) |
| 12. Tidak ada klaim deployment atau pengujian tanpa bukti | **Terpenuhi** | Secara eksplisit menyatakan `NOT READY FOR PRODUCTION LAUNCH` hingga bukti DB live & modul 8.2–8.7 terpenuhi |

---

## 27. Input untuk Tahap 12

*(Catatan: Sesuai instruksi Tahap 11, pengerjaan **tidak dilanjutkan ke Tahap 12** sebelum Tahap 11 selesai ditinjau dan disetujui).*  
Ringkasan input yang dipersiapkan apabila Tahap 11 disetujui untuk berlanjut ke Tahap 12 (Launch Execution, Live Verification, Post-Launch Handover / Remaining Functional Sprints):
1. Aktivasi akun & secrets nyata untuk **Staging** dan **Production** (Supabase Project, Cloudflare DNS/WAF, Google Cloud Run, Secret Manager, dan GitHub Environment Protection).
2. Eksekusi langsung `ci-pr.yml` & `deploy-staging.yml` untuk membuktikan `0001..0016.sql` dan `0001_database_and_rls_tests.sql` lulus di PostgreSQL live.
3. Eksekusi drill `db-restore-drill.sh` pertama di Staging dan pencatatan waktu pemulihan aktual (RTO riil).
4. Penyelesaian modul operasional Fase 8.2–8.7 & 8.14 yang tercatat sebagai blocker pada Tahap 10 sebelum pembukaan akses produksi penuh.
