# FINOVA — Operational Runbooks (Tahap 11)

Dokumen ini berisi **12 Runbook Operasional Resmi** FINOVA sesuai Bagian 21 Master Prompter 11. Setiap runbook dapat langsung dijalankan oleh tim engineering/SRE tanpa ketergantungan pada pengetahuan tersirat (*tribal knowledge*).

---

## Runbook 1: Deployment Runbook

- **Tujuan:** Mendeploy rilis aplikasi FINOVA ke lingkungan Staging atau Production secara terukur, berulang, dan aman.
- **Prasyarat:**
  - PR telah lolos seluruh check `.github/workflows/ci-pr.yml` (`npm run lint`, `npm test`, `npm run build`, `bun audit`, Gitleaks, Postgres RLS check).
  - Untuk Production: `backup_checkpoint_id` telah dibuat dan diverifikasi (Runbook 4), serta disetujui minimal 1 Engineering Lead dan 1 Ops/Product Owner di GitHub Environment `production`.
  - `REQUIRE_SUPABASE_READY=true` dan `SESSION_SECRET` eksplisit sudah terpasang di Secret Manager.
- **Penanggung Jawab:** Release Manager & DevOps Engineer.
- **Langkah Eksekusi:**
  1. Pastikan target tag semver dibuat dari commit teruji di branch rilis: `git tag -a vX.Y.Z -m "Release vX.Y.Z" && git push origin vX.Y.Z`.
  2. Pantau job `pre-release-gates` di `.github/workflows/deploy-production.yml` (atau `deploy-staging.yml` untuk staging).
  3. Setelah checkpoint backup pra-rilis tervalidasi, berikan persetujuan manual pada GitHub Environment `production`.
  4. Pastikan migrasi forward-compatible selesai terlebih dahulu (`scripts/ops/db-migrate.sh`) sebelum traffic dialihkan ke revisi container baru.
  5. Amati pengalihan traffic container baru (canary/rolling Cloud Run revision).
- **Validasi Hasil:**
  - `curl -fsSL https://<target-domain>/api/health/live` mengembalikan `200` (`status: "LIVE"`).
  - `curl -fsSL https://<target-domain>/api/health/ready` mengembalikan `200` (`status: "READY"`, `supabase_configured: true`, `session_secret_explicit: true`).
  - Cek rasio `5xx` dan latensi p95 selama 15 menit pasca-rilis tetap normal.
- **Failure Handling:** Jika `/api/health/ready` mengembalikan `503` atau error `5xx > 2%`, segera jalankan **Runbook 2 (Rollback Runbook)**.
- **Escalation:** On-Call SRE → Release Manager → CTO.

---

## Runbook 2: Rollback Runbook

- **Tujuan:** Mengembalikan layanan aplikasi FINOVA ke revisi stabil sebelumnya dengan cepat saat deployment baru mengalami kegagalan.
- **Prasyarat:** Akses ke Cloud Run / Hosting Console & riwayat revisi image sebelumnya.
- **Penanggung Jawab:** On-Call SRE & Release Manager.
- **Langkah Eksekusi:**
  1. Umumkan status rollback di `#finova-ops-alerts` beserta tag rilis bermasalah.
  2. Pada Cloud Run / container orchestrator, arahkan **100% traffic** kembali ke `revision` stabil terakhir yang terbukti sehat (*N-1*).
  3. *Peringatan Kritis:* **JANGAN** menjalankan rollback SQL destruktif otomatis (`DROP TABLE`/`DROP COLUMN`). Jika rilis sempat menyertakan migrasi skema *expand-and-contract*, revisi aplikasi lama tetap aman berjalan di atas kolom/tabel baru.
  4. Jika terjadi kerusakan data akibat bug aplikasi pada rilis gagal, jalankan prosedur isolasi/pemulihan data pada **Runbook 5** atau **Runbook 6**.
- **Validasi Hasil:**
  - `/api/health/ready` kembali `200`, error `5xx` turun di bawah `0.5%`, dan login serta dashboard utama (`GET /api/analytics/overview`) berjalan normal.
- **Failure Handling:** Jika revisi *N-1* juga gagal karena perubahan data incompatible, aktifkan halaman maintenance Cloudflare dan eskalasi sebagai insiden **SEV-1** (Runbook 7).
- **Escalation:** On-Call SRE → Backend Lead → Production Operations Lead.

---

## Runbook 3: Database Migration Runbook

- **Tujuan:** Mengeksekusi file migrasi SQL (`supabase/migrations/*.sql`) ke database Staging atau Production secara terurut dan tanpa merusak integritas multi-tenant.
- **Prasyarat:**
  - File migrasi baru telah lolos uji CI container Postgres (`scripts/ops/db-migrate.sh` + `scripts/ops/db-verify-rls.sh`) dan review DBA.
  - Tidak mengandung operasi destruktif tanpa jadwal *contract* terpisah.
  - Backup pra-migrasi terbaru telah tercatat (Runbook 4).
- **Penanggung Jawab:** Database Administrator (DBA) & Backend Lead.
- **Langkah Eksekusi:**
  1. Uji migrasi terlebih dahulu di **Staging** dengan `DATABASE_URL="$STAGING_DATABASE_URL" bash scripts/ops/db-migrate.sh`.
  2. Jalankan verifikasi RLS & presisi: `DATABASE_URL="$STAGING_DATABASE_URL" bash scripts/ops/db-verify-rls.sh`.
  3. Di jendela pemeliharaan/rilis yang disetujui, jalankan migrasi ke Production menggunakan Direct Connection (`5432`, bukan transaction pooler) dengan `statement_timeout` & `lock_timeout` aman.
- **Validasi Hasil:**
  - Query `SELECT filename, applied_at FROM public.finova_schema_migrations ORDER BY filename DESC LIMIT 5;` menampilkan file migrasi terbaru.
  - Query `SELECT COUNT(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity = FALSE;` mengembalikan `0`.
- **Failure Handling:** Karena `psql -v ON_ERROR_STOP=1` berhenti segera pada error pertama, identifikasi baris SQL yang gagal, perbaiki melalui **forward-fix** file migrasi baru atau perbaiki kondisi lock sebelum mencoba ulang. Jangan pernah memodifikasi checksum file migrasi yang sudah berhasil tercatat.
- **Escalation:** DBA → Backend Lead → Infrastructure Architect.

---

## Runbook 4: Backup Runbook

- **Tujuan:** Menghasilkan snapshot cadangan terenkripsi database FINOVA sebelum rilis produksi atau jadwal rutin serta mencatat checksum integritasnya.
- **Prasyarat:** Akses `DATABASE_URL` read/dump, `pg_dump`, `openssl`, `sha256sum`, dan `BACKUP_PASSPHRASE` dari Secret Manager.
- **Penanggung Jawab:** Backup & DR Specialist / DBA.
- **Langkah Eksekusi:**
  1. Verifikasi status backup otomatis & PITR di Dashboard Supabase Project Production dalam keadaan `Healthy`.
  2. Untuk checkpoint pra-rilis manual, eksekusi di runner aman:
     ```bash
     DATABASE_URL="$PROD_DIRECT_DATABASE_URL" \
     BACKUP_DIR="/secure/backups" \
     BACKUP_PASSPHRASE="$BACKUP_PASSPHRASE" \
     bash scripts/ops/db-backup.sh
     ```
  3. Unggah file `.dump.enc` dan `.dump.enc.sha256` ke private encrypted backup bucket (bukan server aplikasi) dengan Object Lock / Versioning aktif.
  4. Catat ID checkpoint & checksum sebagai input `backup_checkpoint_id` pada workflow rilis produksi.
- **Validasi Hasil:** File `.dump.enc` berukuran > 0 byte, verifikasi `sha256sum -c` sukses, dan tidak ada file dump tidak terenkripsi tersisa di disk runner.
- **Failure Handling:** Jika `pg_dump` gagal karena koneksi/lock timeout, tunda rilis produksi, periksa beban query aktif, dan ulangi di luar jam puncak.
- **Escalation:** DBA → Production Operations Lead.

---

## Runbook 5: Restore Runbook

- **Tujuan:** Memulihkan backup terenkripsi ke database terisolasi (drill bulanan) atau lingkungan pemulihan resmi dan membuktikan data serta kebijakan RLS utuh.
- **Prasyarat:** File backup `.dump.enc`, `.sha256`, `BACKUP_PASSPHRASE`, dan database target kosong terisolasi (`RESTORE_TARGET_DATABASE_URL`).
- **Penanggung Jawab:** Backup & DR Specialist & QA/Security Engineer.
- **Langkah Eksekusi:**
  1. Pastikan `RESTORE_TARGET_DATABASE_URL` **bukan** database produksi aktif (skrip dilengkapi guard otomatis penolak kata `'prod'`).
  2. Eksekusi skrip verifikasi restore:
     ```bash
     RESTORE_TARGET_DATABASE_URL="$DRILL_DATABASE_URL" \
     BACKUP_FILE="/secure/backups/finova_YYYYMMDDTHHMMSSZ.dump.enc" \
     BACKUP_PASSPHRASE="$BACKUP_PASSPHRASE" \
     bash scripts/ops/db-restore-drill.sh
     ```
  3. Setelah `pg_restore` selesai, jalankan `DATABASE_URL="$DRILL_DATABASE_URL" bash scripts/ops/db-verify-rls.sh` untuk memverifikasi isolasi antar-tenant tetap utuh.
- **Validasi Hasil:** Skrip menampilkan `RESTORE DRILL PASSED: 100% RLS verified` dan seluruh row count tabel inti (`companies`, `budget_versions`, `transactions`, `audit_logs`) sesuai snapshot sumber. Catat durasi mulai hingga selesai sebagai bukti pencapaian RTO.
- **Failure Handling:** Jika checksum gagal atau `pg_restore` error, tandai arsip backup korup, ambil snapshot tanggal *N-1* / PITR, dan investigasi kegagalan job backup terakhir.
- **Escalation:** Backup Specialist → DBA → SRE Lead.

---

## Runbook 6: Disaster Recovery Runbook (12 Skenario)

- **Tujuan:** Memberikan prosedur terstandar bagi 12 skenario bencana infrastruktur, database, penyimpanan, dan keamanan.
- **Prasyarat:** Akses admin darurat (break-glass MFA), akses Cloudflare WAF, Console Cloud Hosting, dan Supabase Organization Owner.
- **Penanggung Jawab:** Incident Commander (Production Ops Lead) + DBA + Security Lead.
- **Langkah Eksekusi per Skenario:**
  1. **Database Corruption:** Aktifkan maintenance Cloudflare (`503` terkelola) → hentikan worker → pilih timestamp bersih terakhir di Supabase PITR → restore ke instance pemulihan → verifikasi `0001_database_and_rls_tests.sql` & rekonsiliasi angka keuangan → alihkan koneksi aplikasi.
  2. **Accidental Data Deletion:** Cek `audit_logs` untuk timestamp penghapusan → pulihkan PITR ke *project/branch sementara* → ekspor hanya record `company_id` terdampak → impor ulang secara idempoten ke DB utama tanpa mengganggu tenant lain.
  3. **Failed Migration:** Jangan paksakan trafik masuk → identifikasi statement gagal → jika transaksi DDL sudah rollback otomatis, perbaiki skrip via forward-fix; jika terlanjur merusak skema, hentikan app & pulihkan checkpoint backup pra-migrasi (Runbook 4/5).
  4. **Production Deployment Failure:** Jalankan Runbook 2 (arahkan 100% traffic Cloud Run ke revisi sebelumnya).
  5. **Supabase Service Disruption:** Verifikasi di `status.supabase.com` → aktifkan banner status gangguan → hentikan antrean retry agresif worker → ikuti pemulihan provider → jalankan rekonsiliasi `outbox_events` saat pulih.
  6. **Hosting Provider Outage:** Build/ambil container image OCI terverifikasi → deploy ke region sekunder (`asia-southeast1`) → arahkan DNS CNAME Cloudflare ke region sekunder dengan TTL `60s`.
  7. **Credential Leakage:** Jalankan segera **Runbook 8 (Secret Rotation)** untuk kunci terdampak → invalidasi sesi aktif → periksa akses log & `audit_logs` sejak waktu paparan.
  8. **Storage Failure:** Nonaktifkan sementara endpoint upload/export agar API inti tidak jatuh → verifikasi integritas bucket & replika → proses ulang antrean impor tertunda.
  9. **Data Import Corruption:** Identifikasi `transaction_import_batches.id` bermasalah → kunci batch terkait → buat jurnal/status kompensasi per `company_id` → minta upload ulang file terkoreksi.
  10. **Tenant Data Exposure (SEV-1):** Matikan rute/endpoint terkait di WAF atau hentikan servis sementara → amankan log HTTP/DB/snapshot sebelum dihapus → identifikasi semua `company_id` terdampak → tutup celah & siapkan laporan kepatuhan hukum/kontrak.
  11. **Region Outage:** Aktifkan recovery di region cadangan menggunakan snapshot terenkripsi lintas-region → update DNS Cloudflare → verifikasi `/api/health/ready`.
  12. **Ransomware / Kompromi Akses:** Cabut seluruh token GitHub, Cloud IAM, dan Supabase → bekukan pipeline CI/CD → rotasi total seluruh secrets → bangun ulang server dari container image bersih & DB dari backup bersih pra-kompromi.
- **Validasi Hasil:** Seluruh uji fungsi kritis (`/api/health/ready`, login, isolasi multi-company, rekonsiliasi saldo) lulus dan layanan stabil minimal 60 menit.
- **Failure Handling & Escalation:** Jika RTO target (`2 jam`) terancam terlampaui, Incident Commander wajib memberikan pembaruan status ke Manajemen Eksekutif & perwakilan pelanggan terdampak.

---

## Runbook 7: Incident Response Runbook

- **Tujuan:** Mengelola insiden produksi berdasarkan tingkat keparahan (`SEV-1` s.d. `SEV-4`) dengan kejelasan komando, komunikasi, preservasi bukti, dan pembelajaran.
- **Prasyarat:** Channel `#finova-ops-alerts`, `#finova-sec-alerts`, rotasi on-call SRE & Security.
- **Penanggung Jawab:** Incident Commander (IC).
- **Langkah Eksekusi:**
  1. **Triage & Klasifikasi (<= 10 mnt):** Tetapkan tingkat `SEV-1` (down total / kebocoran / lintas tenant), `SEV-2` (fitur inti terganggu), `SEV-3` (gangguan parsial ada workaround), atau `SEV-4` (minor).
  2. **Assign Roles:** Tunjuk Incident Commander, Technical Lead, Communications Lead, dan Scribe (pencatat kronologi).
  3. **Containment (Prioritas Utama SEV-1):** Hentikan kebocoran atau dampak meluas sebelum melakukan perbaikan mendalam.
  4. **Evidence Preservation:** Ekspor log request (`request_id`, `correlation_id`), log PostgreSQL, dan snapshot status sebelum melakukan perubahan destruktif atau rotasi sesi.
  5. **Communication:** Kirim pembaruan internal/eksternal terstruktur setiap 30 menit (`SEV-1`) atau 1 jam (`SEV-2`).
  6. **Postmortem:** Terbitkan dokumen *Blameless Postmortem* dalam 48 jam berisi akar masalah, timeline, bukti perbaikan, dan *action items* pencegahan.
- **Validasi Hasil:** Layanan pulih penuh, pemantauan stabil, dan seluruh action item memiliki PIC dan tenggat waktu.
- **Failure Handling & Escalation:** Eskalasi otomatis ke CISO/Legal pada menit ke-15 jika ditemukan indikasi kuat paparan data pelanggan (`SEV-1`).

---

## Runbook 8: Secret Rotation Runbook

- **Tujuan:** Merotasi seluruh secret dan kunci sensitif secara berkala (90 hari) maupun darurat tanpa menimbulkan downtime berkepanjangan.
- **Prasyarat:** Akses Secret Manager (GCP / GitHub) & Supabase Project Admin.
- **Penanggung Jawab:** Application Security Engineer & DevOps Engineer.
- **Langkah Eksekusi:**
  1. **`GEMINI_API_KEY` / `METRICS_BEARER_TOKEN`:** Generate kunci baru → update Secret Manager → deploy rolling revision Cloud Run → verifikasi `/api/health/ready` & AI test → cabut kunci lama.
  2. **`SESSION_SECRET`:** Generate 64-char hex baru (`openssl rand -hex 32`) → update Secret Manager → redeploy Cloud Run. *(Catatan: rotasi `SESSION_SECRET` membatalkan cookie sesi aktif sehingga user diminta login ulang secara aman; jadwalkan di luar jam operasional atau segera dalam insiden).*
  3. **`SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_ANON_KEY`:** Lakukan rotasi via Supabase Dashboard → segera perbarui Secret Manager & `VITE_SUPABASE_ANON_KEY` build env → redeploy seluruh instance backend & build ulang frontend.
  4. **`DATABASE_URL` password:** Ubah password role DB di Supabase → update GitHub Secrets (`STAGING_DATABASE_URL`, `PROD_DATABASE_URL`) & worker env → verifikasi `db-migrate.sh` dry check.
- **Validasi Hasil:** Aplikasi berjalan dengan kunci baru, kunci lama tidak lagi diterima (`401`/`403`), dan tidak ada secret tertulis dalam log aplikasi.
- **Failure Handling:** Jika layanan gagal terhubung setelah rotasi, rollback nilai secret di Secret Manager atau sinkronkan ulang deploy container yang tertinggal membaca cache secret lama.
- **Escalation:** Security Engineer → DevOps Lead → CTO.

---

## Runbook 9: Production Access Policy

- **Tujuan:** Menegakkan kontrol akses *least privilege* ke infrastruktur dan database keuangan produksi FINOVA.
- **Prasyarat:** Sistem Identity Provider dengan MFA aktif & sistem tiket persetujuan.
- **Penanggung Jawab:** Production Operations Lead & Security Lead.
- **Aturan & Langkah Pelaksanaan:**
  1. **Zero Standing DB Write Access:** Tidak ada engineer yang memiliki akses tulis ad-hoc permanen ke PostgreSQL Production.
  2. **Break-Glass Access:** Akses darurat konsol DB atau container shell hanya diberikan sementara (maks `2 jam`), berbasis tiket insiden, disetujui minimal 2 pimpinan, dan seluruh perintah terekam di audit log.
  3. **Audit Berkala:** Setiap 90 hari, daftar anggota GitHub Org, Cloud Run IAM, Cloudflare, dan Supabase Org diaudit; akun yang tidak lagi bertugas wajib dicabut pada hari yang sama.
  4. **Pemisahan Tugas (SoD):** Developer yang menulis PR migrasi tidak boleh menyetujui sendiri rilis produksinya di GitHub Environment `production`.
- **Validasi Hasil:** Log tinjauan akses triwulanan ditandatangani dan nol akun yatim (*orphan accounts*) ditemukan.
- **Failure Handling & Escalation:** Pelanggaran kebijakan akses diperlakukan sebagai insiden keamanan dan dilaporkan ke Security Lead.

---

## Runbook 10: Monitoring & Alerting Guide

- **Tujuan:** Memastikan tim SRE memantau metrik kesehatan, anomali bisnis, dan indikator keamanan secara tepat waktu tanpa kebocoran data sensitif.
- **Prasyarat:** Endpoint `/api/health/live`, `/api/health/ready`, `/api/metrics` aktif dan `METRICS_BEARER_TOKEN` terpasang di sistem pemantau.
- **Penanggung Jawab:** Observability Engineer & On-Call SRE.
- **Langkah Eksekusi:**
  1. Konfigurasikan synthetic uptime probe tiap 30 detik ke `/api/health/live` dan tiap 60 detik ke `/api/health/ready`.
  2. Konfigurasikan scraper metrik dengan header `Authorization: Bearer <METRICS_BEARER_TOKEN>` ke `GET /api/metrics`.
  3. Pastikan log collector meng-ingest output JSON terstruktur dari stdout container dan memverifikasi field sensitif (`password`, `amount*`, `token`) tetap bertanda `[REDACTED]`.
  4. Uji test alert ke `#finova-ops-alerts` dan PagerDuty setiap awal kuartal.
- **Validasi Hasil:** Dashboard menampilkan latensi, `status_5xx_count`, `auth_failures_count`, `rate_limit_hits_count`, dan metrik koneksi DB secara real-time.
- **Failure Handling:** Jika log collector terhenti atau metrics scraper mendapat `401`, periksa rotasi `METRICS_BEARER_TOKEN` dan izin log sink IAM.
- **Escalation:** Observability Engineer → SRE Lead.

---

## Runbook 11: Release Management Guide

- **Tujuan:** Menstandarkan alur rilis terencana, hotfix, dan kriteria penghentian rilis di FINOVA.
- **Prasyarat:** Branch protection aktif pada `main` dan `staging`.
- **Penanggung Jawab:** Release Manager.
- **Langkah Eksekusi:**
  1. **Development/Staging Release:** Merge PR yang lolos `ci-pr.yml` ke branch `staging` → deploy otomatis → jalankan QA & smoke verification.
  2. **Production Release:** Pilih jendela rilis terjadwal (di luar jam penutupan buku akhir bulan / jam sibuk CFO 08:30–17:30 WIB) → buat Backup Checkpoint (Runbook 4) → buat tag `vX.Y.Z` → susun Release Notes (fitur, migrasi SQL, risiko, langkah rollback) → setujui di GitHub Environment `production`.
  3. **Hotfix:** Cabangkan `hotfix/vX.Y.Z+1` dari tag produksi aktif → terapkan perbaikan minimal + regression test → review dipercepat → rilis & merge kembali ke `main`/`staging`.
- **Validasi Hasil:** Seluruh checklist pasca-rilis 15 menit hijau, catatan rilis dipublikasikan di GitHub Releases.
- **Failure Handling & Escalation:** Jika muncul bug kritikal dalam 1 jam pasca-rilis, Release Manager berwenang memerintahkan rollback segera (Runbook 2).

---

## Runbook 12: Environment Configuration Guide

- **Tujuan:** Menjadi panduan baku menyiapkan variabel environment dan secrets untuk Local, Development, Staging, dan Production tanpa salah konteks.
- **Prasyarat:** Akses ke `.env.example`, GitHub Environment Settings, dan Cloud Secret Manager.
- **Penanggung Jawab:** DevOps Engineer.
- **Langkah Eksekusi:**
  1. Salin `.env.example` menjadi `.env` hanya di mesin lokal developer (`.gitignore` sudah mengecualikan `.env*` selain `.env.example`).
  2. Di **Staging**, hubungkan hanya ke project Supabase Staging; biarkan `REQUIRE_SUPABASE_READY=true` jika menguji kesiapan penuh atau `false` hanya saat mode sandbox sengaja diuji.
  3. Di **Production**:
     - Wajib isi: `NODE_ENV=production`, `REQUIRE_SUPABASE_READY=true`, `APP_URL`, `ALLOWED_CORS_ORIGINS`, `CSP_FRAME_ANCESTORS='self'`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `GEMINI_API_KEY`, `METRICS_BEARER_TOKEN`.
     - Pastikan **tidak pernah** mengisi nilai secret production ke environment Staging atau Preview PR.
- **Validasi Hasil:** `GET /api/health/ready` mengembalikan `"status": "READY"`, `"mode": "supabase"`, `"checks": { "supabase_configured": true, "session_secret_explicit": true, ... }`.
- **Failure Handling:** Jika server startup atau `/api/health/ready` mengembalikan `503 NOT_READY`, periksa Secret Manager binding dan nama variabel environment pada revisi Cloud Run.
- **Escalation:** DevOps Engineer → Production Operations Lead.
