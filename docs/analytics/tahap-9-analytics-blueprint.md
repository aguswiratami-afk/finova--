# FINOVA — Tahap 9: Analytics, Financial Intelligence, Predictive Analytics & Management Decision Support (+ Perbaikan Alignment Tahap 1–7)

Dokumen ini merupakan **Master Blueprint & Implementation Specification Tahap 9** sekaligus catatan perbaikan keselarasan (*alignment fixes*) antara rancangan **Tahap 1–7** dan implementasi **Tahap 8.1 / Tahap 9**.

---

## Ringkasan Perbaikan Keselarasan dari Prompter 1–7 (`Alignment Fixes`)

1. **Sinkronisasi 28 Kunci Izin Global (`0001_reference_data.sql` ↔ TypeScript RBAC):**
   - Diperbaiki pada `src/lib/authorization/permissions.ts`, `src/config/navigation.ts`, dan `server/auth-store.ts`.
   - Seluruh kunci izin kini selaras 1:1 dengan seed SQL resmi: `report.read`, `audit.read`, `intelligence.read`, `intelligence.manage`, `actual.adjust`, `actual.reconcile`, `member.invite`, `member.manage`, `payroll.detail.read`, `platform.manage`.
2. **Penutupan Kesenjangan Skema Database Tahap 7 (`Migration 0015`):**
   - `supabase/migrations/0015_strategic_and_outbox.sql` menambahkan domain `strategic_plans`, `strategic_objectives`, `strategic_initiatives`, `strategic_kpis` (`GAP-API-01`) serta infrastruktur event-driven `webhook_endpoints`, `outbox_events`, `webhook_deliveries` (`GAP-API-02`) dengan `ENABLE` + `FORCE ROW LEVEL SECURITY`.
3. **Header Observabilitas API (`GAP-API-04`):**
   - `server/app.ts` menyertakan header `X-Request-Id` dan `X-Correlation-Id` secara konsisten pada seluruh respons `/api/*`.
4. **Dukungan Scope Departemen (`member_scopes`):**
   - `CompanyMembershipSummary` (`src/types/domain.ts`) dan `server/analytics-service.ts` mendukung pembatasan `scoped_department_ids` agar kepala departemen hanya melihat data unit yang diotorisasi.

---

## A. Analytics Architecture Overview

- **Pemisahan Lapisan:**
  - *OLTP Operational Layer:* `budget_lines`, `actual_transactions`, `commitments` (sumber kebenaran tunggal).
  - *Analytical View & Snapshot Layer:* `v_budget_vs_actual_commitment`, `kpi_snapshots`, `kpi_thresholds` (`Migration 0016`).
  - *Decision Support & Intelligence Layer:* `data_quality_issues`, `financial_risk_alerts`, `root_cause_analyses`, `management_insights`, `management_action_plans`, `ai_interaction_logs`.
- **Batch vs Real-Time:**
  - *Real-Time Query:* Filter periode/departemen pada `GET /api/analytics/overview`, simulasi sensitivitas deterministik `POST /api/analytics/what-if`, manajemen rencana tindakan, serta ekspor CSV.
  - *Scheduled / Snapshot:* Penyimpanan `kpi_snapshots` periodik dan log evaluasi kualitas data (`0016_analytics_and_intelligence.sql`).

## B. Analytical Data Model & Grain

- **Grain Utama:** `company_id + fiscal_year + fiscal_period + department_id + account_code + canonical_line`.
- **Anti-Double-Counting:** Fakta biaya dan pendapatan dipisahkan secara eksplisit (`nature: 'REVENUE' | 'EXPENSE'`), komitmen dihitung terpisah sebagai `open_commitment_amount`, dan rasio persentase selalu diagregasi dari numerator dan denominator terlebih dahulu — **tidak pernah menjumlahkan persentase antar periode/departemen**.

## C. Official KPI & Financial Metrics Dictionary (`src/lib/analytics/kpi-engine.ts`)

| KPI ID | Nama KPI | Formula Resmi | Penanganan Pembagi Nol |
| :--- | :--- | :--- | :--- |
| `KPI-REV-01` | Total Pendapatan Aktual | `SUM(ACTUAL_REVENUE)` | `MISSING` jika tanpa fakta |
| `KPI-PRF-01` | Laba Kotor (Gross Profit) | `REVENUE - COGS` | Dihitung presisi `decimal.js` |
| `KPI-PRF-02` | Marjin Laba Kotor (%) | `(GROSS_PROFIT / REVENUE) * 100` | `null` + caveat jika `REVENUE = 0` |
| `KPI-PRF-03` | EBITDA | `GROSS_PROFIT - OPEX` | Dihitung presisi `decimal.js` |
| `KPI-PRF-04` | Marjin EBITDA (%) | `(EBITDA / REVENUE) * 100` | `null` + caveat jika `REVENUE = 0` |
| `KPI-PRF-05` | Laba Bersih Manajemen | `EBITDA - DA - FIN_EXPENSE - TAX` | Mengikuti `rounding_method` perusahaan |
| `KPI-CST-01` | OPEX Ratio (%) | `(OPEX / REVENUE) * 100` | `null` jika `REVENUE = 0` |
| `KPI-BDG-01` | Utilisasi Anggaran (%) | `((ACTUAL + OPEN_COMMITMENT) / APPROVED_BUDGET) * 100` | `null` jika anggaran `= 0` |
| `KPI-BDG-02` | Sisa Anggaran Tersedia | `APPROVED_BUDGET - ACTUAL - OPEN_COMMITMENT` | Konsisten dengan Tahap 2 |
| `KPI-LIQ-01` | Posisi Kas | `CLOSING_CASH_SNAPSHOT` | `MISSING` jika snapshot kosong |
| `KPI-LIQ-02` | Rasio Lancar | `CURRENT_ASSETS / CURRENT_LIABILITIES` | `null` jika liabilitas `= 0` |
| `KPI-WKC-01` | Cash Conversion Cycle | `DSO + DIO - DPO` | `MISSING` jika AR/AP/Inventory kosong |

## D. Budget vs Actual, Variance & Profitability Analysis

- Implementasi: `computeManagementPnl` & `computeDepartmentBreakdown` (`src/lib/analytics/kpi-engine.ts`) + `ReportsVariancePage` (`src/features/analytics/ReportsVariancePage.tsx`).
- Membedakan aturan tanda varians secara tegas:
  - `REVENUE` / Subtotal Profitabilitas: `Actual - Budget > 0` adalah **Favorable**.
  - `EXPENSE`: `Actual - Budget < 0` (lebih hemat dari anggaran) adalah **Favorable**.

## E. Management Dashboard Design (3 Persona)

- Diimplementasikan pada `ExecutiveAnalyticsDashboard.tsx`:
  - **EXECUTIVE (`Executive / CEO`):** Fokus pada Revenue, Gross Profit, Gross Margin %, EBITDA, Cash Balance, Budget Utilization %.
  - **CFO (`CFO / Controller`):** Seluruh 12 KPI resmi + bukti rekonsiliasi + akses What-If & Root Cause.
  - **DEPARTMENT_HEAD (`Kepala Departemen`):** Fokus pada Revenue/Expense/Budget Utilization unit terkait serta dukungan `scoped_department_ids`.

## F. Forecasting & Scenario Intelligence (`src/lib/analytics/forecast-and-whatif.ts`)

- **Rolling Forecast:** Mendukung `SMA`, `WMA` (bobot 1..n untuk 3 periode terakhir), dan `LINEAR_TREND`, memisahkan secara eksplisit `ACTUAL_LOCKED` dengan lapisan `FORECAST` beserta batas kepercayaan bawah/atas (*confidence interval*).
- **Forecast Accuracy:** Menghitung `MAE`, `RMSE`, `WAPE %`, `MAPE %` (otomatis disembunyikan menjadi `null` bila terdapat aktual nol/mendekati nol agar tidak meledak), dan `Forecast Bias` (`OVERESTIMATE` / `UNDERESTIMATE` / `BALANCED`).
- **What-If Sensitivity Simulator:** Simulasi deterministik 9 parameter (`revenue_growth_pct`, `selling_price_pct`, `sales_volume_pct`, `material_cost_pct`, `labor_cost_pct`, `fx_rate_pct`, `interest_rate_bps`, `inflation_pct`, `capex_delta`) tanpa mengubah data transaksi produksi.

## G. Industry-Specific KPI Catalog (13 Industri)

- Diimplementasikan pada `src/lib/analytics/industry-kpis.ts` (`INDUSTRY_KPI_CATALOG`) untuk 13 kode industri resmi:
  `IND-MFG`, `IND-RET`, `IND-SAAS`, `IND-LOG`, `IND-HSP`, `IND-FNB`, `IND-EPC`, `IND-MIN`, `IND-AGR`, `IND-HLT`, `IND-EDU`, `IND-RES`, `IND-ENG`.
- Jika driver operasional belum diisi (mis. `units_produced`, `mrr`, `store_count`), status metrik jujur ditampilkan sebagai `INSUFFICIENT_OPERATIONAL_DRIVERS` beserta penjelasan *caveat*.

## H. Macroeconomic Monitoring & Exposure Mapping

- Menyajikan indikator acuan resmi (`ID_BI_RATE`, `ID_CPI_YOY`, `FX_USD_IDR`) beserta atribusi sumber & tanggal observasi, serta memetakan paparan perusahaan (`EXP-FX-USD`, `EXP-IR-FLOAT`) lengkap dengan tingkat lindung nilai (`hedgingCoveragePct`) dan estimasi dampak kejutan `+10%`.

## I. Financial Risk Early Warning & Root Cause Intelligence

- `detectDataQualityIssues`: mendeteksi `DUPLICATE_TX`, `MISSING_FX_RATE`, `UNRECONCILED_ACTUAL`, `INCOMPLETE_BUDGET_COVERAGE`.
- `detectFinancialRisks`: mendeteksi `MARGIN_DETERIORATION` (`RULE-EBITDA-MIN-12`), `CASH_SHORTAGE` (`RULE-CURRENT-RATIO-1.2`), dan `BUDGET_OVERRUN` / `COST_OVERRUN` (`RULE-DEPT-UTILIZATION` sesuai threshold kebijakan perusahaan).
- `classifyRootCauses`: memisahkan status epistemik (`POTENTIAL_DRIVER`, `SUSPECTED_CAUSE`, `REQUIRES_REVIEW`) secara jujur—tidak pernah mengklaim kausalitas absolut tanpa bukti.

## J. AI Assistant & AI Governance (`server/ai-assistant.ts`)

- Menggunakan `@google/genai` di **sisi server** dengan model `gemini-4-hydrogen` (`FINOVA_AI_PROMPT_VERSION = 'finova-decision-support-v1.0'`).
- **Prompt & Schema Safety:** Output JSON terstruktur memisahkan secara paksa `observed_facts`, `interpretation`, `data_limitations`, `cited_sources`, `recommended_actions`, dan `confidence`.
- **Zero-Fabrication Guard:** Jika `GEMINI_API_KEY` belum disetel pada environment server, endpoint `/api/analytics/ai-assistant` mengembalikan HTTP `503 SERVICE_UNAVAILABLE` secara jujur—tidak pernah memalsukan jawaban AI.
- **Audit Log Tak Terubah:** `ai_interaction_logs` di `0016_analytics_and_intelligence.sql` dilengkapi `REVOKE UPDATE, DELETE` dan pencatatan in-memory/audit server untuk model, versi prompt, latensi, dan sumber yang dikutip.

## K. API Contract Tahap 9 (`server/app.ts`)

- `GET /api/analytics/overview` (`company.read`, `report.read`)
- `POST /api/analytics/what-if` (`forecast.read`)
- `POST /api/analytics/actions` (`intelligence.manage`)
- `PATCH /api/analytics/actions/:id` (`intelligence.manage`)
- `GET /api/analytics/export` (`report.export`, ekspor CSV aman dari formula injection `=`, `+`, `-`, `@` dan mencantumkan footer rekonsiliasi)
- `POST /api/analytics/ai-assistant` (`intelligence.read`)
- `GET /api/analytics/ai-logs` (`intelligence.read`)

## L. Database Migration & Performance Strategy

- `supabase/migrations/0015_strategic_and_outbox.sql` — Tabel strategis & outbox/webhook dengan `FORCE ROW LEVEL SECURITY`.
- `supabase/migrations/0016_analytics_and_intelligence.sql` — 8 tabel analitik & intelijen dengan index komposit `(company_id, ...)`, `FORCE ROW LEVEL SECURITY`, dan immutabilitas log AI.
- *Catatan Eksekusi Container:* Migrasi SQL `0001..0016.sql` siap dijalankan terhadap instance Supabase PostgreSQL; lingkungan kontainer saat ini tidak menyertakan CLI `psql`/`supabase` maupun kredensial proyek live.
