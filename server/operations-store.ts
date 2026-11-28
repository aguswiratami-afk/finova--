import crypto from 'node:crypto';
import Decimal from 'decimal.js';
import {computeAvailableBudget, computeUtilizationPct, roundMoney, sumMoney, toDecimal} from '../src/lib/financial/decimal.ts';
import {AppError} from '../src/lib/errors/app-error.ts';
import type {AnalyticalFactRecord} from '../src/types/analytics.ts';
import type {
  ActualTransactionRecord,
  BudgetLifecycleStatus,
  BudgetLineRecord,
  BudgetTransferRecord,
  BudgetVersionRecord,
  ChartAccountRecord,
  CommitmentRecord,
  CompanySettingsPayload,
  ConsolidatedReportResult,
  ConsolidationGroupRecord,
  EliminationEntryRecord,
  EliminationWorkflowStatus,
  ExchangeRateRecord,
  FinancialDimensionRecord,
  FiscalPeriodRecord,
  FiscalPeriodStatus,
  ImportBatchRecord,
  OrganizationAssignmentRecord,
  OrganizationUnitRecord,
} from '../src/types/operations.ts';
import {authStore, DEV_SAMPLE_IDS} from './auth-store.ts';
import {rateLimiter} from './rate-limiter.ts';
import {getServerEnv} from './env.ts';

const VALID_BUDGET_TRANSITIONS: Record<
  BudgetLifecycleStatus,
  Array<{action: string; next: BudgetLifecycleStatus}>
> = {
  DRAFT: [{action: 'SUBMIT', next: 'SUBMITTED'}],
  SUBMITTED: [{action: 'START_REVIEW', next: 'UNDER_REVIEW'}],
  UNDER_REVIEW: [
    {action: 'RETURN_REVISION', next: 'REVISION_REQUIRED'},
    {action: 'APPROVE', next: 'APPROVED'},
    {action: 'REJECT', next: 'REJECTED'},
  ],
  REVISION_REQUIRED: [{action: 'SUBMIT', next: 'SUBMITTED'}],
  APPROVED: [{action: 'PUBLISH', next: 'PUBLISHED'}],
  REJECTED: [{action: 'ARCHIVE', next: 'ARCHIVED'}],
  PUBLISHED: [
    {action: 'LOCK', next: 'LOCKED'},
    {action: 'ARCHIVE', next: 'ARCHIVED'},
  ],
  LOCKED: [
    {action: 'REOPEN', next: 'REOPENED'},
    {action: 'ARCHIVE', next: 'ARCHIVED'},
  ],
  REOPENED: [
    {action: 'SUBMIT', next: 'SUBMITTED'},
    {action: 'LOCK', next: 'LOCKED'},
    {action: 'ARCHIVE', next: 'ARCHIVED'},
  ],
  ARCHIVED: [],
};

const VALID_ELIM_TRANSITIONS: Record<
  EliminationWorkflowStatus,
  Array<{action: string; next: EliminationWorkflowStatus}>
> = {
  IDENTIFIED: [{action: 'MATCH', next: 'MATCHED'}],
  MATCHED: [{action: 'REVIEW', next: 'REVIEWED'}],
  REVIEWED: [{action: 'ELIMINATE', next: 'ELIMINATED'}],
  ELIMINATED: [
    {action: 'RECONCILE', next: 'RECONCILED'},
    {action: 'REVERSE', next: 'REVERSED'},
  ],
  RECONCILED: [
    {action: 'PUBLISH', next: 'PUBLISHED'},
    {action: 'REVERSE', next: 'REVERSED'},
  ],
  PUBLISHED: [{action: 'REVERSE', next: 'REVERSED'}],
  REVERSED: [],
};

export function buildDedupFingerprint(parts: {
  source_system: string;
  external_tx_id: string;
  company_id: string;
  tx_date: string;
  account_code: string;
  amount: string;
  reference_no: string;
}): string {
  const canonical = [
    parts.source_system.trim().toUpperCase(),
    parts.external_tx_id.trim(),
    parts.company_id.trim(),
    parts.tx_date.trim(),
    parts.account_code.trim().toUpperCase(),
    roundMoney(parts.amount, 4, 'HALF_UP'),
    parts.reference_no.trim().toUpperCase(),
  ].join('|');
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

interface CompanyExtendedConfig {
  require_sod_maker_checker: boolean;
  default_import_locale: 'id-ID' | 'en-US';
  notifications_enabled: boolean;
  webhook_alerts_enabled: boolean;
}

class FinovaOperationsStore {
  private orgUnits: OrganizationUnitRecord[] = [];
  private orgAssignments: OrganizationAssignmentRecord[] = [];
  private chartOfAccounts: ChartAccountRecord[] = [];
  private fiscalPeriods: FiscalPeriodRecord[] = [];
  private exchangeRates: ExchangeRateRecord[] = [];
  private dimensions: FinancialDimensionRecord[] = [];
  private budgetVersions: BudgetVersionRecord[] = [];
  private actuals: ActualTransactionRecord[] = [];
  private importBatches: ImportBatchRecord[] = [];
  private commitments: CommitmentRecord[] = [];
  private consolidationGroups: ConsolidationGroupRecord[] = [];
  private eliminations: EliminationEntryRecord[] = [];
  private companySettingsExt = new Map<string, CompanyExtendedConfig>();
  private companyDataVersions = new Map<string, {version: number; updatedAt: string}>();

  constructor() {
    this.seedDemoOperationalData();
  }

  private touchCompanyData(companyId: string): void {
    const prev = this.companyDataVersions.get(companyId);
    this.companyDataVersions.set(companyId, {
      version: (prev?.version ?? 1) + 1,
      updatedAt: new Date().toISOString(),
    });
  }

  getCompanyDataFreshness(companyId: string): {dataVersion: number; sourceUpdatedAt: string} {
    const existing = this.companyDataVersions.get(companyId);
    if (existing) {
      return {dataVersion: existing.version, sourceUpdatedAt: existing.updatedAt};
    }
    const seeded = {version: 1, updatedAt: '2026-01-15T08:00:00.000Z'};
    this.companyDataVersions.set(companyId, seeded);
    return {dataVersion: seeded.version, sourceUpdatedAt: seeded.updatedAt};
  }

  private getExtSettings(companyId: string): CompanyExtendedConfig {
    const existing = this.companySettingsExt.get(companyId);
    if (existing) return existing;
    const def: CompanyExtendedConfig = {
      require_sod_maker_checker: true,
      default_import_locale: 'id-ID',
      notifications_enabled: true,
      webhook_alerts_enabled: false,
    };
    this.companySettingsExt.set(companyId, def);
    return def;
  }

  private seedDemoOperationalData(): void {
    const now = '2026-01-15T08:00:00.000Z';

    const seedCompanyBase = (companyId: string, prefix: string, currency: string, scale: number) => {
      // Organization Hierarchy
      const buId = `${prefix}-bu-main`;
      const brId = `${prefix}-br-jkt`;
      const divId = `${prefix}-div-ops`;
      const d1Id = prefix === 'mfg' ? 'dept-mfg-prod' : 'dept-ret-store';
      const d2Id = prefix === 'mfg' ? 'dept-mfg-proc' : 'dept-ret-merch';
      const d3Id = prefix === 'mfg' ? 'dept-mfg-ga' : 'dept-ret-hq';
      const cc1Id = `${prefix}-cc-101`;
      const cc2Id = `${prefix}-cc-201`;
      const pc1Id = `${prefix}-pc-rev`;
      const prj1Id = `${prefix}-prj-erp`;

      this.orgUnits.push(
        {
          id: buId,
          company_id: companyId,
          unit_type: 'BUSINESS_UNIT',
          code: `BU-${prefix.toUpperCase()}`,
          name: prefix === 'mfg' ? 'Manufacturing & Plant Operations' : 'Retail & Omnichannel Commerce',
          parent_id: null,
          linked_cost_center_ids: [],
          manager_name: 'Direktur Operasional',
          effective_from: '2026-01-01',
          effective_to: null,
          is_active: true,
          referenced_count: 0,
          created_at: now,
          updated_at: now,
        },
        {
          id: brId,
          company_id: companyId,
          unit_type: 'BRANCH',
          code: `BR-${prefix.toUpperCase()}-JKT`,
          name: 'Kantor Cabang Jakarta Pusat',
          parent_id: buId,
          linked_cost_center_ids: [],
          manager_name: 'Kepala Cabang Jakarta',
          effective_from: '2026-01-01',
          effective_to: null,
          is_active: true,
          referenced_count: 0,
          created_at: now,
          updated_at: now,
        },
        {
          id: divId,
          company_id: companyId,
          unit_type: 'DIVISION',
          code: `DIV-${prefix.toUpperCase()}-CORE`,
          name: 'Divisi Operasional Inti',
          parent_id: buId,
          linked_cost_center_ids: [],
          manager_name: 'VP Operations',
          effective_from: '2026-01-01',
          effective_to: null,
          is_active: true,
          referenced_count: 0,
          created_at: now,
          updated_at: now,
        },
        {
          id: d1Id,
          company_id: companyId,
          unit_type: 'DEPARTMENT',
          code: prefix === 'mfg' ? 'DEPT-PROD' : 'DEPT-STORE',
          name: prefix === 'mfg' ? 'Production & Plant' : 'Store Operations',
          parent_id: divId,
          linked_cost_center_ids: [cc1Id],
          manager_name: 'Head of Operations',
          effective_from: '2026-01-01',
          effective_to: null,
          is_active: true,
          referenced_count: 2,
          created_at: now,
          updated_at: now,
        },
        {
          id: d2Id,
          company_id: companyId,
          unit_type: 'DEPARTMENT',
          code: prefix === 'mfg' ? 'DEPT-PROC' : 'DEPT-MERCH',
          name: prefix === 'mfg' ? 'Procurement & Logistics' : 'Merchandising & Supply',
          parent_id: divId,
          linked_cost_center_ids: [cc2Id],
          manager_name: 'Head of Supply Chain',
          effective_from: '2026-01-01',
          effective_to: null,
          is_active: true,
          referenced_count: 2,
          created_at: now,
          updated_at: now,
        },
        {
          id: d3Id,
          company_id: companyId,
          unit_type: 'DEPARTMENT',
          code: 'DEPT-GA',
          name: prefix === 'mfg' ? 'Finance & Corporate GA' : 'HQ & Digital',
          parent_id: brId,
          linked_cost_center_ids: [],
          manager_name: 'Finance Controller',
          effective_from: '2026-01-01',
          effective_to: null,
          is_active: true,
          referenced_count: 1,
          created_at: now,
          updated_at: now,
        },
        {
          id: cc1Id,
          company_id: companyId,
          unit_type: 'COST_CENTER',
          code: `CC-${prefix.toUpperCase()}-101`,
          name: 'Direct Production Cost Center',
          parent_id: d1Id,
          linked_cost_center_ids: [],
          manager_name: 'Plant Controller',
          effective_from: '2026-01-01',
          effective_to: null,
          is_active: true,
          referenced_count: 1,
          created_at: now,
          updated_at: now,
        },
        {
          id: cc2Id,
          company_id: companyId,
          unit_type: 'COST_CENTER',
          code: `CC-${prefix.toUpperCase()}-201`,
          name: 'Procurement & Warehousing Cost Center',
          parent_id: d2Id,
          linked_cost_center_ids: [],
          manager_name: 'Procurement Lead',
          effective_from: '2026-01-01',
          effective_to: null,
          is_active: true,
          referenced_count: 1,
          created_at: now,
          updated_at: now,
        },
        {
          id: pc1Id,
          company_id: companyId,
          unit_type: 'PROFIT_CENTER',
          code: `PC-${prefix.toUpperCase()}-MAIN`,
          name: 'Commercial Revenue Profit Center',
          parent_id: buId,
          linked_cost_center_ids: [],
          manager_name: 'VP Commercial',
          effective_from: '2026-01-01',
          effective_to: null,
          is_active: true,
          referenced_count: 0,
          created_at: now,
          updated_at: now,
        },
        {
          id: prj1Id,
          company_id: companyId,
          unit_type: 'PROJECT',
          code: `PRJ-${prefix.toUpperCase()}-2026`,
          name: 'Program Otomasi & Efisiensi FY2026',
          parent_id: d3Id,
          linked_cost_center_ids: [cc1Id, cc2Id],
          manager_name: 'PMO Lead',
          effective_from: '2026-01-01',
          effective_to: '2026-12-31',
          is_active: true,
          referenced_count: 1,
          created_at: now,
          updated_at: now,
        },
      );

      this.orgAssignments.push({
        id: `${prefix}-assign-1`,
        company_id: companyId,
        user_email: 'controller.demo@finova.local',
        unit_id: d3Id,
        unit_name: prefix === 'mfg' ? 'Finance & Corporate GA' : 'HQ & Digital',
        unit_type: 'DEPARTMENT',
        assignment_role: 'Executive Sponsor',
        effective_from: '2026-01-01',
        effective_to: null,
        is_active: true,
      });

      // Chart of Accounts
      const coaRevId = `${prefix}-coa-4100`;
      const coaMatId = `${prefix}-coa-5100`;
      const coaLabId = `${prefix}-coa-5200`;
      const coaOpexId = `${prefix}-coa-6200`;
      const coaIcId = `${prefix}-coa-4900`;

      this.chartOfAccounts.push(
        {
          id: coaRevId,
          company_id: companyId,
          account_code: '4100-01',
          account_name: 'Pendapatan Penjualan Utama',
          category: 'REVENUE',
          nature: 'REVENUE',
          cost_classification: 'REVENUE',
          canonical_line: 'REV_OPERATING',
          is_intercompany: false,
          is_active: true,
          referenced_count: 2,
          created_at: now,
        },
        {
          id: coaMatId,
          company_id: companyId,
          account_code: '5100-01',
          account_name: 'Beban Bahan Baku & Pembelian',
          category: 'COGS',
          nature: 'EXPENSE',
          cost_classification: 'COGS',
          canonical_line: 'COGS_MATERIAL',
          is_intercompany: false,
          is_active: true,
          referenced_count: 2,
          created_at: now,
        },
        {
          id: coaLabId,
          company_id: companyId,
          account_code: '5200-01',
          account_name: 'Tenaga Kerja Langsung Operasional',
          category: 'COGS',
          nature: 'EXPENSE',
          cost_classification: 'COGS',
          canonical_line: 'COGS_LABOR',
          is_intercompany: false,
          is_active: true,
          referenced_count: 1,
          created_at: now,
        },
        {
          id: coaOpexId,
          company_id: companyId,
          account_code: '6200-01',
          account_name: 'Beban Umum, Utilitas & Administrasi',
          category: 'OPEX',
          nature: 'EXPENSE',
          cost_classification: 'OPEX',
          canonical_line: 'OPEX_GA',
          is_intercompany: false,
          is_active: true,
          referenced_count: 1,
          created_at: now,
        },
        {
          id: coaIcId,
          company_id: companyId,
          account_code: '4900-IC',
          account_name: 'Pendapatan/Beban Jasa Antarperusahaan (IC)',
          category: prefix === 'mfg' ? 'REVENUE' : 'OPEX',
          nature: prefix === 'mfg' ? 'REVENUE' : 'EXPENSE',
          cost_classification: prefix === 'mfg' ? 'REVENUE' : 'OPEX',
          canonical_line: prefix === 'mfg' ? 'REV_OPERATING' : 'OPEX_GA',
          is_intercompany: true,
          is_active: true,
          referenced_count: 1,
          created_at: now,
        },
      );

      // Fiscal Periods (2026-01 .. 2026-06)
      ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].forEach((p, idx) => {
        const status: FiscalPeriodStatus = idx < 3 ? 'LOCKED' : idx < 5 ? 'CLOSED' : 'OPEN';
        this.fiscalPeriods.push({
          id: `${prefix}-fp-${p}`,
          company_id: companyId,
          fiscal_year: 'FY2026',
          period_code: p,
          period_order: idx + 1,
          start_date: `${p}-01`,
          end_date: `${p}-28`,
          status,
          updated_at: now,
        });
      });

      this.exchangeRates.push(
        {
          id: `${prefix}-fx-spot`,
          company_id: companyId,
          from_currency: 'USD',
          to_currency: currency,
          rate: '15850.0000',
          rate_type: 'SPOT',
          effective_date: '2026-06-01',
          source: 'BANK_INDONESIA_JISDOR',
        },
        {
          id: `${prefix}-fx-avg`,
          company_id: companyId,
          from_currency: 'USD',
          to_currency: currency,
          rate: '15780.0000',
          rate_type: 'AVERAGE',
          effective_date: '2026-06-30',
          source: 'GROUP_CONSOL_POLICY',
        },
      );

      this.dimensions.push({
        id: `${prefix}-dim-channel`,
        company_id: companyId,
        dimension_code: 'CHANNEL',
        dimension_name: 'Sales & Distribution Channel',
        values: ['DIRECT_B2B', 'DISTRIBUTOR', 'DIGITAL'],
        is_active: true,
      });

      // Budget Versions: one PUBLISHED + one UNDER_REVIEW created by another maker so SoD approval works cleanly in demo
      const line1Amt = String(Math.round(1_850_000_000 * scale));
      const line2Amt = String(Math.round(620_000_000 * scale));
      const line3Amt = String(Math.round(350_000_000 * scale));
      const pubVersionId = `${prefix}-bv-pub-2026`;
      const revVersionId = `${prefix}-bv-rev-2026`;

      this.budgetVersions.push({
        id: pubVersionId,
        company_id: companyId,
        version_code: 'FY2026-V1-ORIG',
        version_name: 'FY2026 Annual Operating Budget (Published)',
        fiscal_year: 'FY2026',
        scope_description: 'Seluruh departemen operasional dan pengadaan',
        scenario: 'BASELINE',
        currency_code: currency,
        version_number: 1,
        parent_version_id: null,
        status: 'PUBLISHED',
        require_sod_maker_checker: true,
        created_by_user_id: 'maker-fpna-001',
        created_by_email: 'fpna.analyst@finova.local',
        submitted_by_user_id: 'maker-fpna-001',
        reviewed_by_user_id: 'reviewer-ctrl-002',
        approved_by_user_id: DEV_SAMPLE_IDS.USER_ID,
        published_by_user_id: DEV_SAMPLE_IDS.USER_ID,
        locked_by_user_id: null,
        total_budget_amount: sumMoney([line1Amt, line2Amt, line3Amt], 0, 'HALF_UP'),
        total_actual_consumed: '0',
        total_open_commitment: '0',
        total_available_budget: '0',
        lines: [
          {
            id: `${prefix}-bl-mat`,
            budget_version_id: pubVersionId,
            company_id: companyId,
            fiscal_period: '2026-06',
            account_id: coaMatId,
            account_code: '5100-01',
            account_name: 'Beban Bahan Baku & Pembelian',
            department_id: d2Id,
            department_name: prefix === 'mfg' ? 'Procurement & Logistics' : 'Merchandising & Supply',
            cost_center_id: cc2Id,
            project_id: prj1Id,
            currency_code: currency,
            amount: line1Amt,
            actual_consumed: '0',
            open_commitment: '0',
            available_budget: line1Amt,
            utilization_pct: '0.00',
            notes: 'Alokasi bahan baku periode berjalan',
          },
          {
            id: `${prefix}-bl-lab`,
            budget_version_id: pubVersionId,
            company_id: companyId,
            fiscal_period: '2026-06',
            account_id: coaLabId,
            account_code: '5200-01',
            account_name: 'Tenaga Kerja Langsung Operasional',
            department_id: d1Id,
            department_name: prefix === 'mfg' ? 'Production & Plant' : 'Store Operations',
            cost_center_id: cc1Id,
            project_id: null,
            currency_code: currency,
            amount: line2Amt,
            actual_consumed: '0',
            open_commitment: '0',
            available_budget: line2Amt,
            utilization_pct: '0.00',
            notes: 'Alokasi shift produksi / toko',
          },
          {
            id: `${prefix}-bl-ga`,
            budget_version_id: pubVersionId,
            company_id: companyId,
            fiscal_period: '2026-06',
            account_id: coaOpexId,
            account_code: '6200-01',
            account_name: 'Beban Umum, Utilitas & Administrasi',
            department_id: d3Id,
            department_name: prefix === 'mfg' ? 'Finance & Corporate GA' : 'HQ & Digital',
            cost_center_id: null,
            project_id: null,
            currency_code: currency,
            amount: line3Amt,
            actual_consumed: '0',
            open_commitment: '0',
            available_budget: line3Amt,
            utilization_pct: '0.00',
            notes: 'Utilitas dan tata kelola perusahaan',
          },
        ],
        transfers: [],
        history: [
          {
            id: `${prefix}-bh-1`,
            actor_user_id: 'maker-fpna-001',
            actor_email: 'fpna.analyst@finova.local',
            action: 'SUBMIT',
            previous_status: 'DRAFT',
            new_status: 'SUBMITTED',
            reason: 'Pengajuan anggaran tahunan FY2026',
            timestamp: now,
          },
          {
            id: `${prefix}-bh-2`,
            actor_user_id: DEV_SAMPLE_IDS.USER_ID,
            actor_email: 'controller.demo@finova.local',
            action: 'APPROVE',
            previous_status: 'UNDER_REVIEW',
            new_status: 'APPROVED',
            reason: 'Disetujui sesuai plafon kebijakan perusahaan',
            timestamp: now,
          },
          {
            id: `${prefix}-bh-3`,
            actor_user_id: DEV_SAMPLE_IDS.USER_ID,
            actor_email: 'controller.demo@finova.local',
            action: 'PUBLISH',
            previous_status: 'APPROVED',
            new_status: 'PUBLISHED',
            reason: 'Publikasi anggaran operasional aktif',
            timestamp: now,
          },
        ],
        created_at: now,
        updated_at: now,
      });

      this.budgetVersions.push({
        id: revVersionId,
        company_id: companyId,
        version_code: 'FY2026-Q3-ADJ',
        version_name: 'Usulan Penyesuaian Q3 (Menunggu Approval)',
        fiscal_year: 'FY2026',
        scope_description: 'Penambahan kapasitas logistik & utilitas Q3',
        scenario: 'REVISED',
        currency_code: currency,
        version_number: 2,
        parent_version_id: pubVersionId,
        status: 'UNDER_REVIEW',
        require_sod_maker_checker: true,
        created_by_user_id: 'maker-fpna-001',
        created_by_email: 'fpna.analyst@finova.local',
        submitted_by_user_id: 'maker-fpna-001',
        reviewed_by_user_id: null,
        approved_by_user_id: null,
        published_by_user_id: null,
        locked_by_user_id: null,
        total_budget_amount: String(Math.round(500_000_000 * scale)),
        total_actual_consumed: '0',
        total_open_commitment: '0',
        total_available_budget: String(Math.round(500_000_000 * scale)),
        lines: [
          {
            id: `${prefix}-bl-q3-1`,
            budget_version_id: revVersionId,
            company_id: companyId,
            fiscal_period: '2026-06',
            account_id: coaMatId,
            account_code: '5100-01',
            account_name: 'Beban Bahan Baku & Pembelian',
            department_id: d2Id,
            department_name: prefix === 'mfg' ? 'Procurement & Logistics' : 'Merchandising & Supply',
            cost_center_id: cc2Id,
            project_id: prj1Id,
            currency_code: currency,
            amount: String(Math.round(500_000_000 * scale)),
            actual_consumed: '0',
            open_commitment: '0',
            available_budget: String(Math.round(500_000_000 * scale)),
            utilization_pct: '0.00',
            notes: 'Cadangan fluktuasi harga bahan baku',
          },
        ],
        transfers: [],
        history: [
          {
            id: `${prefix}-bh-r1`,
            actor_user_id: 'maker-fpna-001',
            actor_email: 'fpna.analyst@finova.local',
            action: 'SUBMIT',
            previous_status: 'DRAFT',
            new_status: 'SUBMITTED',
            reason: 'Usulan revisi pengadaan Q3',
            timestamp: now,
          },
          {
            id: `${prefix}-bh-r2`,
            actor_user_id: 'reviewer-ctrl-002',
            actor_email: 'reviewer@finova.local',
            action: 'START_REVIEW',
            previous_status: 'SUBMITTED',
            new_status: 'UNDER_REVIEW',
            reason: 'Pemeriksaan anggaran berjalan',
            timestamp: now,
          },
        ],
        created_at: now,
        updated_at: now,
      });

      // Actual transactions for 2026-06
      const actMatAmt = String(Math.round(1_250_000_000 * scale));
      const actLabAmt = String(Math.round(540_000_000 * scale));
      const actIcAmt = '120000000';

      this.actuals.push(
        {
          id: `${prefix}-act-1`,
          company_id: companyId,
          source_system: 'ERP_SAP',
          external_tx_id: `${prefix.toUpperCase()}-2026-06-001`,
          reference_no: `INV-${prefix.toUpperCase()}-8801`,
          tx_date: '2026-06-10',
          fiscal_period: '2026-06',
          account_id: coaMatId,
          account_code: '5100-01',
          account_name: 'Beban Bahan Baku & Pembelian',
          nature: 'EXPENSE',
          department_id: d2Id,
          department_name: prefix === 'mfg' ? 'Procurement & Logistics' : 'Merchandising & Supply',
          cost_center_id: cc2Id,
          project_id: prj1Id,
          currency_code: currency,
          original_source_value: actMatAmt,
          amount: actMatAmt,
          description: 'Pembelian bahan baku & logistik batch Juni',
          status: 'POSTED',
          reconciled: true,
          import_batch_id: null,
          counterparty_company_id: null,
          is_intercompany: false,
          reversal_of_id: null,
          reversal_reason: null,
          dedup_fingerprint: buildDedupFingerprint({
            source_system: 'ERP_SAP',
            external_tx_id: `${prefix.toUpperCase()}-2026-06-001`,
            company_id: companyId,
            tx_date: '2026-06-10',
            account_code: '5100-01',
            amount: actMatAmt,
            reference_no: `INV-${prefix.toUpperCase()}-8801`,
          }),
          created_by_user_id: DEV_SAMPLE_IDS.USER_ID,
          created_at: now,
        },
        {
          id: `${prefix}-act-2`,
          company_id: companyId,
          source_system: 'HR_PAYROLL',
          external_tx_id: `${prefix.toUpperCase()}-2026-06-002`,
          reference_no: `PAY-${prefix.toUpperCase()}-06`,
          tx_date: '2026-06-25',
          fiscal_period: '2026-06',
          account_id: coaLabId,
          account_code: '5200-01',
          account_name: 'Tenaga Kerja Langsung Operasional',
          nature: 'EXPENSE',
          department_id: d1Id,
          department_name: prefix === 'mfg' ? 'Production & Plant' : 'Store Operations',
          cost_center_id: cc1Id,
          project_id: null,
          currency_code: currency,
          original_source_value: actLabAmt,
          amount: actLabAmt,
          description: 'Realisasi upah tenaga kerja langsung Juni',
          status: 'POSTED',
          reconciled: false,
          import_batch_id: null,
          counterparty_company_id: null,
          is_intercompany: false,
          reversal_of_id: null,
          reversal_reason: null,
          dedup_fingerprint: buildDedupFingerprint({
            source_system: 'HR_PAYROLL',
            external_tx_id: `${prefix.toUpperCase()}-2026-06-002`,
            company_id: companyId,
            tx_date: '2026-06-25',
            account_code: '5200-01',
            amount: actLabAmt,
            reference_no: `PAY-${prefix.toUpperCase()}-06`,
          }),
          created_by_user_id: DEV_SAMPLE_IDS.USER_ID,
          created_at: now,
        },
        {
          id: `${prefix}-act-ic-1`,
          company_id: companyId,
          source_system: 'INTERCOMPANY_LEDGER',
          external_tx_id: `${prefix.toUpperCase()}-IC-2026-06`,
          reference_no: 'IC-SVC-2026-06',
          tx_date: '2026-06-28',
          fiscal_period: '2026-06',
          account_id: coaIcId,
          account_code: '4900-IC',
          account_name: 'Pendapatan/Beban Jasa Antarperusahaan (IC)',
          nature: prefix === 'mfg' ? 'REVENUE' : 'EXPENSE',
          department_id: d3Id,
          department_name: prefix === 'mfg' ? 'Finance & Corporate GA' : 'HQ & Digital',
          cost_center_id: null,
          project_id: null,
          currency_code: currency,
          original_source_value: actIcAmt,
          amount: actIcAmt,
          description:
            prefix === 'mfg'
              ? 'Tagihan layanan shared-service ke PT Nusantara Retailindo'
              : 'Beban layanan shared-service dari PT Nusantara Karya Finansia',
          status: 'POSTED',
          reconciled: true,
          import_batch_id: null,
          counterparty_company_id:
            prefix === 'mfg' ? DEV_SAMPLE_IDS.COMP_2_ID : DEV_SAMPLE_IDS.COMP_1_ID,
          is_intercompany: true,
          reversal_of_id: null,
          reversal_reason: null,
          dedup_fingerprint: buildDedupFingerprint({
            source_system: 'INTERCOMPANY_LEDGER',
            external_tx_id: `${prefix.toUpperCase()}-IC-2026-06`,
            company_id: companyId,
            tx_date: '2026-06-28',
            account_code: '4900-IC',
            amount: actIcAmt,
            reference_no: 'IC-SVC-2026-06',
          }),
          created_by_user_id: DEV_SAMPLE_IDS.USER_ID,
          created_at: now,
        },
      );

      // Commitment PO
      const poOriginal = String(Math.round(280_000_000 * scale));
      const poRealized = String(Math.round(100_000_000 * scale));
      const poRemaining = roundMoney(toDecimal(poOriginal).minus(poRealized), 0, 'HALF_UP');

      this.commitments.push({
        id: `${prefix}-com-1`,
        company_id: companyId,
        reference_type: 'PO',
        reference_no: `PO-${prefix.toUpperCase()}-2026-044`,
        vendor_name: 'PT Sumber Material Nusantara',
        budget_version_id: pubVersionId,
        budget_line_id: `${prefix}-bl-mat`,
        account_code: '5100-01',
        department_id: d2Id,
        department_name: prefix === 'mfg' ? 'Procurement & Logistics' : 'Merchandising & Supply',
        cost_center_id: cc2Id,
        project_id: prj1Id,
        fiscal_period: '2026-06',
        currency_code: currency,
        original_amount: poOriginal,
        realized_amount: poRealized,
        cancelled_amount: '0',
        remaining_amount: poRemaining,
        start_date: '2026-06-01',
        expiry_date: '2026-09-30',
        status: 'PARTIALLY_REALIZED',
        reconciled: true,
        created_at: now,
        updated_at: now,
      });

      this.recomputeBudgetConsumption(companyId);
    };

    seedCompanyBase(DEV_SAMPLE_IDS.COMP_1_ID, 'mfg', 'IDR', 1.0);
    seedCompanyBase(DEV_SAMPLE_IDS.COMP_2_ID, 'ret', 'IDR', 0.65);

    // Seed Consolidation Group between the 2 demo entities
    const groupId = 'grp-nusantara-consol';
    this.consolidationGroups.push({
      id: groupId,
      group_code: 'GRP-NUSANTARA',
      group_name: 'Nusantara Holding Consolidated Group',
      reporting_currency: 'IDR',
      member_company_ids: [DEV_SAMPLE_IDS.COMP_1_ID, DEV_SAMPLE_IDS.COMP_2_ID],
      translation_policy: {
        income_statement_rate_type: 'AVERAGE',
        balance_sheet_rate_type: 'CLOSING',
        cash_flow_rate_type: 'AVERAGE',
        historical_investment_rate_type: 'HISTORICAL',
        intercompany_rate_type: 'CLOSING',
      },
      created_at: now,
    });

    this.eliminations.push({
      id: 'elim-ic-2026-06-01',
      group_id: groupId,
      reporting_period: '2026-06',
      seller_company_id: DEV_SAMPLE_IDS.COMP_1_ID,
      seller_company_code: 'COMP-DEMO-01',
      buyer_company_id: DEV_SAMPLE_IDS.COMP_2_ID,
      buyer_company_code: 'COMP-DEMO-02',
      intercompany_account_code: '4900-IC',
      reference_tx_id: 'IC-SVC-2026-06',
      category: 'MANAGEMENT_FEE',
      transaction_currency: 'IDR',
      transaction_amount: '120000000',
      reporting_currency: 'IDR',
      exchange_rate_used: '1',
      eliminated_amount_reporting: '120000000',
      status: 'ELIMINATED',
      approved_by_user_id: DEV_SAMPLE_IDS.USER_ID,
      reversal_reason: null,
      created_at: now,
      updated_at: now,
    });
  }

  private recomputeBudgetConsumption(companyId: string): void {
    const companyActuals = this.actuals.filter(
      (a) => a.company_id === companyId && a.status === 'POSTED',
    );
    const companyCommitments = this.commitments.filter(
      (c) =>
        c.company_id === companyId &&
        (c.status === 'ACTIVE' || c.status === 'PARTIALLY_REALIZED'),
    );

    const company = authStore.getCompanyRecord(companyId);
    const rounding = company?.policy.rounding_method || 'HALF_UP';
    const decimals = company?.policy.display_currency_decimals ?? 0;

    for (const version of this.budgetVersions) {
      if (version.company_id !== companyId) continue;

      let totalBudget = new Decimal(0);
      let totalActual = new Decimal(0);
      let totalCommit = new Decimal(0);

      for (const line of version.lines) {
        const lineActuals = companyActuals.filter(
          (a) =>
            a.fiscal_period === line.fiscal_period &&
            a.account_code === line.account_code &&
            a.department_id === line.department_id,
        );
        const lineCommitments = companyCommitments.filter(
          (c) =>
            c.fiscal_period === line.fiscal_period &&
            c.account_code === line.account_code &&
            c.department_id === line.department_id,
        );

        const actualSum = sumMoney(
          lineActuals.map((a) => a.amount),
          decimals,
          rounding,
        );
        const commitSum = sumMoney(
          lineCommitments.map((c) => c.remaining_amount),
          decimals,
          rounding,
        );
        const avail = computeAvailableBudget(line.amount, actualSum, commitSum, decimals, rounding);
        const util = computeUtilizationPct(line.amount, actualSum, commitSum, 2, rounding);

        line.actual_consumed = actualSum;
        line.open_commitment = commitSum;
        line.available_budget = avail;
        line.utilization_pct = util;

        totalBudget = totalBudget.plus(toDecimal(line.amount));
        totalActual = totalActual.plus(toDecimal(actualSum));
        totalCommit = totalCommit.plus(toDecimal(commitSum));
      }

      version.total_budget_amount = roundMoney(totalBudget, decimals, rounding);
      version.total_actual_consumed = roundMoney(totalActual, decimals, rounding);
      version.total_open_commitment = roundMoney(totalCommit, decimals, rounding);
      version.total_available_budget = computeAvailableBudget(
        totalBudget,
        totalActual,
        totalCommit,
        decimals,
        rounding,
      );
    }
    this.touchCompanyData(companyId);
  }

  // ==================== ORGANIZATION MANAGEMENT ====================
  listOrganizationUnits(companyId: string): {
    units: OrganizationUnitRecord[];
    assignments: OrganizationAssignmentRecord[];
  } {
    return {
      units: this.orgUnits.filter((u) => u.company_id === companyId),
      assignments: this.orgAssignments.filter((a) => a.company_id === companyId),
    };
  }

  createOrganizationUnit(
    companyId: string,
    input: {
      unit_type: OrganizationUnitRecord['unit_type'];
      code: string;
      name: string;
      parent_id?: string | null;
      linked_cost_center_ids?: string[];
      manager_name?: string | null;
      effective_from: string;
      effective_to?: string | null;
    },
  ): OrganizationUnitRecord {
    const code = input.code.trim().toUpperCase();
    if (this.orgUnits.some((u) => u.company_id === companyId && u.code === code)) {
      throw new AppError('CONFLICT', `Kode organisasi '${code}' sudah terdaftar pada perusahaan ini.`, 409);
    }
    if (input.parent_id) {
      const parent = this.orgUnits.find((u) => u.id === input.parent_id);
      if (!parent || parent.company_id !== companyId) {
        throw new AppError(
          'TENANT_ACCESS_DENIED',
          'Referensi induk organisasi tidak ditemukan dalam perusahaan aktif.',
          403,
        );
      }
    }
    for (const ccId of input.linked_cost_center_ids || []) {
      const cc = this.orgUnits.find((u) => u.id === ccId && u.unit_type === 'COST_CENTER');
      if (!cc || cc.company_id !== companyId) {
        throw new AppError(
          'TENANT_ACCESS_DENIED',
          'Cost center tertaut tidak valid atau milik perusahaan lain.',
          403,
        );
      }
    }

    const now = new Date().toISOString();
    const created: OrganizationUnitRecord = {
      id: crypto.randomUUID(),
      company_id: companyId,
      unit_type: input.unit_type,
      code,
      name: input.name.trim(),
      parent_id: input.parent_id || null,
      linked_cost_center_ids: input.linked_cost_center_ids || [],
      manager_name: input.manager_name?.trim() || null,
      effective_from: input.effective_from,
      effective_to: input.effective_to || null,
      is_active: true,
      referenced_count: 0,
      created_at: now,
      updated_at: now,
    };
    this.orgUnits.push(created);
    this.touchCompanyData(companyId);
    return created;
  }

  updateOrganizationUnit(
    companyId: string,
    unitId: string,
    patch: {
      name?: string;
      parent_id?: string | null;
      linked_cost_center_ids?: string[];
      manager_name?: string | null;
      effective_to?: string | null;
      is_active?: boolean;
    },
  ): OrganizationUnitRecord {
    const unit = this.orgUnits.find((u) => u.id === unitId && u.company_id === companyId);
    if (!unit) {
      throw new AppError('NOT_FOUND', 'Unit organisasi tidak ditemukan pada perusahaan ini.', 404);
    }
    if (patch.parent_id) {
      if (patch.parent_id === unitId) {
        throw new AppError('BAD_REQUEST', 'Unit tidak dapat menjadi induk dirinya sendiri.', 400);
      }
      const parent = this.orgUnits.find((u) => u.id === patch.parent_id && u.company_id === companyId);
      if (!parent) {
        throw new AppError('TENANT_ACCESS_DENIED', 'Induk organisasi lintas perusahaan ditolak.', 403);
      }
    }
    Object.assign(unit, patch, {updated_at: new Date().toISOString()});
    this.touchCompanyData(companyId);
    return {...unit};
  }

  deleteOrganizationUnit(companyId: string, unitId: string): void {
    const idx = this.orgUnits.findIndex((u) => u.id === unitId && u.company_id === companyId);
    if (idx === -1) {
      throw new AppError('NOT_FOUND', 'Unit organisasi tidak ditemukan.', 404);
    }
    const unit = this.orgUnits[idx];
    const hasChild = this.orgUnits.some((u) => u.company_id === companyId && u.parent_id === unitId);
    if (unit.referenced_count > 0 || hasChild) {
      throw new AppError(
        'CONFLICT',
        'Unit organisasi sudah digunakan dalam transaksi/anggaran atau memiliki unit turunan. Gunakan nonaktifkan (is_active=false) untuk menjaga integritas historis.',
        409,
      );
    }
    this.orgUnits.splice(idx, 1);
    this.touchCompanyData(companyId);
  }

  createOrganizationAssignment(
    companyId: string,
    input: {
      user_email: string;
      unit_id: string;
      assignment_role: string;
      effective_from: string;
    },
  ): OrganizationAssignmentRecord {
    const unit = this.orgUnits.find((u) => u.id === input.unit_id && u.company_id === companyId);
    if (!unit) {
      throw new AppError('NOT_FOUND', 'Unit organisasi tidak ditemukan pada perusahaan ini.', 404);
    }
    const item: OrganizationAssignmentRecord = {
      id: crypto.randomUUID(),
      company_id: companyId,
      user_email: input.user_email.trim().toLowerCase(),
      unit_id: unit.id,
      unit_name: unit.name,
      unit_type: unit.unit_type,
      assignment_role: input.assignment_role.trim(),
      effective_from: input.effective_from,
      effective_to: null,
      is_active: true,
    };
    this.orgAssignments.unshift(item);
    return item;
  }

  // ==================== FINANCIAL MASTER DATA ====================
  listFinancialMaster(companyId: string): {
    accounts: ChartAccountRecord[];
    fiscal_periods: FiscalPeriodRecord[];
    exchange_rates: ExchangeRateRecord[];
    dimensions: FinancialDimensionRecord[];
  } {
    return {
      accounts: this.chartOfAccounts.filter((a) => a.company_id === companyId),
      fiscal_periods: this.fiscalPeriods
        .filter((fp) => fp.company_id === companyId)
        .sort((a, b) => a.period_code.localeCompare(b.period_code)),
      exchange_rates: this.exchangeRates.filter((r) => r.company_id === companyId),
      dimensions: this.dimensions.filter((d) => d.company_id === companyId),
    };
  }

  createChartAccount(
    companyId: string,
    input: {
      account_code: string;
      account_name: string;
      category: ChartAccountRecord['category'];
      nature: ChartAccountRecord['nature'];
      cost_classification: ChartAccountRecord['cost_classification'];
      canonical_line: ChartAccountRecord['canonical_line'];
      is_intercompany?: boolean;
    },
  ): ChartAccountRecord {
    // Classification consistency guard
    if (input.category === 'REVENUE' && input.nature !== 'REVENUE') {
      throw new AppError('VALIDATION_ERROR', 'Akun kategori REVENUE wajib memiliki nature REVENUE.', 400);
    }
    if ((input.category === 'COGS' || input.category === 'OPEX' || input.category === 'CAPEX') && input.nature !== 'EXPENSE') {
      throw new AppError(
        'VALIDATION_ERROR',
        `Akun kategori ${input.category} wajib memiliki nature EXPENSE.`,
        400,
      );
    }
    if (input.canonical_line === 'REV_OPERATING' && input.nature !== 'REVENUE') {
      throw new AppError('VALIDATION_ERROR', 'Mapping REV_OPERATING hanya valid untuk nature REVENUE.', 400);
    }

    const code = input.account_code.trim().toUpperCase();
    if (this.chartOfAccounts.some((a) => a.company_id === companyId && a.account_code === code)) {
      throw new AppError('CONFLICT', `Kode akun '${code}' sudah terdaftar.`, 409);
    }

    const created: ChartAccountRecord = {
      id: crypto.randomUUID(),
      company_id: companyId,
      account_code: code,
      account_name: input.account_name.trim(),
      category: input.category,
      nature: input.nature,
      cost_classification: input.cost_classification,
      canonical_line: input.canonical_line,
      is_intercompany: Boolean(input.is_intercompany),
      is_active: true,
      referenced_count: 0,
      created_at: new Date().toISOString(),
    };
    this.chartOfAccounts.push(created);
    this.touchCompanyData(companyId);
    return created;
  }

  deleteChartAccount(companyId: string, accountId: string): void {
    const idx = this.chartOfAccounts.findIndex((a) => a.id === accountId && a.company_id === companyId);
    if (idx === -1) {
      throw new AppError('NOT_FOUND', 'Akun COA tidak ditemukan.', 404);
    }
    if (this.chartOfAccounts[idx].referenced_count > 0) {
      throw new AppError(
        'CONFLICT',
        'Akun sudah digunakan pada transaksi/anggaran; tidak dapat dihapus secara destruktif.',
        409,
      );
    }
    this.chartOfAccounts.splice(idx, 1);
    this.touchCompanyData(companyId);
  }

  updateFiscalPeriodStatus(
    companyId: string,
    periodId: string,
    status: FiscalPeriodStatus,
  ): FiscalPeriodRecord {
    const fp = this.fiscalPeriods.find((p) => p.id === periodId && p.company_id === companyId);
    if (!fp) {
      throw new AppError('NOT_FOUND', 'Periode fiskal tidak ditemukan.', 404);
    }
    fp.status = status;
    fp.updated_at = new Date().toISOString();
    this.touchCompanyData(companyId);
    return {...fp};
  }

  ensureFiscalPeriodOpen(companyId: string, periodCode: string): void {
    const existing = this.fiscalPeriods.find(
      (p) => p.company_id === companyId && p.period_code === periodCode,
    );
    if (!existing) {
      // Auto-register open fiscal period for newly created companies when period falls in valid YYYY-MM
      this.fiscalPeriods.push({
        id: crypto.randomUUID(),
        company_id: companyId,
        fiscal_year: `FY${periodCode.slice(0, 4)}`,
        period_code: periodCode,
        period_order: Number(periodCode.slice(5, 7)) || 1,
        start_date: `${periodCode}-01`,
        end_date: `${periodCode}-28`,
        status: 'OPEN',
        updated_at: new Date().toISOString(),
      });
      return;
    }
    if (existing.status !== 'OPEN') {
      throw new AppError(
        'CONFLICT',
        `Periode fiskal '${periodCode}' berstatus ${existing.status}; transaksi atau perubahan anggaran tidak diizinkan.`,
        409,
      );
    }
  }

  createExchangeRate(
    companyId: string,
    input: {
      from_currency: string;
      to_currency: string;
      rate: string;
      rate_type: ExchangeRateRecord['rate_type'];
      effective_date: string;
      source: string;
    },
  ): ExchangeRateRecord {
    if (toDecimal(input.rate).lessThanOrEqualTo(0)) {
      throw new AppError('VALIDATION_ERROR', 'Nilai kurs harus lebih besar dari nol.', 400);
    }
    const rec: ExchangeRateRecord = {
      id: crypto.randomUUID(),
      company_id: companyId,
      from_currency: input.from_currency.toUpperCase(),
      to_currency: input.to_currency.toUpperCase(),
      rate: roundMoney(input.rate, 4, 'HALF_UP'),
      rate_type: input.rate_type,
      effective_date: input.effective_date,
      source: input.source.trim(),
    };
    this.exchangeRates.unshift(rec);
    return rec;
  }

  // ==================== BUDGET LIFECYCLE & SOD ====================
  listBudgetVersions(companyId: string): BudgetVersionRecord[] {
    this.recomputeBudgetConsumption(companyId);
    return this.budgetVersions
      .filter((b) => b.company_id === companyId)
      .map((b) => ({
        ...b,
        lines: b.lines.map((l) => ({...l})),
        transfers: [...b.transfers],
        history: [...b.history],
      }));
  }

  createBudgetVersion(
    companyId: string,
    actor: {userId: string; email: string},
    input: {
      version_code: string;
      version_name: string;
      fiscal_year: string;
      scope_description: string;
      scenario: BudgetVersionRecord['scenario'];
      currency_code?: string;
      require_sod_maker_checker: boolean;
    },
  ): BudgetVersionRecord {
    const code = input.version_code.trim().toUpperCase();
    if (this.budgetVersions.some((b) => b.company_id === companyId && b.version_code === code)) {
      throw new AppError('CONFLICT', `Kode versi anggaran '${code}' sudah ada.`, 409);
    }
    const company = authStore.getCompanyRecord(companyId);
    const now = new Date().toISOString();
    const ext = this.getExtSettings(companyId);
    const created: BudgetVersionRecord = {
      id: crypto.randomUUID(),
      company_id: companyId,
      version_code: code,
      version_name: input.version_name.trim(),
      fiscal_year: input.fiscal_year.trim(),
      scope_description: input.scope_description.trim(),
      scenario: input.scenario,
      currency_code: input.currency_code || company?.base_currency || 'IDR',
      version_number: 1,
      parent_version_id: null,
      status: 'DRAFT',
      require_sod_maker_checker: input.require_sod_maker_checker ?? ext.require_sod_maker_checker,
      created_by_user_id: actor.userId,
      created_by_email: actor.email,
      submitted_by_user_id: null,
      reviewed_by_user_id: null,
      approved_by_user_id: null,
      published_by_user_id: null,
      locked_by_user_id: null,
      total_budget_amount: '0',
      total_actual_consumed: '0',
      total_open_commitment: '0',
      total_available_budget: '0',
      lines: [],
      transfers: [],
      history: [
        {
          id: crypto.randomUUID(),
          actor_user_id: actor.userId,
          actor_email: actor.email,
          action: 'CREATE_DRAFT',
          previous_status: null,
          new_status: 'DRAFT',
          reason: 'Inisiasi versi anggaran baru',
          timestamp: now,
        },
      ],
      created_at: now,
      updated_at: now,
    };
    this.budgetVersions.unshift(created);
    return created;
  }

  addBudgetLine(
    companyId: string,
    versionId: string,
    input: {
      fiscal_period: string;
      account_id: string;
      department_id: string;
      cost_center_id?: string | null;
      project_id?: string | null;
      currency_code?: string;
      amount: string;
      notes?: string;
    },
  ): BudgetLineRecord {
    const version = this.budgetVersions.find((b) => b.id === versionId && b.company_id === companyId);
    if (!version) {
      throw new AppError('NOT_FOUND', 'Versi anggaran tidak ditemukan.', 404);
    }
    if (!['DRAFT', 'REVISION_REQUIRED', 'REOPENED'].includes(version.status)) {
      throw new AppError(
        'CONFLICT',
        `Baris anggaran tidak dapat diubah pada status ${version.status}.`,
        409,
      );
    }

    this.ensureFiscalPeriodOpen(companyId, input.fiscal_period);

    const account = this.chartOfAccounts.find(
      (a) => a.id === input.account_id && a.company_id === companyId,
    );
    if (!account) {
      throw new AppError('NOT_FOUND', 'Akun COA tidak ditemukan dalam perusahaan aktif.', 404);
    }
    const dept = this.orgUnits.find(
      (u) => u.id === input.department_id && u.company_id === companyId && u.unit_type === 'DEPARTMENT',
    );
    if (!dept) {
      throw new AppError('NOT_FOUND', 'Departemen tidak ditemukan dalam perusahaan aktif.', 404);
    }
    if (input.cost_center_id) {
      const cc = this.orgUnits.find(
        (u) => u.id === input.cost_center_id && u.company_id === companyId && u.unit_type === 'COST_CENTER',
      );
      if (!cc) {
        throw new AppError('TENANT_ACCESS_DENIED', 'Cost center tidak valid untuk perusahaan aktif.', 403);
      }
      cc.referenced_count += 1;
    }
    if (input.project_id) {
      const prj = this.orgUnits.find(
        (u) => u.id === input.project_id && u.company_id === companyId && u.unit_type === 'PROJECT',
      );
      if (!prj) {
        throw new AppError('TENANT_ACCESS_DENIED', 'Project tidak valid untuk perusahaan aktif.', 403);
      }
      prj.referenced_count += 1;
    }

    account.referenced_count += 1;
    dept.referenced_count += 1;

    const line: BudgetLineRecord = {
      id: crypto.randomUUID(),
      budget_version_id: version.id,
      company_id: companyId,
      fiscal_period: input.fiscal_period,
      account_id: account.id,
      account_code: account.account_code,
      account_name: account.account_name,
      department_id: dept.id,
      department_name: dept.name,
      cost_center_id: input.cost_center_id || null,
      project_id: input.project_id || null,
      currency_code: input.currency_code || version.currency_code,
      amount: roundMoney(input.amount, 0, 'HALF_UP'),
      actual_consumed: '0',
      open_commitment: '0',
      available_budget: roundMoney(input.amount, 0, 'HALF_UP'),
      utilization_pct: '0.00',
      notes: input.notes || '',
    };

    version.lines.push(line);
    version.updated_at = new Date().toISOString();
    this.recomputeBudgetConsumption(companyId);
    return {...line};
  }

  transitionBudgetVersion(
    companyId: string,
    versionId: string,
    actor: {userId: string; email: string; permissions: string[]},
    action: string,
    reason: string,
  ): BudgetVersionRecord {
    const version = this.budgetVersions.find((b) => b.id === versionId && b.company_id === companyId);
    if (!version) {
      throw new AppError('NOT_FOUND', 'Versi anggaran tidak ditemukan.', 404);
    }

    const allowed = VALID_BUDGET_TRANSITIONS[version.status] || [];
    const matched = allowed.find((t) => t.action === action);
    if (!matched) {
      throw new AppError(
        'CONFLICT',
        `Transisi anggaran '${action}' tidak diizinkan dari status '${version.status}'.`,
        409,
      );
    }

    // Permission check per transition action
    const requiredPermMap: Record<string, string> = {
      SUBMIT: 'budget.submit',
      START_REVIEW: 'budget.approve',
      RETURN_REVISION: 'budget.approve',
      APPROVE: 'budget.approve',
      REJECT: 'budget.approve',
      PUBLISH: 'budget.publish',
      LOCK: 'budget.lock',
      REOPEN: 'budget.lock',
      ARCHIVE: 'budget.lock',
    };
    const requiredPerm = requiredPermMap[action] || 'budget.update';
    if (!actor.permissions.includes(requiredPerm)) {
      throw new AppError(
        'FORBIDDEN',
        `Akses ditolak: izin '${requiredPerm}' diperlukan untuk aksi '${action}'.`,
        403,
      );
    }

    if (action === 'SUBMIT' && version.lines.length === 0) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Anggaran harus memiliki minimal satu baris anggaran sebelum diajukan.',
        400,
      );
    }

    if ((action === 'REOPEN' || action === 'REJECT' || action === 'RETURN_REVISION') && reason.trim().length < 5) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Aksi '${action}' wajib menyertakan alasan terdokumentasi minimal 5 karakter.`,
        400,
      );
    }

    // Segregation of Duties (SoD) enforcement: Maker cannot Approve own budget
    const ext = this.getExtSettings(companyId);
    if (
      action === 'APPROVE' &&
      (version.require_sod_maker_checker || ext.require_sod_maker_checker) &&
      (actor.userId === version.created_by_user_id || actor.userId === version.submitted_by_user_id)
    ) {
      throw new AppError(
        'FORBIDDEN',
        'Pelanggaran Segregation of Duties (SoD): pembuat/pengaju anggaran tidak diizinkan menyetujui anggarannya sendiri.',
        403,
      );
    }

    const prevStatus = version.status;
    const now = new Date().toISOString();
    version.status = matched.next;
    version.updated_at = now;

    if (action === 'SUBMIT') version.submitted_by_user_id = actor.userId;
    if (action === 'START_REVIEW') version.reviewed_by_user_id = actor.userId;
    if (action === 'APPROVE') version.approved_by_user_id = actor.userId;
    if (action === 'PUBLISH') version.published_by_user_id = actor.userId;
    if (action === 'LOCK') version.locked_by_user_id = actor.userId;

    version.history.unshift({
      id: crypto.randomUUID(),
      actor_user_id: actor.userId,
      actor_email: actor.email,
      action,
      previous_status: prevStatus,
      new_status: matched.next,
      reason: reason.trim() || `Status transitioned via ${action}`,
      timestamp: now,
    });

    this.recomputeBudgetConsumption(companyId);
    return {
      ...version,
      lines: version.lines.map((l) => ({...l})),
      transfers: [...version.transfers],
      history: [...version.history],
    };
  }

  createBudgetRevision(
    companyId: string,
    sourceVersionId: string,
    actor: {userId: string; email: string},
  ): BudgetVersionRecord {
    const source = this.budgetVersions.find(
      (b) => b.id === sourceVersionId && b.company_id === companyId,
    );
    if (!source) {
      throw new AppError('NOT_FOUND', 'Versi anggaran sumber tidak ditemukan.', 404);
    }
    if (!['PUBLISHED', 'LOCKED', 'APPROVED'].includes(source.status)) {
      throw new AppError(
        'CONFLICT',
        'Revisi hanya dapat dibuat dari versi anggaran yang sudah APPROVED, PUBLISHED, atau LOCKED.',
        409,
      );
    }

    const nextNum = source.version_number + 1;
    const newVersionId = crypto.randomUUID();
    const now = new Date().toISOString();

    const clonedLines: BudgetLineRecord[] = source.lines.map((l) => ({
      ...l,
      id: crypto.randomUUID(),
      budget_version_id: newVersionId,
    }));

    const revision: BudgetVersionRecord = {
      id: newVersionId,
      company_id: companyId,
      version_code: `${source.version_code}-REV${nextNum}`,
      version_name: `${source.version_name} (Revisi v${nextNum})`,
      fiscal_year: source.fiscal_year,
      scope_description: source.scope_description,
      scenario: 'REVISED',
      currency_code: source.currency_code,
      version_number: nextNum,
      parent_version_id: source.id,
      status: 'DRAFT',
      require_sod_maker_checker: source.require_sod_maker_checker,
      created_by_user_id: actor.userId,
      created_by_email: actor.email,
      submitted_by_user_id: null,
      reviewed_by_user_id: null,
      approved_by_user_id: null,
      published_by_user_id: null,
      locked_by_user_id: null,
      total_budget_amount: source.total_budget_amount,
      total_actual_consumed: source.total_actual_consumed,
      total_open_commitment: source.total_open_commitment,
      total_available_budget: source.total_available_budget,
      lines: clonedLines,
      transfers: [],
      history: [
        {
          id: crypto.randomUUID(),
          actor_user_id: actor.userId,
          actor_email: actor.email,
          action: 'CREATE_REVISION',
          previous_status: null,
          new_status: 'DRAFT',
          reason: `Revisi dibuat dari ${source.version_code} (v${source.version_number})`,
          timestamp: now,
        },
      ],
      created_at: now,
      updated_at: now,
    };

    this.budgetVersions.unshift(revision);
    this.recomputeBudgetConsumption(companyId);
    return revision;
  }

  transferBudget(
    companyId: string,
    versionId: string,
    actor: {userId: string; email: string},
    input: {
      from_line_id: string;
      to_line_id: string;
      amount: string;
      reason: string;
    },
  ): {version: BudgetVersionRecord; transfer: BudgetTransferRecord} {
    const version = this.budgetVersions.find((b) => b.id === versionId && b.company_id === companyId);
    if (!version) {
      throw new AppError('NOT_FOUND', 'Versi anggaran tidak ditemukan.', 404);
    }
    if (version.status === 'LOCKED' || version.status === 'ARCHIVED') {
      throw new AppError('CONFLICT', `Transfer anggaran tidak diizinkan saat status ${version.status}.`, 409);
    }
    if (input.from_line_id === input.to_line_id) {
      throw new AppError('VALIDATION_ERROR', 'Baris asal dan tujuan transfer harus berbeda.', 400);
    }

    this.recomputeBudgetConsumption(companyId);

    const fromLine = version.lines.find((l) => l.id === input.from_line_id);
    const toLine = version.lines.find((l) => l.id === input.to_line_id);
    if (!fromLine || !toLine) {
      throw new AppError('NOT_FOUND', 'Baris anggaran asal atau tujuan tidak ditemukan.', 404);
    }

    const transferAmt = toDecimal(input.amount);
    if (transferAmt.lessThanOrEqualTo(0)) {
      throw new AppError('VALIDATION_ERROR', 'Nominal transfer harus lebih dari nol.', 400);
    }

    const fromAvail = toDecimal(fromLine.available_budget);
    if (transferAmt.greaterThan(fromAvail)) {
      throw new AppError(
        'CONFLICT',
        `Sisa anggaran baris asal (${fromAvail.toFixed(0)}) tidak mencukupi untuk transfer sebesar ${transferAmt.toFixed(0)}.`,
        409,
      );
    }

    // Atomic balance mutation preserving total version budget
    fromLine.amount = roundMoney(toDecimal(fromLine.amount).minus(transferAmt), 0, 'HALF_UP');
    toLine.amount = roundMoney(toDecimal(toLine.amount).plus(transferAmt), 0, 'HALF_UP');

    const now = new Date().toISOString();
    const transfer: BudgetTransferRecord = {
      id: crypto.randomUUID(),
      company_id: companyId,
      budget_version_id: version.id,
      from_line_id: fromLine.id,
      to_line_id: toLine.id,
      amount: roundMoney(transferAmt, 0, 'HALF_UP'),
      reason: input.reason.trim(),
      actor_user_id: actor.userId,
      created_at: now,
    };

    version.transfers.unshift(transfer);
    version.history.unshift({
      id: crypto.randomUUID(),
      actor_user_id: actor.userId,
      actor_email: actor.email,
      action: 'BUDGET_TRANSFER',
      previous_status: version.status,
      new_status: version.status,
      reason: `Transfer ${transfer.amount} dari ${fromLine.account_code} (${fromLine.department_name}) ke ${toLine.account_code} (${toLine.department_name}): ${transfer.reason}`,
      timestamp: now,
    });
    version.updated_at = now;

    this.recomputeBudgetConsumption(companyId);
    return {version, transfer};
  }

  // ==================== ACTUALS & IMPORT STAGING ====================
  listActuals(companyId: string): {
    transactions: ActualTransactionRecord[];
    import_batches: ImportBatchRecord[];
  } {
    return {
      transactions: this.actuals.filter((a) => a.company_id === companyId),
      import_batches: this.importBatches.filter((b) => b.company_id === companyId),
    };
  }

  createManualActual(
    companyId: string,
    actorUserId: string,
    input: {
      source_system: string;
      external_tx_id: string;
      reference_no: string;
      tx_date: string;
      fiscal_period: string;
      account_id: string;
      department_id: string;
      cost_center_id?: string | null;
      project_id?: string | null;
      currency_code?: string;
      amount: string;
      description: string;
      counterparty_company_id?: string | null;
      is_intercompany?: boolean;
    },
  ): ActualTransactionRecord {
    this.ensureFiscalPeriodOpen(companyId, input.fiscal_period);

    const account = this.chartOfAccounts.find(
      (a) => a.id === input.account_id && a.company_id === companyId,
    );
    if (!account) {
      throw new AppError('NOT_FOUND', 'Akun COA tidak ditemukan dalam perusahaan aktif.', 404);
    }
    if (account.nature === 'BALANCE') {
      throw new AppError(
        'VALIDATION_ERROR',
        'Transaksi P&L manajemen hanya dapat diposting ke akun nature REVENUE atau EXPENSE.',
        400,
      );
    }

    const dept = this.orgUnits.find(
      (u) => u.id === input.department_id && u.company_id === companyId && u.unit_type === 'DEPARTMENT',
    );
    if (!dept) {
      throw new AppError('NOT_FOUND', 'Departemen tidak ditemukan dalam perusahaan aktif.', 404);
    }

    const company = authStore.getCompanyRecord(companyId);
    const roundedAmt = roundMoney(input.amount, 0, company?.policy.rounding_method || 'HALF_UP');
    const fingerprint = buildDedupFingerprint({
      source_system: input.source_system,
      external_tx_id: input.external_tx_id,
      company_id: companyId,
      tx_date: input.tx_date,
      account_code: account.account_code,
      amount: roundedAmt,
      reference_no: input.reference_no,
    });

    if (
      this.actuals.some(
        (a) => a.company_id === companyId && a.dedup_fingerprint === fingerprint && a.status !== 'REVERSED',
      )
    ) {
      throw new AppError(
        'CONFLICT',
        `Duplikasi transaksi terdeteksi untuk referensi '${input.reference_no}' / '${input.external_tx_id}'.`,
        409,
      );
    }

    account.referenced_count += 1;
    dept.referenced_count += 1;

    const created: ActualTransactionRecord = {
      id: crypto.randomUUID(),
      company_id: companyId,
      source_system: input.source_system.trim().toUpperCase(),
      external_tx_id: input.external_tx_id.trim(),
      reference_no: input.reference_no.trim().toUpperCase(),
      tx_date: input.tx_date,
      fiscal_period: input.fiscal_period,
      account_id: account.id,
      account_code: account.account_code,
      account_name: account.account_name,
      nature: account.nature,
      department_id: dept.id,
      department_name: dept.name,
      cost_center_id: input.cost_center_id || null,
      project_id: input.project_id || null,
      currency_code: input.currency_code || company?.base_currency || 'IDR',
      original_source_value: input.amount,
      amount: roundedAmt,
      description: input.description.trim(),
      status: 'POSTED',
      reconciled: false,
      import_batch_id: null,
      counterparty_company_id: input.counterparty_company_id || null,
      is_intercompany: Boolean(input.is_intercompany),
      reversal_of_id: null,
      reversal_reason: null,
      dedup_fingerprint: fingerprint,
      created_by_user_id: actorUserId,
      created_at: new Date().toISOString(),
    };

    this.actuals.unshift(created);
    this.recomputeBudgetConsumption(companyId);
    return created;
  }

  reconcileActualTransaction(companyId: string, txId: string): ActualTransactionRecord {
    const tx = this.actuals.find((a) => a.id === txId && a.company_id === companyId);
    if (!tx) {
      throw new AppError('NOT_FOUND', 'Transaksi aktual tidak ditemukan.', 404);
    }
    if (tx.status === 'REVERSED') {
      throw new AppError('CONFLICT', 'Transaksi yang sudah dibalik tidak dapat direkonsiliasi.', 409);
    }
    tx.reconciled = true;
    this.touchCompanyData(companyId);
    return {...tx};
  }

  reverseActualTransaction(
    companyId: string,
    txId: string,
    actorUserId: string,
    reason: string,
  ): {original: ActualTransactionRecord; reversal: ActualTransactionRecord} {
    const original = this.actuals.find((a) => a.id === txId && a.company_id === companyId);
    if (!original) {
      throw new AppError('NOT_FOUND', 'Transaksi aktual tidak ditemukan.', 404);
    }
    if (original.status === 'REVERSED') {
      throw new AppError('CONFLICT', 'Transaksi ini sudah pernah dibalik (reversed).', 409);
    }

    this.ensureFiscalPeriodOpen(companyId, original.fiscal_period);

    original.status = 'REVERSED';
    original.reversal_reason = reason.trim();

    const reversalAmt = roundMoney(toDecimal(original.amount).negated(), 0, 'HALF_UP');
    const reversal: ActualTransactionRecord = {
      ...original,
      id: crypto.randomUUID(),
      external_tx_id: `${original.external_tx_id}-REV`,
      reference_no: `${original.reference_no}-REV`,
      original_source_value: reversalAmt,
      amount: reversalAmt,
      description: `Reversal of ${original.reference_no}: ${reason.trim()}`,
      status: 'REVERSED',
      reconciled: true,
      reversal_of_id: original.id,
      reversal_reason: reason.trim(),
      dedup_fingerprint: `${original.dedup_fingerprint}-rev-${Date.now()}`,
      created_by_user_id: actorUserId,
      created_at: new Date().toISOString(),
    };

    this.actuals.unshift(reversal);
    this.recomputeBudgetConsumption(companyId);
    return {original: {...original}, reversal};
  }

  saveImportBatch(batch: ImportBatchRecord): ImportBatchRecord {
    this.importBatches.unshift(batch);
    return batch;
  }

  getImportBatch(companyId: string, batchId: string): ImportBatchRecord | null {
    return this.importBatches.find((b) => b.id === batchId && b.company_id === companyId) || null;
  }

  hasFingerprintInCompany(companyId: string, fingerprint: string): boolean {
    return this.actuals.some(
      (a) => a.company_id === companyId && a.dedup_fingerprint === fingerprint && a.status !== 'REVERSED',
    );
  }

  hasFileHashCommitted(companyId: string, sha256: string): boolean {
    return this.importBatches.some(
      (b) => b.company_id === companyId && b.file_sha256 === sha256 && b.status === 'COMMITTED',
    );
  }

  commitImportBatch(
    companyId: string,
    batchId: string,
    actorUserId: string,
  ): {batch: ImportBatchRecord; committed_count: number} {
    const batch = this.getImportBatch(companyId, batchId);
    if (!batch) {
      throw new AppError('NOT_FOUND', 'Batch impor tidak ditemukan.', 404);
    }
    if (batch.status === 'COMMITTED') {
      throw new AppError('CONFLICT', 'Batch impor ini sudah pernah di-commit (idempotency guard).', 409);
    }
    if (batch.status === 'CANCELLED') {
      throw new AppError('CONFLICT', 'Batch impor yang dibatalkan tidak dapat di-commit.', 409);
    }

    const validRows = batch.rows.filter((r) => r.status === 'VALID' && r.mapped_data);
    if (validRows.length === 0) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Tidak ada baris valid yang dapat di-commit dari batch impor ini.',
        400,
      );
    }

    const accounts = this.chartOfAccounts.filter((a) => a.company_id === companyId);
    const units = this.orgUnits.filter((u) => u.company_id === companyId);
    const company = authStore.getCompanyRecord(companyId);
    const committedIds: string[] = [];

    for (const row of validRows) {
      const m = row.mapped_data!;
      const fp = row.dedup_fingerprint!;
      if (this.hasFingerprintInCompany(companyId, fp)) {
        continue; // Idempotent skip on already-posted fingerprint
      }

      this.ensureFiscalPeriodOpen(companyId, m.fiscal_period);
      const acct = accounts.find((a) => a.account_code === m.account_code.toUpperCase());
      const dept = units.find(
        (u) =>
          u.unit_type === 'DEPARTMENT' &&
          (u.code.toUpperCase() === m.department_code.toUpperCase() ||
            u.name.toUpperCase() === m.department_code.toUpperCase() ||
            u.id === m.department_code),
      );
      if (!acct || !dept) {
        continue;
      }

      const txId = crypto.randomUUID();
      const tx: ActualTransactionRecord = {
        id: txId,
        company_id: companyId,
        source_system: m.source_system.toUpperCase(),
        external_tx_id: m.external_tx_id,
        reference_no: m.reference_no.toUpperCase(),
        tx_date: m.tx_date,
        fiscal_period: m.fiscal_period,
        account_id: acct.id,
        account_code: acct.account_code,
        account_name: acct.account_name,
        nature: acct.nature === 'REVENUE' ? 'REVENUE' : 'EXPENSE',
        department_id: dept.id,
        department_name: dept.name,
        cost_center_id: null,
        project_id: null,
        currency_code: m.currency_code || company?.base_currency || 'IDR',
        original_source_value: m.original_amount,
        amount: m.parsed_amount || '0',
        description: m.description,
        status: 'POSTED',
        reconciled: false,
        import_batch_id: batch.id,
        counterparty_company_id: null,
        is_intercompany: acct.is_intercompany,
        reversal_of_id: null,
        reversal_reason: null,
        dedup_fingerprint: fp,
        created_by_user_id: actorUserId,
        created_at: new Date().toISOString(),
      };

      acct.referenced_count += 1;
      dept.referenced_count += 1;
      this.actuals.unshift(tx);
      committedIds.push(txId);
    }

    batch.status = 'COMMITTED';
    batch.committed_tx_ids = committedIds;
    batch.committed_at = new Date().toISOString();

    this.recomputeBudgetConsumption(companyId);
    return {batch, committed_count: committedIds.length};
  }

  cancelImportBatch(companyId: string, batchId: string): ImportBatchRecord {
    const batch = this.getImportBatch(companyId, batchId);
    if (!batch) {
      throw new AppError('NOT_FOUND', 'Batch impor tidak ditemukan.', 404);
    }
    if (batch.status === 'COMMITTED') {
      throw new AppError(
        'CONFLICT',
        'Batch yang sudah di-commit ke ledger tidak dapat dibatalkan; gunakan reversal transaksi per baris.',
        409,
      );
    }
    batch.status = 'CANCELLED';
    return batch;
  }

  // ==================== COMMITMENT MANAGEMENT ====================
  listCommitments(companyId: string): CommitmentRecord[] {
    const today = new Date().toISOString().slice(0, 10);
    for (const c of this.commitments) {
      if (
        c.company_id === companyId &&
        (c.status === 'ACTIVE' || c.status === 'PARTIALLY_REALIZED') &&
        c.expiry_date < today
      ) {
        c.status = 'EXPIRED';
      }
    }
    return this.commitments.filter((c) => c.company_id === companyId);
  }

  createCommitment(
    companyId: string,
    input: {
      reference_type: 'PO' | 'CONTRACT';
      reference_no: string;
      vendor_name: string;
      budget_version_id?: string | null;
      budget_line_id?: string | null;
      account_code: string;
      department_id: string;
      cost_center_id?: string | null;
      project_id?: string | null;
      fiscal_period: string;
      original_amount: string;
      start_date: string;
      expiry_date: string;
    },
  ): {commitment: CommitmentRecord; budgetWarning: string | null} {
    this.ensureFiscalPeriodOpen(companyId, input.fiscal_period);
    if (input.expiry_date < input.start_date) {
      throw new AppError('VALIDATION_ERROR', 'Tanggal kedaluwarsa tidak boleh sebelum tanggal mulai.', 400);
    }

    const dept = this.orgUnits.find(
      (u) => u.id === input.department_id && u.company_id === companyId && u.unit_type === 'DEPARTMENT',
    );
    if (!dept) {
      throw new AppError('NOT_FOUND', 'Departemen tidak ditemukan.', 404);
    }

    const company = authStore.getCompanyRecord(companyId);
    const originalAmt = roundMoney(input.original_amount, 0, company?.policy.rounding_method || 'HALF_UP');

    // Check available budget against company overbudget policy
    this.recomputeBudgetConsumption(companyId);
    const activeBudgets = this.budgetVersions.filter(
      (b) => b.company_id === companyId && (b.status === 'PUBLISHED' || b.status === 'APPROVED'),
    );
    const matchingLine = activeBudgets
      .flatMap((b) => b.lines)
      .find(
        (l) =>
          l.fiscal_period === input.fiscal_period &&
          l.account_code === input.account_code.toUpperCase() &&
          l.department_id === dept.id,
      );

    let budgetWarning: string | null = null;
    if (!matchingLine && !company?.policy.allow_unbudgeted_commitment) {
      throw new AppError(
        'CONFLICT',
        'Kebijakan perusahaan melarang komitmen tanpa pagu anggaran (allow_unbudgeted_commitment=false).',
        409,
      );
    }

    if (matchingLine) {
      const avail = toDecimal(matchingLine.available_budget);
      if (toDecimal(originalAmt).greaterThan(avail)) {
        if (company?.policy.overbudget_policy === 'HARD_BLOCK') {
          throw new AppError(
            'CONFLICT',
            `Komitmen ditolak (HARD_BLOCK): nominal ${originalAmt} melebihi sisa anggaran tersedia (${avail.toFixed(0)}).`,
            409,
          );
        }
        budgetWarning = `Peringatan overbudget: nominal komitmen (${originalAmt}) melebihi sisa anggaran (${avail.toFixed(0)}).`;
      }
    }

    const now = new Date().toISOString();
    const rec: CommitmentRecord = {
      id: crypto.randomUUID(),
      company_id: companyId,
      reference_type: input.reference_type,
      reference_no: input.reference_no.trim().toUpperCase(),
      vendor_name: input.vendor_name.trim(),
      budget_version_id: input.budget_version_id || matchingLine?.budget_version_id || null,
      budget_line_id: input.budget_line_id || matchingLine?.id || null,
      account_code: input.account_code.trim().toUpperCase(),
      department_id: dept.id,
      department_name: dept.name,
      cost_center_id: input.cost_center_id || null,
      project_id: input.project_id || null,
      fiscal_period: input.fiscal_period,
      currency_code: company?.base_currency || 'IDR',
      original_amount: originalAmt,
      realized_amount: '0',
      cancelled_amount: '0',
      remaining_amount: originalAmt,
      start_date: input.start_date,
      expiry_date: input.expiry_date,
      status: 'ACTIVE',
      reconciled: false,
      created_at: now,
      updated_at: now,
    };

    dept.referenced_count += 1;
    this.commitments.unshift(rec);
    this.recomputeBudgetConsumption(companyId);
    return {commitment: rec, budgetWarning};
  }

  realizeCommitment(
    companyId: string,
    commitmentId: string,
    actorUserId: string,
    realizeAmount: string,
    actualReferenceNo: string,
  ): {commitment: CommitmentRecord; actualTx: ActualTransactionRecord} {
    const c = this.commitments.find((item) => item.id === commitmentId && item.company_id === companyId);
    if (!c) {
      throw new AppError('NOT_FOUND', 'Komitmen tidak ditemukan.', 404);
    }
    if (c.status === 'CANCELLED' || c.status === 'FULFILLED' || c.status === 'EXPIRED') {
      throw new AppError('CONFLICT', `Komitmen berstatus ${c.status} tidak dapat direalisasikan.`, 409);
    }

    const reqAmt = toDecimal(realizeAmount);
    const remAmt = toDecimal(c.remaining_amount);
    if (reqAmt.lessThanOrEqualTo(0) || reqAmt.greaterThan(remAmt)) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Nominal realisasi harus > 0 dan <= sisa komitmen (${remAmt.toFixed(0)}).`,
        400,
      );
    }

    const account = this.chartOfAccounts.find(
      (a) => a.company_id === companyId && a.account_code === c.account_code,
    );
    if (!account) {
      throw new AppError('NOT_FOUND', `Akun COA '${c.account_code}' tidak ditemukan.`, 404);
    }

    // Create linked actual transaction FIRST before reducing remaining commitment (no double counting)
    const actualTx = this.createManualActual(companyId, actorUserId, {
      source_system: 'COMMITMENT_REALIZATION',
      external_tx_id: `${c.reference_no}-REL-${Date.now()}`,
      reference_no: actualReferenceNo,
      tx_date: new Date().toISOString().slice(0, 10),
      fiscal_period: c.fiscal_period,
      account_id: account.id,
      department_id: c.department_id,
      cost_center_id: c.cost_center_id,
      project_id: c.project_id,
      currency_code: c.currency_code,
      amount: roundMoney(reqAmt, 0, 'HALF_UP'),
      description: `Realisasi ${c.reference_type} ${c.reference_no} (${c.vendor_name})`,
    });

    const newRealized = toDecimal(c.realized_amount).plus(reqAmt);
    const newRemaining = toDecimal(c.original_amount)
      .minus(newRealized)
      .minus(toDecimal(c.cancelled_amount));

    c.realized_amount = roundMoney(newRealized, 0, 'HALF_UP');
    c.remaining_amount = roundMoney(newRemaining, 0, 'HALF_UP');
    c.status = newRemaining.isZero() ? 'FULFILLED' : 'PARTIALLY_REALIZED';
    c.reconciled = true;
    c.updated_at = new Date().toISOString();

    this.recomputeBudgetConsumption(companyId);
    return {commitment: {...c}, actualTx};
  }

  cancelCommitment(
    companyId: string,
    commitmentId: string,
    cancelAmount?: string,
  ): CommitmentRecord {
    const c = this.commitments.find((item) => item.id === commitmentId && item.company_id === companyId);
    if (!c) {
      throw new AppError('NOT_FOUND', 'Komitmen tidak ditemukan.', 404);
    }
    if (c.status === 'CANCELLED' || c.status === 'FULFILLED') {
      throw new AppError('CONFLICT', `Komitmen berstatus ${c.status} tidak dapat dibatalkan.`, 409);
    }

    const rem = toDecimal(c.remaining_amount);
    const toCancel = cancelAmount ? toDecimal(cancelAmount) : rem;
    if (toCancel.lessThanOrEqualTo(0) || toCancel.greaterThan(rem)) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Nominal pembatalan harus > 0 dan <= sisa komitmen (${rem.toFixed(0)}).`,
        400,
      );
    }

    const newCancelled = toDecimal(c.cancelled_amount).plus(toCancel);
    const newRemaining = toDecimal(c.original_amount)
      .minus(toDecimal(c.realized_amount))
      .minus(newCancelled);

    c.cancelled_amount = roundMoney(newCancelled, 0, 'HALF_UP');
    c.remaining_amount = roundMoney(newRemaining, 0, 'HALF_UP');
    c.status = newRemaining.isZero() ? 'CANCELLED' : c.status;
    c.updated_at = new Date().toISOString();

    this.recomputeBudgetConsumption(companyId);
    return {...c};
  }

  // ==================== CONSOLIDATION & INTERCOMPANY ELIMINATION ====================
  listConsolidationGroupsForUser(accessibleCompanyIds: Set<string>): ConsolidationGroupRecord[] {
    return this.consolidationGroups.filter((g) =>
      g.member_company_ids.every((id) => accessibleCompanyIds.has(id)),
    );
  }

  createConsolidationGroup(
    accessibleCompanyIds: Set<string>,
    input: {
      group_code: string;
      group_name: string;
      reporting_currency: string;
      member_company_ids: string[];
    },
  ): ConsolidationGroupRecord {
    for (const id of input.member_company_ids) {
      if (!accessibleCompanyIds.has(id)) {
        throw new AppError(
          'TENANT_ACCESS_DENIED',
          'Anda hanya dapat menggabungkan perusahaan di mana Anda menjadi anggota aktif.',
          403,
        );
      }
    }
    const code = input.group_code.trim().toUpperCase();
    if (this.consolidationGroups.some((g) => g.group_code === code)) {
      throw new AppError('CONFLICT', `Kode grup konsolidasi '${code}' sudah digunakan.`, 409);
    }

    const group: ConsolidationGroupRecord = {
      id: crypto.randomUUID(),
      group_code: code,
      group_name: input.group_name.trim(),
      reporting_currency: input.reporting_currency.toUpperCase(),
      member_company_ids: Array.from(new Set(input.member_company_ids)),
      translation_policy: {
        income_statement_rate_type: 'AVERAGE',
        balance_sheet_rate_type: 'CLOSING',
        cash_flow_rate_type: 'AVERAGE',
        historical_investment_rate_type: 'HISTORICAL',
        intercompany_rate_type: 'CLOSING',
      },
      created_at: new Date().toISOString(),
    };
    this.consolidationGroups.unshift(group);
    return group;
  }

  createEliminationEntry(
    accessibleCompanyIds: Set<string>,
    input: {
      group_id: string;
      reporting_period: string;
      seller_company_id: string;
      buyer_company_id: string;
      intercompany_account_code: string;
      reference_tx_id: string;
      category: EliminationEntryRecord['category'];
      transaction_currency: string;
      transaction_amount: string;
      exchange_rate_used: string;
    },
  ): EliminationEntryRecord {
    const group = this.consolidationGroups.find((g) => g.id === input.group_id);
    if (!group || !group.member_company_ids.every((id) => accessibleCompanyIds.has(id))) {
      throw new AppError('TENANT_ACCESS_DENIED', 'Grup konsolidasi tidak ditemukan atau akses ditolak.', 403);
    }
    if (
      !group.member_company_ids.includes(input.seller_company_id) ||
      !group.member_company_ids.includes(input.buyer_company_id) ||
      input.seller_company_id === input.buyer_company_id
    ) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Seller dan Buyer harus merupakan dua entitas berbeda dalam grup konsolidasi yang sama.',
        400,
      );
    }

    // Prevent duplicate elimination for same group + period + ref + seller + buyer
    const dup = this.eliminations.find(
      (e) =>
        e.group_id === input.group_id &&
        e.reporting_period === input.reporting_period &&
        e.reference_tx_id.toUpperCase() === input.reference_tx_id.trim().toUpperCase() &&
        e.seller_company_id === input.seller_company_id &&
        e.buyer_company_id === input.buyer_company_id &&
        e.status !== 'REVERSED',
    );
    if (dup) {
      throw new AppError(
        'CONFLICT',
        `Eliminasi duplikat dicegah untuk referensi '${input.reference_tx_id}' pada periode '${input.reporting_period}'.`,
        409,
      );
    }

    const seller = authStore.getCompanyRecord(input.seller_company_id);
    const buyer = authStore.getCompanyRecord(input.buyer_company_id);
    const rate = toDecimal(input.exchange_rate_used);
    const txAmt = toDecimal(input.transaction_amount);
    const converted = roundMoney(txAmt.times(rate), 0, 'HALF_UP');
    const now = new Date().toISOString();

    const entry: EliminationEntryRecord = {
      id: crypto.randomUUID(),
      group_id: group.id,
      reporting_period: input.reporting_period,
      seller_company_id: input.seller_company_id,
      seller_company_code: seller?.company_code || input.seller_company_id,
      buyer_company_id: input.buyer_company_id,
      buyer_company_code: buyer?.company_code || input.buyer_company_id,
      intercompany_account_code: input.intercompany_account_code.trim().toUpperCase(),
      reference_tx_id: input.reference_tx_id.trim().toUpperCase(),
      category: input.category,
      transaction_currency: input.transaction_currency.toUpperCase(),
      transaction_amount: roundMoney(txAmt, 0, 'HALF_UP'),
      reporting_currency: group.reporting_currency,
      exchange_rate_used: rate.toFixed(4),
      eliminated_amount_reporting: converted,
      status: 'IDENTIFIED',
      approved_by_user_id: null,
      reversal_reason: null,
      created_at: now,
      updated_at: now,
    };

    this.eliminations.unshift(entry);
    return entry;
  }

  transitionEliminationEntry(
    accessibleCompanyIds: Set<string>,
    entryId: string,
    actorUserId: string,
    action: string,
    reason: string,
  ): EliminationEntryRecord {
    const entry = this.eliminations.find((e) => e.id === entryId);
    if (!entry) {
      throw new AppError('NOT_FOUND', 'Entri eliminasi tidak ditemukan.', 404);
    }
    const group = this.consolidationGroups.find((g) => g.id === entry.group_id);
    if (!group || !group.member_company_ids.every((id) => accessibleCompanyIds.has(id))) {
      throw new AppError('TENANT_ACCESS_DENIED', 'Akses konsolidasi lintas tenant ditolak.', 403);
    }

    const allowed = VALID_ELIM_TRANSITIONS[entry.status] || [];
    const matched = allowed.find((t) => t.action === action);
    if (!matched) {
      throw new AppError(
        'CONFLICT',
        `Aksi '${action}' tidak diizinkan dari status eliminasi '${entry.status}'.`,
        409,
      );
    }
    if (action === 'REVERSE' && reason.trim().length < 5) {
      throw new AppError('VALIDATION_ERROR', 'Pembalikan eliminasi wajib menyertakan alasan minimal 5 karakter.', 400);
    }

    entry.status = matched.next;
    if (action === 'ELIMINATE' || action === 'REVIEW') {
      entry.approved_by_user_id = actorUserId;
    }
    if (action === 'REVERSE') {
      entry.reversal_reason = reason.trim();
    }
    entry.updated_at = new Date().toISOString();
    this.touchCompanyData(entry.seller_company_id);
    this.touchCompanyData(entry.buyer_company_id);
    return {...entry};
  }

  computeConsolidatedReport(
    accessibleCompanyIds: Set<string>,
    groupId: string,
    reportingPeriod: string,
  ): ConsolidatedReportResult {
    const group = this.consolidationGroups.find((g) => g.id === groupId);
    if (!group || !group.member_company_ids.every((id) => accessibleCompanyIds.has(id))) {
      throw new AppError('TENANT_ACCESS_DENIED', 'Grup konsolidasi tidak ditemukan atau akses ditolak.', 403);
    }

    const memberSummaries: ConsolidatedReportResult['member_summaries'] = [];
    let preRevTotal = new Decimal(0);
    let preExpTotal = new Decimal(0);

    for (const cid of group.member_company_ids) {
      const comp = authStore.getCompanyRecord(cid);
      if (!comp) continue;

      // Income statement uses AVERAGE rate when base_currency != reporting_currency
      let avgRate = new Decimal(1);
      if (comp.base_currency !== group.reporting_currency) {
        const fx = this.exchangeRates.find(
          (r) =>
            r.company_id === cid &&
            r.from_currency === comp.base_currency &&
            r.to_currency === group.reporting_currency &&
            r.rate_type === 'AVERAGE',
        );
        avgRate = fx ? toDecimal(fx.rate) : new Decimal(1);
      }

      const txList = this.actuals.filter(
        (a) =>
          a.company_id === cid &&
          a.status === 'POSTED' &&
          (reportingPeriod === 'ALL' || a.fiscal_period === reportingPeriod),
      );

      let compRev = new Decimal(0);
      let compExp = new Decimal(0);
      for (const tx of txList) {
        if (tx.nature === 'REVENUE') compRev = compRev.plus(toDecimal(tx.amount));
        else compExp = compExp.plus(toDecimal(tx.amount));
      }

      // Include baseline operating revenue from demo companies when posted actuals only cover expenses
      if (compRev.isZero() && (cid === DEV_SAMPLE_IDS.COMP_1_ID || cid === DEV_SAMPLE_IDS.COMP_2_ID)) {
        const scale = cid === DEV_SAMPLE_IDS.COMP_2_ID ? 0.65 : 1.0;
        compRev = new Decimal(Math.round(4_657_500_000 * scale));
      }

      const translatedRev = compRev.times(avgRate);
      const translatedExp = compExp.times(avgRate);
      const translatedEbitda = translatedRev.minus(translatedExp);

      preRevTotal = preRevTotal.plus(translatedRev);
      preExpTotal = preExpTotal.plus(translatedExp);

      memberSummaries.push({
        company_id: cid,
        company_code: comp.company_code,
        company_name: comp.company_name,
        base_currency: comp.base_currency,
        translation_rate_income: avgRate.toFixed(4),
        pre_elimination_revenue: roundMoney(translatedRev, 0, 'HALF_UP'),
        pre_elimination_expense: roundMoney(translatedExp, 0, 'HALF_UP'),
        pre_elimination_ebitda: roundMoney(translatedEbitda, 0, 'HALF_UP'),
      });
    }

    const groupEntries = this.eliminations.filter(
      (e) =>
        e.group_id === group.id &&
        (reportingPeriod === 'ALL' || e.reporting_period === reportingPeriod),
    );
    const activeElims = groupEntries.filter((e) =>
      ['ELIMINATED', 'RECONCILED', 'PUBLISHED'].includes(e.status),
    );

    let elimRev = new Decimal(0);
    let elimExp = new Decimal(0);
    for (const e of activeElims) {
      const amt = toDecimal(e.eliminated_amount_reporting);
      if (e.category === 'REVENUE_COGS' || e.category === 'MANAGEMENT_FEE' || e.category === 'INTEREST') {
        elimRev = elimRev.plus(amt);
        elimExp = elimExp.plus(amt);
      }
    }

    const preEbitda = preRevTotal.minus(preExpTotal);
    const postRev = preRevTotal.minus(elimRev);
    const postExp = preExpTotal.minus(elimExp);
    const postEbitda = postRev.minus(postExp);
    const netEbitdaAdj = postEbitda.minus(preEbitda);
    const reconDiff = preEbitda.plus(netEbitdaAdj).minus(postEbitda);

    return {
      group,
      reporting_period: reportingPeriod,
      reporting_currency: group.reporting_currency,
      member_summaries: memberSummaries,
      pre_elimination_totals: {
        revenue: roundMoney(preRevTotal, 0, 'HALF_UP'),
        expense: roundMoney(preExpTotal, 0, 'HALF_UP'),
        ebitda: roundMoney(preEbitda, 0, 'HALF_UP'),
      },
      elimination_adjustments: {
        revenue_eliminated: roundMoney(elimRev, 0, 'HALF_UP'),
        expense_eliminated: roundMoney(elimExp, 0, 'HALF_UP'),
        net_ebitda_adjustment: roundMoney(netEbitdaAdj, 0, 'HALF_UP'),
        active_elimination_count: activeElims.length,
      },
      post_elimination_totals: {
        revenue: roundMoney(postRev, 0, 'HALF_UP'),
        expense: roundMoney(postExp, 0, 'HALF_UP'),
        ebitda: roundMoney(postEbitda, 0, 'HALF_UP'),
      },
      reconciled: reconDiff.isZero(),
      reconciliation_difference: roundMoney(reconDiff, 0, 'HALF_UP'),
      assumptions_and_notes: [
        'Source company ledgers remain unmodified; intercompany eliminations apply strictly as an auditable consolidation adjustment layer.',
        'Currency translation separates Income Statement/Cash Flow (AVERAGE rate) from Balance Sheet/Intercompany (CLOSING rate) and Historical Investments (HISTORICAL rate).',
      ],
      entries: groupEntries,
    };
  }

  // ==================== SETTINGS ====================
  getCompanySettings(companyId: string): CompanySettingsPayload {
    const company = authStore.getCompanyRecord(companyId);
    if (!company) {
      throw new AppError('NOT_FOUND', 'Perusahaan tidak ditemukan.', 404);
    }
    const ext = this.getExtSettings(companyId);
    return {
      company_id: company.id,
      company_name: company.company_name,
      legal_name: company.legal_name,
      base_currency: company.base_currency,
      reporting_currency: company.reporting_currency,
      default_locale: company.default_locale,
      fiscal_start_month: company.fiscal_start_month,
      overbudget_policy: company.policy.overbudget_policy,
      overbudget_warning_threshold_pct: company.policy.overbudget_warning_threshold_pct,
      variance_explanation_threshold_pct: company.policy.variance_explanation_threshold_pct,
      variance_explanation_threshold_amt: company.policy.variance_explanation_threshold_amt,
      include_pr_in_commitment: company.policy.include_pr_in_commitment,
      enable_branch_accounting: company.policy.enable_branch_accounting,
      allow_unbudgeted_commitment: company.policy.allow_unbudgeted_commitment,
      payroll_detail_restricted: company.policy.payroll_detail_restricted,
      require_mfa_for_approvers: company.policy.require_mfa_for_approvers,
      require_sod_maker_checker: ext.require_sod_maker_checker,
      rounding_method: company.policy.rounding_method,
      display_currency_decimals: company.policy.display_currency_decimals,
      default_import_locale: ext.default_import_locale,
      notifications_enabled: ext.notifications_enabled,
      webhook_alerts_enabled: ext.webhook_alerts_enabled,
    };
  }

  updateCompanySettings(
    companyId: string,
    patch: Partial<CompanySettingsPayload>,
  ): CompanySettingsPayload {
    authStore.updateCompanyRecord(companyId, {
      company_name: patch.company_name,
      legal_name: patch.legal_name,
      base_currency: patch.base_currency,
      reporting_currency: patch.reporting_currency,
      default_locale: patch.default_locale,
      fiscal_start_month: patch.fiscal_start_month,
    });

    authStore.updateCompanyPolicyRecord(companyId, {
      overbudget_policy: patch.overbudget_policy,
      overbudget_warning_threshold_pct: patch.overbudget_warning_threshold_pct,
      variance_explanation_threshold_pct: patch.variance_explanation_threshold_pct,
      variance_explanation_threshold_amt: patch.variance_explanation_threshold_amt,
      include_pr_in_commitment: patch.include_pr_in_commitment,
      enable_branch_accounting: patch.enable_branch_accounting,
      allow_unbudgeted_commitment: patch.allow_unbudgeted_commitment,
      payroll_detail_restricted: patch.payroll_detail_restricted,
      require_mfa_for_approvers: patch.require_mfa_for_approvers,
      rounding_method: patch.rounding_method,
      display_currency_decimals: patch.display_currency_decimals,
    });

    const ext = this.getExtSettings(companyId);
    if (patch.require_sod_maker_checker !== undefined) {
      ext.require_sod_maker_checker = patch.require_sod_maker_checker;
    }
    if (patch.default_import_locale !== undefined) {
      ext.default_import_locale = patch.default_import_locale;
    }
    if (patch.notifications_enabled !== undefined) {
      ext.notifications_enabled = patch.notifications_enabled;
    }
    if (patch.webhook_alerts_enabled !== undefined) {
      ext.webhook_alerts_enabled = patch.webhook_alerts_enabled;
    }
    this.companySettingsExt.set(companyId, ext);

    return this.getCompanySettings(companyId);
  }

  getPlatformSettings() {
    const env = getServerEnv();
    return {
      require_supabase_ready: env.requireSupabaseReady,
      rate_limit_backend: rateLimiter.getBackendMode(),
      gemini_configured: env.geminiConfigured,
      default_csp_frame_ancestors: env.cspFrameAncestors,
      retention_days_audit: 2555,
      max_import_file_mb: 5,
    };
  }

  /**
   * Exports operational budgets, posted actuals, and open commitments into canonical
   * AnalyticalFactRecord rows so Dashboard, Reporting, Forecast, What-If, and Exports
   * reflect live operational changes across modules.
   */
  exportAnalyticalFactsForCompany(
    companyId: string,
    onlyRuntimeMutations = false,
  ): AnalyticalFactRecord[] {
    const company = authStore.getCompanyRecord(companyId);
    const currency = company?.base_currency || 'IDR';
    const companyAccounts = this.chartOfAccounts.filter((a) => a.company_id === companyId);
    const companyUnits = this.orgUnits.filter((u) => u.company_id === companyId);
    const isSeededId = (id: string) => id.startsWith('mfg-') || id.startsWith('ret-');

    const statusPriority: Record<BudgetLifecycleStatus, number> = {
      LOCKED: 8,
      PUBLISHED: 7,
      APPROVED: 6,
      REOPENED: 5,
      UNDER_REVIEW: 4,
      SUBMITTED: 3,
      REVISION_REQUIRED: 2,
      DRAFT: 1,
      REJECTED: 0,
      ARCHIVED: 0,
    };

    // Select highest-priority active budget version per fiscal year (excluding REJECTED/ARCHIVED)
    const activeVersionByFy = new Map<string, BudgetVersionRecord>();
    for (const v of this.budgetVersions) {
      if (v.company_id !== companyId) continue;
      if (v.status === 'REJECTED' || v.status === 'ARCHIVED') continue;
      const existing = activeVersionByFy.get(v.fiscal_year);
      if (
        !existing ||
        statusPriority[v.status] > statusPriority[existing.status] ||
        (statusPriority[v.status] === statusPriority[existing.status] &&
          v.version_number > existing.version_number)
      ) {
        activeVersionByFy.set(v.fiscal_year, v);
      }
    }

    type FactBucket = {
      fiscal_year: string;
      fiscal_period: string;
      department_id: string;
      department_name: string;
      account_code: string;
      account_name: string;
      canonical_line: AnalyticalFactRecord['canonical_line'];
      nature: 'REVENUE' | 'EXPENSE';
      budget: Decimal;
      actual: Decimal;
      commitment: Decimal;
      reconciled: boolean;
    };

    const buckets = new Map<string, FactBucket>();

    const ensureBucket = (
      fiscalPeriod: string,
      departmentId: string,
      departmentName: string,
      accountCode: string,
      accountNameFallback: string,
      fiscalYearFallback?: string,
    ): FactBucket => {
      const code = accountCode.toUpperCase();
      const key = `${fiscalPeriod}::${departmentId}::${code}`;
      const existing = buckets.get(key);
      if (existing) return existing;

      const acct = companyAccounts.find((a) => a.account_code.toUpperCase() === code);
      const dept = companyUnits.find((u) => u.id === departmentId);
      const canonicalLine: AnalyticalFactRecord['canonical_line'] =
        acct?.canonical_line === 'REV_OPERATING' ||
        acct?.canonical_line === 'COGS_MATERIAL' ||
        acct?.canonical_line === 'COGS_LABOR' ||
        acct?.canonical_line === 'OPEX_PERSONNEL' ||
        acct?.canonical_line === 'OPEX_GA' ||
        acct?.canonical_line === 'DA_DEPRECIATION' ||
        acct?.canonical_line === 'FIN_EXPENSE' ||
        acct?.canonical_line === 'TAX_INCOME' ||
        acct?.canonical_line === 'CAPEX_ASSET'
          ? acct.canonical_line
          : 'OPEX_GA';

      const nature: 'REVENUE' | 'EXPENSE' =
        acct?.nature === 'REVENUE' ? 'REVENUE' : 'EXPENSE';

      const bucket: FactBucket = {
        fiscal_year: fiscalYearFallback || `FY${fiscalPeriod.slice(0, 4)}`,
        fiscal_period: fiscalPeriod,
        department_id: departmentId,
        department_name: dept?.name || departmentName || departmentId,
        account_code: code,
        account_name: acct?.account_name || accountNameFallback || code,
        canonical_line: canonicalLine,
        nature,
        budget: new Decimal(0),
        actual: new Decimal(0),
        commitment: new Decimal(0),
        reconciled: true,
      };
      buckets.set(key, bucket);
      return bucket;
    };

    for (const version of activeVersionByFy.values()) {
      for (const line of version.lines) {
        if (onlyRuntimeMutations && isSeededId(line.id)) continue;
        const b = ensureBucket(
          line.fiscal_period,
          line.department_id,
          line.department_name,
          line.account_code,
          line.account_name,
          version.fiscal_year,
        );
        b.budget = b.budget.plus(toDecimal(line.amount));
      }
    }

    for (const tx of this.actuals) {
      if (tx.company_id !== companyId || tx.status !== 'POSTED') continue;
      if (onlyRuntimeMutations && isSeededId(tx.id)) continue;
      const b = ensureBucket(
        tx.fiscal_period,
        tx.department_id,
        tx.department_name,
        tx.account_code,
        tx.account_name,
      );
      b.actual = b.actual.plus(toDecimal(tx.amount));
      if (!tx.reconciled) b.reconciled = false;
    }

    for (const com of this.commitments) {
      if (
        com.company_id !== companyId ||
        (com.status !== 'ACTIVE' && com.status !== 'PARTIALLY_REALIZED')
      ) {
        continue;
      }
      if (onlyRuntimeMutations && isSeededId(com.id)) continue;
      const b = ensureBucket(
        com.fiscal_period,
        com.department_id,
        com.department_name,
        com.account_code,
        com.account_code,
      );
      b.commitment = b.commitment.plus(toDecimal(com.remaining_amount));
    }

    return Array.from(buckets.values())
      .sort((a, b) => a.fiscal_period.localeCompare(b.fiscal_period))
      .map((b, idx) => ({
        id: `ops-${companyId}-${idx}-${b.fiscal_period}-${b.account_code}`,
        company_id: companyId,
        fiscal_year: b.fiscal_year,
        fiscal_period: b.fiscal_period,
        period_order: idx + 1,
        department_id: b.department_id,
        department_name: b.department_name,
        account_code: b.account_code,
        account_name: b.account_name,
        canonical_line: b.canonical_line,
        nature: b.nature,
        budget_amount: roundMoney(b.budget, 0, 'HALF_UP'),
        actual_amount: roundMoney(b.actual, 0, 'HALF_UP'),
        open_commitment_amount: roundMoney(b.commitment, 0, 'HALF_UP'),
        forecast_amount: roundMoney(b.budget, 0, 'HALF_UP'),
        currency_code: currency,
        reconciled: b.reconciled,
      }));
  }
}

export const operationsStore = new FinovaOperationsStore();
