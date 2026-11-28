import crypto from 'node:crypto';
import Decimal from 'decimal.js';
import {DEV_SAMPLE_IDS} from './auth-store.ts';
import {operationsStore} from './operations-store.ts';
import {computeAvailableBudget, roundMoney, sumMoney, toDecimal} from '../src/lib/financial/decimal.ts';
import {
  computeDepartmentBreakdown,
  computeFinancialKpis,
  computeManagementPnl,
} from '../src/lib/analytics/kpi-engine.ts';
import {
  computeForecastAccuracy,
  generateRollingForecast,
  runWhatIfSensitivity,
  type HistoricalPeriodMetric,
} from '../src/lib/analytics/forecast-and-whatif.ts';
import {
  classifyRootCauses,
  detectDataQualityIssues,
  detectFinancialRisks,
} from '../src/lib/analytics/risk-and-quality.ts';
import {AppError} from '../src/lib/errors/app-error.ts';
import {createUserScopedSupabaseClient, isSupabaseServerConfigured} from '../src/lib/supabase/server.ts';
import type {
  ActionPlanStatus,
  AnalyticalFactRecord,
  AnalyticsDataOrigin,
  AnalyticsOverviewPayload,
  CompanyBalanceSnapshot,
  DashboardPersona,
  MacroExposureItem,
  MacroIndicatorObservationItem,
  ManagementActionPlanItem,
  WhatIfComparisonOutput,
  WhatIfParametersInput,
} from '../src/types/analytics.ts';
import type {CompanyMembershipSummary, LocaleCode} from '../src/types/domain.ts';

function buildDemoFactsForCompany(companyId: string): {
  facts: AnalyticalFactRecord[];
  balance: CompanyBalanceSnapshot;
  exposures: MacroExposureItem[];
} {
  const isRetail = companyId === DEV_SAMPLE_IDS.COMP_2_ID;
  const periods = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'];
  const depts = isRetail
    ? [
        {id: 'dept-ret-store', name: 'Store Operations'},
        {id: 'dept-ret-merch', name: 'Merchandising & Supply'},
        {id: 'dept-ret-hq', name: 'HQ & Digital'},
      ]
    : [
        {id: 'dept-mfg-prod', name: 'Production & Plant'},
        {id: 'dept-mfg-proc', name: 'Procurement & Logistics'},
        {id: 'dept-mfg-ga', name: 'Finance & Corporate GA'},
      ];

  const facts: AnalyticalFactRecord[] = [];
  const scale = isRetail ? 0.65 : 1.0;

  periods.forEach((period, idx) => {
    const revFactor = 1 + idx * 0.03;
    const revBudget = Math.round(4_200_000_000 * scale);
    const revActual = Math.round((4_050_000_000 * revFactor) * scale);

    facts.push({
      id: `${companyId}-rev-${period}`,
      company_id: companyId,
      fiscal_year: 'FY2026',
      fiscal_period: period,
      period_order: idx + 1,
      department_id: depts[0].id,
      department_name: depts[0].name,
      account_code: '4100-01',
      account_name: 'Pendapatan Penjualan Utama',
      canonical_line: 'REV_OPERATING',
      nature: 'REVENUE',
      budget_amount: String(revBudget),
      actual_amount: String(revActual),
      open_commitment_amount: '0',
      forecast_amount: String(Math.round(revBudget * 0.99)),
      currency_code: 'IDR',
      external_ref: `REV-${period}`,
      reconciled: true,
    });

    const matBudget = Math.round(1_850_000_000 * scale);
    const matActual = Math.round((1_920_000_000 + idx * 35_000_000) * scale);
    facts.push({
      id: `${companyId}-mat-${period}`,
      company_id: companyId,
      fiscal_year: 'FY2026',
      fiscal_period: period,
      period_order: idx + 1,
      department_id: depts[1].id,
      department_name: depts[1].name,
      account_code: '5100-01',
      account_name: 'Beban Bahan Baku & Pembelian',
      canonical_line: 'COGS_MATERIAL',
      nature: 'EXPENSE',
      budget_amount: String(matBudget),
      actual_amount: String(matActual),
      open_commitment_amount: idx === 5 ? String(Math.round(180_000_000 * scale)) : '0',
      forecast_amount: String(Math.round(matBudget * 1.02)),
      currency_code: 'IDR',
      external_ref: `MAT-${period}`,
      reconciled: idx !== 5,
    });

    const labBudget = Math.round(620_000_000 * scale);
    const labActual = Math.round(605_000_000 * scale);
    facts.push({
      id: `${companyId}-lab-${period}`,
      company_id: companyId,
      fiscal_year: 'FY2026',
      fiscal_period: period,
      period_order: idx + 1,
      department_id: depts[0].id,
      department_name: depts[0].name,
      account_code: '5200-01',
      account_name: 'Tenaga Kerja Langsung Operasional',
      canonical_line: 'COGS_LABOR',
      nature: 'EXPENSE',
      budget_amount: String(labBudget),
      actual_amount: String(labActual),
      open_commitment_amount: idx === 5 ? String(Math.round(45_000_000 * scale)) : '0',
      forecast_amount: String(labBudget),
      currency_code: 'IDR',
      external_ref: `LAB-${period}`,
      reconciled: true,
    });

    const opexPerBudget = Math.round(480_000_000 * scale);
    const opexPerActual = Math.round((465_000_000 + idx * 12_000_000) * scale);
    facts.push({
      id: `${companyId}-per-${period}`,
      company_id: companyId,
      fiscal_year: 'FY2026',
      fiscal_period: period,
      period_order: idx + 1,
      department_id: depts[2].id,
      department_name: depts[2].name,
      account_code: '6100-01',
      account_name: 'Beban SDM & Administrasi',
      canonical_line: 'OPEX_PERSONNEL',
      nature: 'EXPENSE',
      budget_amount: String(opexPerBudget),
      actual_amount: String(opexPerActual),
      open_commitment_amount: idx === 5 ? String(Math.round(32_000_000 * scale)) : '0',
      forecast_amount: String(opexPerBudget),
      currency_code: 'IDR',
      external_ref: `PER-${period}`,
      reconciled: true,
    });

    const opexGaBudget = Math.round(350_000_000 * scale);
    const opexGaActual = Math.round((340_000_000 + (idx === 5 ? 65_000_000 : 0)) * scale);
    facts.push({
      id: `${companyId}-ga-${period}`,
      company_id: companyId,
      fiscal_year: 'FY2026',
      fiscal_period: period,
      period_order: idx + 1,
      department_id: depts[2].id,
      department_name: depts[2].name,
      account_code: '6200-01',
      account_name: 'Beban Umum, Utilitas & Pemasaran',
      canonical_line: 'OPEX_GA',
      nature: 'EXPENSE',
      budget_amount: String(opexGaBudget),
      actual_amount: String(opexGaActual),
      open_commitment_amount: idx === 5 ? String(Math.round(55_000_000 * scale)) : '0',
      forecast_amount: String(opexGaBudget),
      currency_code: 'IDR',
      external_ref: `GA-${period}`,
      reconciled: true,
    });

    facts.push({
      id: `${companyId}-da-${period}`,
      company_id: companyId,
      fiscal_year: 'FY2026',
      fiscal_period: period,
      period_order: idx + 1,
      department_id: depts[0].id,
      department_name: depts[0].name,
      account_code: '7100-01',
      account_name: 'Depresiasi Aset Tetap',
      canonical_line: 'DA_DEPRECIATION',
      nature: 'EXPENSE',
      budget_amount: String(Math.round(140_000_000 * scale)),
      actual_amount: String(Math.round(140_000_000 * scale)),
      open_commitment_amount: '0',
      forecast_amount: String(Math.round(140_000_000 * scale)),
      currency_code: 'IDR',
      external_ref: `DA-${period}`,
      reconciled: true,
    });

    facts.push({
      id: `${companyId}-fin-${period}`,
      company_id: companyId,
      fiscal_year: 'FY2026',
      fiscal_period: period,
      period_order: idx + 1,
      department_id: depts[2].id,
      department_name: depts[2].name,
      account_code: '7500-01',
      account_name: 'Beban Bunga Pinjaman Modal Kerja',
      canonical_line: 'FIN_EXPENSE',
      nature: 'EXPENSE',
      budget_amount: String(Math.round(75_000_000 * scale)),
      actual_amount: String(Math.round(78_000_000 * scale)),
      open_commitment_amount: '0',
      forecast_amount: String(Math.round(75_000_000 * scale)),
      currency_code: 'IDR',
      external_ref: `FIN-${period}`,
      reconciled: true,
    });

    facts.push({
      id: `${companyId}-tax-${period}`,
      company_id: companyId,
      fiscal_year: 'FY2026',
      fiscal_period: period,
      period_order: idx + 1,
      department_id: depts[2].id,
      department_name: depts[2].name,
      account_code: '8100-01',
      account_name: 'Provisi Pajak Penghasilan Badan',
      canonical_line: 'TAX_INCOME',
      nature: 'EXPENSE',
      budget_amount: String(Math.round(150_000_000 * scale)),
      actual_amount: String(Math.round(145_000_000 * scale)),
      open_commitment_amount: '0',
      forecast_amount: String(Math.round(150_000_000 * scale)),
      currency_code: 'IDR',
      external_ref: `TAX-${period}`,
      reconciled: true,
    });
  });

  const balance: CompanyBalanceSnapshot = isRetail
    ? {
        cash_balance: '3850000000',
        accounts_receivable: '980000000',
        accounts_payable: '2150000000',
        inventory: '3400000000',
        current_assets: '8230000000',
        current_liabilities: '5100000000',
        period_days: 180,
        capex_budget: '1200000000',
        capex_actual: '840000000',
        fx_exposed_cost_base: '25',
        floating_debt_base: '6500000000',
      }
    : {
        cash_balance: '6420000000',
        accounts_receivable: '4650000000',
        accounts_payable: '3280000000',
        inventory: '4120000000',
        current_assets: '15190000000',
        current_liabilities: '8450000000',
        period_days: 180,
        capex_budget: '2500000000',
        capex_actual: '1950000000',
        fx_exposed_cost_base: '42',
        floating_debt_base: '12000000000',
      };

  const exposures: MacroExposureItem[] = [
    {
      id: `${companyId}-exp-fx`,
      exposureCode: 'EXP-FX-USD',
      exposureName: 'Bahan Baku & Komponen Impor (USD)',
      exposureCategory: 'IMPORT_FX',
      currencyCode: 'USD',
      exposureBaseAmount: isRetail ? '2900000000' : '4800000000',
      sensitivityCoefficient: '0.85',
      hedgingCoveragePct: '0.30',
      estimatedImpactOn10PctShock: isRetail ? '-172550000' : '-285600000',
      mitigationStatus: 'PARTIAL_HEDGE',
    },
    {
      id: `${companyId}-exp-rate`,
      exposureCode: 'EXP-IR-FLOAT',
      exposureName: 'Fasilitas Kredit Modal Kerja Mengambang',
      exposureCategory: 'FLOATING_DEBT',
      currencyCode: 'IDR',
      exposureBaseAmount: balance.floating_debt_base,
      sensitivityCoefficient: '1.00',
      hedgingCoveragePct: '0.00',
      estimatedImpactOn10PctShock: isRetail ? '-65000000' : '-120000000',
      mitigationStatus: 'UNHEDGED_MONITORING',
    },
  ];

  return {facts, balance, exposures};
}

const REFERENCE_MACRO_INDICATORS: MacroIndicatorObservationItem[] = [
  {
    indicatorCode: 'ID_BI_RATE',
    indicatorName: 'BI-Rate (Suku Bunga Acuan)',
    category: 'INTEREST_RATE',
    unit: 'PCT',
    observedValue: '5.75',
    observationDate: '2026-06-15',
    officialSourceName: 'Bank Indonesia (bi.go.id)',
    verificationStatus: 'VERIFIED',
  },
  {
    indicatorCode: 'ID_CPI_YOY',
    indicatorName: 'Inflasi IHK Tahunan (YoY)',
    category: 'INFLATION',
    unit: 'PCT',
    observedValue: '2.64',
    observationDate: '2026-06-01',
    officialSourceName: 'Badan Pusat Statistik (bps.go.id)',
    verificationStatus: 'VERIFIED',
  },
  {
    indicatorCode: 'FX_USD_IDR',
    indicatorName: 'Kurs Referensi JISDOR USD/IDR',
    category: 'EXCHANGE_RATE',
    unit: 'IDR',
    observedValue: '16180',
    observationDate: '2026-06-28',
    officialSourceName: 'Bank Indonesia (bi.go.id)',
    verificationStatus: 'VERIFIED',
  },
];

class AnalyticsService {
  private actionPlans = new Map<string, ManagementActionPlanItem[]>();

  constructor() {
    this.seedDemoActionPlans();
  }

  private seedDemoActionPlans(): void {
    this.actionPlans.set(DEV_SAMPLE_IDS.COMP_1_ID, [
      {
        id: 'ACT-DEMO-001',
        companyId: DEV_SAMPLE_IDS.COMP_1_ID,
        relatedAlertId: `RSK-BDG-dept-mfg-proc`,
        actionTitle: 'Negosiasi Ulang Kontrak Pemasok Bahan Baku Impor Q3',
        description:
          'Kunci harga kuartalan dan tingkatkan porsi hedging USD menjadi 50% untuk meredam volatilitas COGS material.',
        relatedMetric: 'COGS Material Variance',
        ownerName: 'VP Procurement',
        dueDate: '2026-07-31',
        priority: 'HIGH',
        expectedFinancialImpact: '210000000',
        realizedFinancialImpact: null,
        currencyCode: 'IDR',
        status: 'IN_PROGRESS',
        createdAt: '2026-06-20T08:00:00.000Z',
      },
    ]);
  }

  private getScopedCompanyFacts(membership: CompanyMembershipSummary): {
    origin: AnalyticsDataOrigin;
    facts: AnalyticalFactRecord[];
    balance: CompanyBalanceSnapshot | null;
    exposures: MacroExposureItem[];
  } {
    const isDemo =
      membership.company_id === DEV_SAMPLE_IDS.COMP_1_ID ||
      membership.company_id === DEV_SAMPLE_IDS.COMP_2_ID;

    const scopedDeptIds = membership.scoped_department_ids;

    if (!isDemo) {
      const opsFacts = operationsStore.exportAnalyticalFactsForCompany(membership.company_id, false);
      if (opsFacts.length === 0) {
        return {
          origin: 'COMPANY_LEDGER_EMPTY',
          facts: [],
          balance: null,
          exposures: [],
        };
      }
      const filteredOpsFacts =
        scopedDeptIds && scopedDeptIds.length > 0
          ? opsFacts.filter((f) => scopedDeptIds.includes(f.department_id))
          : opsFacts;
      return {
        origin: 'SANDBOX_OPERATIONAL',
        facts: filteredOpsFacts,
        balance: null,
        exposures: [],
      };
    }

    const demo = buildDemoFactsForCompany(membership.company_id);
    const runtimeMutations = operationsStore.exportAnalyticalFactsForCompany(
      membership.company_id,
      true,
    );
    const combinedFacts =
      runtimeMutations.length > 0 ? [...demo.facts, ...runtimeMutations] : demo.facts;

    // Strict department-level scope filtering if member_scopes restricts departments
    const filteredFacts =
      scopedDeptIds && scopedDeptIds.length > 0
        ? combinedFacts.filter((f) => scopedDeptIds.includes(f.department_id))
        : combinedFacts;

    return {
      origin: 'SANDBOX_SAMPLE',
      facts: filteredFacts,
      balance: scopedDeptIds && scopedDeptIds.length > 0 ? null : demo.balance,
      exposures: scopedDeptIds && scopedDeptIds.length > 0 ? [] : demo.exposures,
    };
  }

  async getOverview(
    membership: CompanyMembershipSummary,
    locale: LocaleCode,
    options: {
      persona?: DashboardPersona;
      fiscalPeriod?: string;
      departmentId?: string;
      supabaseAccessToken?: string;
    } = {},
  ): Promise<AnalyticsOverviewPayload> {
    const persona = options.persona || 'EXECUTIVE';
    const selectedPeriod = options.fiscalPeriod || 'ALL';
    const selectedDept = options.departmentId || 'ALL';

    let origin: AnalyticsDataOrigin = 'COMPANY_LEDGER_EMPTY';
    let rawFacts: AnalyticalFactRecord[] = [];
    let balance: CompanyBalanceSnapshot | null = null;
    let exposures: MacroExposureItem[] = [];

    if (isSupabaseServerConfigured() && options.supabaseAccessToken) {
      const client = createUserScopedSupabaseClient(options.supabaseAccessToken);
      if (client) {
        const {data: rows} = await client
          .from('v_budget_vs_actual_commitment')
          .select('*')
          .eq('company_id', membership.company_id);

        if (rows && rows.length > 0) {
          origin = 'SUPABASE_LIVE';
          rawFacts = rows.map((r: Record<string, unknown>, idx: number) => {
            const acctType = String(r.account_type || 'OPEX');
            const isRev = acctType === 'REVENUE';
            const lineMap: Record<string, AnalyticalFactRecord['canonical_line']> = {
              REVENUE: 'REV_OPERATING',
              COGS: 'COGS_MATERIAL',
              OPEX: 'OPEX_GA',
              DA: 'DA_DEPRECIATION',
              FINANCE: 'FIN_EXPENSE',
              TAX: 'TAX_INCOME',
              CAPEX: 'CAPEX_ASSET',
            };
            return {
              id: `sb-${idx}-${String(r.account_id)}`,
              company_id: membership.company_id,
              fiscal_year: 'FY',
              fiscal_period: String(r.period_code || 'P01'),
              period_order: idx + 1,
              department_id: String(r.department_id || 'unassigned'),
              department_name: String(r.department_id || 'Company-Wide'),
              account_code: String(r.account_code || ''),
              account_name: String(r.account_name || ''),
              canonical_line: lineMap[acctType] || 'OPEX_GA',
              nature: isRev ? 'REVENUE' : 'EXPENSE',
              budget_amount: String(r.budget_amount || '0'),
              actual_amount: String(r.actual_amount || '0'),
              open_commitment_amount: String(r.open_commitment_amount || '0'),
              forecast_amount: String(r.budget_amount || '0'),
              currency_code: membership.base_currency,
              reconciled: true,
            };
          });
        } else {
          origin = 'SUPABASE_LIVE';
        }
      }
    } else {
      const scoped = this.getScopedCompanyFacts(membership);
      origin = scoped.origin;
      rawFacts = scoped.facts;
      balance = scoped.balance;
      exposures = scoped.exposures;
    }

    // Defense-in-depth: enforce member department scope at app layer regardless of data origin
    if (membership.scoped_department_ids && membership.scoped_department_ids.length > 0) {
      const allowedDepts = new Set(membership.scoped_department_ids);
      rawFacts = rawFacts.filter((f) => allowedDepts.has(f.department_id));
      balance = null;
      exposures = [];
    }

    const availablePeriods = Array.from(new Set(rawFacts.map((f) => f.fiscal_period))).sort();
    const deptMap = new Map<string, string>();
    for (const f of rawFacts) {
      deptMap.set(f.department_id, f.department_name);
    }
    const availableDepartments = Array.from(deptMap.entries()).map(([id, name]) => ({id, name}));

    // Enforce scope check if departmentId query param is requested outside member scope
    if (
      selectedDept !== 'ALL' &&
      membership.scoped_department_ids &&
      membership.scoped_department_ids.length > 0 &&
      !membership.scoped_department_ids.includes(selectedDept)
    ) {
      throw new AppError('FORBIDDEN', 'Akses departemen berada di luar scope Anda.', 403);
    }

    const filteredFacts = rawFacts.filter((f) => {
      if (selectedPeriod !== 'ALL' && f.fiscal_period !== selectedPeriod) return false;
      if (selectedDept !== 'ALL' && f.department_id !== selectedDept) return false;
      return true;
    });

    const decimals = membership.policy.display_currency_decimals;
    const rounding = membership.policy.rounding_method;

    const pnl = computeManagementPnl(filteredFacts, decimals, rounding);
    const kpis = computeFinancialKpis(filteredFacts, balance, decimals, rounding);
    const departmentRows = computeDepartmentBreakdown(filteredFacts, decimals, rounding);
    const dataQualityIssues = detectDataQualityIssues(membership.company_id, filteredFacts);
    const riskAlerts = detectFinancialRisks(
      membership.company_id,
      selectedPeriod === 'ALL' ? 'YTD 2026' : selectedPeriod,
      kpis,
      departmentRows,
      membership.policy.overbudget_warning_threshold_pct,
    );
    const rootCauses = classifyRootCauses(filteredFacts, dataQualityIssues);

    // Monthly series across raw (period-unfiltered, department-filtered) facts
    const deptScopedFacts = rawFacts.filter((f) =>
      selectedDept === 'ALL' ? true : f.department_id === selectedDept,
    );
    const periodMap = new Map<string, HistoricalPeriodMetric & {forecastRevSum: Decimal}>();

    for (const f of deptScopedFacts) {
      const entry = periodMap.get(f.fiscal_period) || {
        period: f.fiscal_period,
        budgetRevenue: '0',
        actualRevenue: '0',
        forecastRevenue: '0',
        budgetCost: '0',
        actualCost: '0',
        forecastRevSum: new Decimal(0),
      };
      if (f.nature === 'REVENUE') {
        entry.budgetRevenue = toDecimal(entry.budgetRevenue).plus(f.budget_amount).toFixed(0);
        entry.actualRevenue = toDecimal(entry.actualRevenue).plus(f.actual_amount).toFixed(0);
        entry.forecastRevSum = entry.forecastRevSum.plus(f.forecast_amount);
        entry.forecastRevenue = entry.forecastRevSum.toFixed(0);
      } else {
        entry.budgetCost = toDecimal(entry.budgetCost).plus(f.budget_amount).toFixed(0);
        entry.actualCost = toDecimal(entry.actualCost).plus(f.actual_amount).toFixed(0);
      }
      periodMap.set(f.fiscal_period, entry);
    }

    const orderedHistory = Array.from(periodMap.values()).sort((a, b) =>
      a.period.localeCompare(b.period),
    );
    const monthlyTrend = generateRollingForecast(orderedHistory, 3, 'WMA');
    const accuracyPairs = orderedHistory.map((p) => ({
      period: p.period,
      forecast: p.forecastRevenue || p.budgetRevenue,
      actual: p.actualRevenue,
    }));
    const forecastAccuracy = computeForecastAccuracy(accuracyPairs, decimals, rounding);

    const reconciledCount = filteredFacts.filter((f) => f.reconciled).length;
    const unreconciledCount = filteredFacts.length - reconciledCount;

    const expectedAvail = computeAvailableBudget(
      pnl.totals.expenseBudget,
      pnl.totals.expenseActual,
      pnl.totals.expenseCommitment,
      decimals,
      rounding,
    );
    const reconDiff = toDecimal(expectedAvail).minus(toDecimal(pnl.totals.expenseAvailable));
    const freshnessState = operationsStore.getCompanyDataFreshness(membership.company_id);

    const actions = this.actionPlans.get(membership.company_id) || [];

    return {
      company: {
        id: membership.company_id,
        company_code: membership.company_code,
        company_name: membership.company_name,
        base_currency: membership.base_currency,
        locale,
        rounding_method: rounding,
        display_decimals: decimals,
      },
      data_origin: origin,
      persona,
      filters: {
        fiscal_period: selectedPeriod,
        department_id: selectedDept,
        available_periods: availablePeriods,
        available_departments: availableDepartments,
      },
      reconciliation_proof: {
        total_budget: pnl.totals.expenseBudget,
        total_actual: pnl.totals.expenseActual,
        total_open_commitment: pnl.totals.expenseCommitment,
        total_available_budget: pnl.totals.expenseAvailable,
        reconciled_fact_count: reconciledCount,
        unreconciled_fact_count: unreconciledCount,
        reconciled: reconDiff.isZero(),
        reconciliation_difference: roundMoney(reconDiff, decimals, rounding),
      },
      freshness: {
        source_updated_at: freshnessState.sourceUpdatedAt,
        analytics_calculated_at: new Date().toISOString(),
        data_version: freshnessState.dataVersion,
        freshness_policy: 'REALTIME_DIRECT',
      },
      kpis,
      pnl_rows: pnl.rows,
      department_rows: departmentRows,
      monthly_trend: monthlyTrend,
      forecast_accuracy: forecastAccuracy,
      risk_alerts: riskAlerts,
      data_quality_issues: dataQualityIssues,
      root_causes: rootCauses,
      macro_indicators: REFERENCE_MACRO_INDICATORS,
      macro_exposures: exposures,
      action_plans: actions,
    };
  }

  async simulateWhatIf(
    membership: CompanyMembershipSummary,
    params: WhatIfParametersInput,
  ): Promise<WhatIfComparisonOutput> {
    const overview = await this.getOverview(membership, membership.default_locale);
    if (overview.data_origin === 'COMPANY_LEDGER_EMPTY') {
      throw new AppError(
        'BAD_REQUEST',
        'Simulasi What-If memerlukan data baseline pendapatan dan biaya perusahaan terlebih dahulu.',
        400,
      );
    }

    const lineActual = (code: string) =>
      overview.pnl_rows.find((r) => r.lineCode === code)?.actualAmount || '0';

    const balance =
      membership.company_id === DEV_SAMPLE_IDS.COMP_1_ID ||
      membership.company_id === DEV_SAMPLE_IDS.COMP_2_ID
        ? buildDemoFactsForCompany(membership.company_id).balance
        : null;

    return runWhatIfSensitivity(
      {
        revenue: lineActual('REV_OPERATING'),
        cogsMaterial: lineActual('COGS_MATERIAL'),
        cogsLabor: lineActual('COGS_LABOR'),
        opex: roundMoney(
          toDecimal(lineActual('OPEX_PERSONNEL')).plus(lineActual('OPEX_GA')),
          0,
        ),
        da: lineActual('DA_DEPRECIATION'),
        financeExpense: lineActual('FIN_EXPENSE'),
        taxRatePct: '22',
        approvedExpenseBudget: overview.reconciliation_proof.total_budget,
        openCommitment: overview.reconciliation_proof.total_open_commitment,
        fxExposedCostSharePct: balance?.fx_exposed_cost_base || '0',
        floatingDebtPrincipal: balance?.floating_debt_base || '0',
      },
      params,
      membership.policy.display_currency_decimals,
      membership.policy.rounding_method,
    );
  }

  createActionPlan(
    companyId: string,
    currencyCode: string,
    input: {
      related_alert_id?: string | null;
      action_title: string;
      description: string;
      related_metric: string;
      owner_name: string;
      due_date: string;
      priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
      expected_financial_impact: string;
    },
  ): ManagementActionPlanItem {
    const item: ManagementActionPlanItem = {
      id: `ACT-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      companyId,
      relatedAlertId: input.related_alert_id || null,
      actionTitle: input.action_title,
      description: input.description,
      relatedMetric: input.related_metric,
      ownerName: input.owner_name,
      dueDate: input.due_date,
      priority: input.priority,
      expectedFinancialImpact: input.expected_financial_impact,
      realizedFinancialImpact: null,
      currencyCode,
      status: 'OPEN',
      createdAt: new Date().toISOString(),
    };

    const existing = this.actionPlans.get(companyId) || [];
    this.actionPlans.set(companyId, [item, ...existing]);
    return item;
  }

  updateActionPlanStatus(
    companyId: string,
    actionId: string,
    status: ActionPlanStatus,
    realizedImpact?: string | null,
  ): ManagementActionPlanItem {
    const list = this.actionPlans.get(companyId) || [];
    const idx = list.findIndex((a) => a.id === actionId);
    if (idx === -1) {
      throw new AppError(
        'NOT_FOUND',
        'Rencana tindakan tidak ditemukan pada perusahaan aktif.',
        404,
      );
    }

    const updated: ManagementActionPlanItem = {
      ...list[idx],
      status,
      ...(realizedImpact !== undefined ? {realizedFinancialImpact: realizedImpact} : {}),
    };
    list[idx] = updated;
    this.actionPlans.set(companyId, list);
    return updated;
  }

  buildCsvReportExport(overview: AnalyticsOverviewPayload): string {
    const header = [
      'Line Code',
      'Line Name (ID)',
      'Line Name (EN)',
      'Nature',
      'Budget',
      'Actual',
      'Open Commitment',
      'Available Budget',
      'Variance',
      'Variance %',
    ].join(',');

    const escapeCsv = (val: string | null) => {
      const safe = String(val ?? '');
      // Prevent CSV formula injection (=, +, -, @, tab, CR) while allowing valid signed decimals
      const isPureDecimal = /^-?\d+(\.\d+)?$/.test(safe);
      const neutralized = /^[=+\-@\t\r]/.test(safe) && !isPureDecimal ? `'${safe}` : safe;
      return `"${neutralized.replace(/"/g, '""')}"`;
    };

    const lines = overview.pnl_rows.map((r) =>
      [
        escapeCsv(r.lineCode),
        escapeCsv(r.lineNameId),
        escapeCsv(r.lineNameEn),
        escapeCsv(r.nature),
        r.budgetAmount,
        r.actualAmount,
        r.openCommitmentAmount,
        r.availableBudgetAmount,
        r.varianceAmount,
        r.variancePct ?? '',
      ].join(','),
    );

    const footer = [
      '',
      `# Company: ${overview.company.company_code} (${overview.company.base_currency})`,
      `# Reconciliation Expense Budget Total: ${overview.reconciliation_proof.total_budget}`,
      `# Reconciliation Expense Actual Total: ${overview.reconciliation_proof.total_actual}`,
      `# Reconciliation Open Commitment Total: ${overview.reconciliation_proof.total_open_commitment}`,
      `# Reconciliation Available Budget Total: ${computeAvailableBudget(overview.reconciliation_proof.total_budget, overview.reconciliation_proof.total_actual, overview.reconciliation_proof.total_open_commitment, 0)}`,
    ];

    return [header, ...lines, ...footer].join('\n');
  }
}

export const analyticsService = new AnalyticsService();
