import {describe, expect, it} from 'vitest';
import {
  computeForecastAccuracy,
  generateRollingForecast,
  runWhatIfSensitivity,
} from '@/src/lib/analytics/forecast-and-whatif';
import {evaluateIndustryKpis, INDUSTRY_KPI_CATALOG} from '@/src/lib/analytics/industry-kpis';
import {
  computeDepartmentBreakdown,
  computeFinancialKpis,
  computeManagementPnl,
} from '@/src/lib/analytics/kpi-engine';
import {
  classifyRootCauses,
  detectDataQualityIssues,
  detectFinancialRisks,
} from '@/src/lib/analytics/risk-and-quality';
import type {AnalyticalFactRecord, CompanyBalanceSnapshot} from '@/src/types/analytics';

const SAMPLE_FACTS: AnalyticalFactRecord[] = [
  {
    id: 'f-rev-1',
    company_id: 'c1',
    fiscal_year: 'FY2026',
    fiscal_period: '2026-01',
    period_order: 1,
    department_id: 'd-sales',
    department_name: 'Sales',
    account_code: '4100',
    account_name: 'Sales Revenue',
    canonical_line: 'REV_OPERATING',
    nature: 'REVENUE',
    budget_amount: '1000',
    actual_amount: '1200',
    open_commitment_amount: '0',
    forecast_amount: '1150',
    currency_code: 'IDR',
    external_ref: 'REF-1',
    reconciled: true,
  },
  {
    id: 'f-rev-2',
    company_id: 'c1',
    fiscal_year: 'FY2026',
    fiscal_period: '2026-02',
    period_order: 2,
    department_id: 'd-sales',
    department_name: 'Sales',
    account_code: '4100',
    account_name: 'Sales Revenue',
    canonical_line: 'REV_OPERATING',
    nature: 'REVENUE',
    budget_amount: '1000',
    actual_amount: '800',
    open_commitment_amount: '0',
    forecast_amount: '900',
    currency_code: 'IDR',
    external_ref: 'REF-2',
    reconciled: true,
  },
  {
    id: 'f-mat-1',
    company_id: 'c1',
    fiscal_year: 'FY2026',
    fiscal_period: '2026-01',
    period_order: 1,
    department_id: 'd-prod',
    department_name: 'Production',
    account_code: '5100',
    account_name: 'Raw Materials',
    canonical_line: 'COGS_MATERIAL',
    nature: 'EXPENSE',
    budget_amount: '500',
    actual_amount: '600',
    open_commitment_amount: '50',
    forecast_amount: '520',
    currency_code: 'IDR',
    external_ref: 'REF-3',
    reconciled: true,
  },
  {
    id: 'f-opex-1',
    company_id: 'c1',
    fiscal_year: 'FY2026',
    fiscal_period: '2026-02',
    period_order: 2,
    department_id: 'd-ga',
    department_name: 'Corporate GA',
    account_code: '6200',
    account_name: 'Utilities',
    canonical_line: 'OPEX_GA',
    nature: 'EXPENSE',
    budget_amount: '400',
    actual_amount: '300',
    open_commitment_amount: '20',
    forecast_amount: '380',
    currency_code: 'IDR',
    external_ref: 'REF-4',
    reconciled: false,
  },
];

const SAMPLE_BALANCE: CompanyBalanceSnapshot = {
  cash_balance: '500',
  accounts_receivable: '200',
  accounts_payable: '150',
  inventory: '300',
  current_assets: '1000',
  current_liabilities: '500',
  period_days: 60,
  capex_budget: '200',
  capex_actual: '120',
  fx_exposed_cost_base: '40',
  floating_debt_base: '1000',
};

describe('Tahap 9 Analytics KPI, P&L, Forecast & Risk Engines', () => {
  it('computes Management P&L and aggregates numerator/denominator ratios without summing percentages', () => {
    const pnl = computeManagementPnl(SAMPLE_FACTS, 2, 'HALF_UP');
    expect(pnl.totals.revenueActual).toBe('2000.00');
    expect(pnl.totals.cogsActual).toBe('600.00');
    expect(pnl.totals.grossProfitActual).toBe('1400.00');
    expect(pnl.totals.ebitdaActual).toBe('1100.00');
    // Expense Budget = 500 + 400 = 900; Actual = 600 + 300 = 900; Commitment = 70 -> Available = -70
    expect(pnl.totals.expenseBudget).toBe('900.00');
    expect(pnl.totals.expenseActual).toBe('900.00');
    expect(pnl.totals.expenseCommitment).toBe('70.00');
    expect(pnl.totals.expenseAvailable).toBe('-70.00');

    const kpis = computeFinancialKpis(SAMPLE_FACTS, SAMPLE_BALANCE, 2, 'HALF_UP');
    const gmPct = kpis.find((k) => k.kpiId === 'KPI-PRF-02')!;
    const currentRatio = kpis.find((k) => k.kpiId === 'KPI-LIQ-02')!;
    const utilPct = kpis.find((k) => k.kpiId === 'KPI-BDG-01')!;

    // (1400 / 2000) * 100 = 70.00%
    expect(gmPct.value).toBe('70.00');
    expect(currentRatio.value).toBe('2.00');
    // (900 + 70) / 900 * 100 = 107.78%
    expect(utilPct.value).toBe('107.78');

    const deptRows = computeDepartmentBreakdown(SAMPLE_FACTS, 2, 'HALF_UP');
    expect(deptRows).toHaveLength(2);
    const prod = deptRows.find((d) => d.departmentId === 'd-prod')!;
    expect(prod.availableBudgetAmount).toBe('-150.00');
  });

  it('handles empty facts and zero denominators honestly without throwing', () => {
    const kpis = computeFinancialKpis([], null, 0, 'HALF_UP');
    for (const kpi of kpis) {
      expect(kpi.value).toBeNull();
      expect(kpi.dataCompleteness).toBe('MISSING');
    }

    const zeroRevFacts: AnalyticalFactRecord[] = [
      {...SAMPLE_FACTS[2], budget_amount: '0', actual_amount: '100', open_commitment_amount: '0'},
    ];
    const zeroKpis = computeFinancialKpis(zeroRevFacts, null, 0, 'HALF_UP');
    expect(zeroKpis.find((k) => k.kpiId === 'KPI-PRF-02')?.value).toBeNull();
    expect(zeroKpis.find((k) => k.kpiId === 'KPI-BDG-01')?.value).toBeNull();
  });

  it('generates Rolling Forecast separating ACTUAL_LOCKED from FORECAST and computes MAE/RMSE/WAPE/Bias', () => {
    const series = generateRollingForecast(
      [
        {period: '2026-01', budgetRevenue: '1000', actualRevenue: '950', budgetCost: '700', actualCost: '720'},
        {period: '2026-02', budgetRevenue: '1000', actualRevenue: '1050', budgetCost: '700', actualCost: '740'},
        {period: '2026-03', budgetRevenue: '1000', actualRevenue: '1150', budgetCost: '700', actualCost: '760'},
      ],
      3,
      'WMA',
    );
    expect(series).toHaveLength(6);
    expect(series.slice(0, 3).every((p) => p.sourceLayer === 'ACTUAL_LOCKED')).toBe(true);
    expect(series.slice(3).every((p) => p.sourceLayer === 'FORECAST')).toBe(true);
    expect(series[3].period).toBe('2026-04');
    expect(series[3].lowerBoundRevenue).not.toBeNull();
    expect(series[3].upperBoundRevenue).toBeGreaterThan(series[3].actualOrForecastRevenue);

    // Near-zero actual suppresses MAPE cleanly while retaining WAPE/MAE/RMSE
    const accuracyWithZero = computeForecastAccuracy([
      {period: '2026-01', forecast: '100', actual: '0'},
      {period: '2026-02', forecast: '200', actual: '100'},
    ]);
    expect(accuracyWithZero.mapePct).toBeNull();
    expect(accuracyWithZero.wapePct).toBe('200.00');
    expect(accuracyWithZero.biasDirection).toBe('OVERESTIMATE');
  });

  it('executes deterministic What-If sensitivity and includes CapEx delta in operating cash flow', () => {
    const sim = runWhatIfSensitivity(
      {
        revenue: '10000',
        cogsMaterial: '4000',
        cogsLabor: '1000',
        opex: '2000',
        da: '500',
        financeExpense: '200',
        taxRatePct: '20',
        approvedExpenseBudget: '7000',
        openCommitment: '500',
        fxExposedCostSharePct: '50',
        floatingDebtPrincipal: '10000',
      },
      {
        revenue_growth_pct: 10,
        selling_price_pct: 0,
        sales_volume_pct: 0,
        material_cost_pct: 0,
        labor_cost_pct: 0,
        fx_rate_pct: 10, // +50% share * +10% FX = +5% material cost
        interest_rate_bps: 100, // +1% on 10,000 floating debt = +100 interest
        inflation_pct: 5, // +5% on OPEX -> 2100
        capex_delta: 300,
      },
      0,
      'HALF_UP',
    );

    expect(sim.baseline.revenue).toBe('10000');
    expect(sim.projected.revenue).toBe('11000');
    expect(sim.deltas.revenueDelta).toBe('1000');
    // Baseline EBITDA = 10000 - 5000 - 2000 = 3000; Projected EBITDA = 11000 - (4200 + 1000) - 2100 = 3700
    expect(sim.projected.ebitda).toBe('3700');
    expect(Number(sim.deltas.cashFlowDelta)).toBeLessThan(Number(sim.deltas.ebitdaDelta));
  });

  it('detects data quality issues, risk alerts, root causes, and evaluates 13-industry KPIs', () => {
    const dq = detectDataQualityIssues('c1', [
      ...SAMPLE_FACTS,
      {...SAMPLE_FACTS[0], id: 'dup-row', fx_rate_missing: true},
    ]);
    expect(dq.some((i) => i.category === 'DUPLICATE_TX')).toBe(true);
    expect(dq.some((i) => i.category === 'MISSING_FX_RATE')).toBe(true);
    expect(dq.some((i) => i.category === 'UNRECONCILED_ACTUAL')).toBe(true);

    const kpis = computeFinancialKpis(SAMPLE_FACTS, SAMPLE_BALANCE, 2, 'HALF_UP');
    const deptRows = computeDepartmentBreakdown(SAMPLE_FACTS, 2, 'HALF_UP');
    const risks = detectFinancialRisks('c1', '2026-Q1', kpis, deptRows, '85');
    expect(risks.some((r) => r.riskCategory === 'BUDGET_OVERRUN')).toBe(true);

    const causes = classifyRootCauses(SAMPLE_FACTS, dq);
    expect(causes[0].causeCategory).toBe('CURRENCY_VARIANCE');
    expect(causes[0].epistemicLabel).toBe('POTENTIAL_DRIVER');

    expect(Object.keys(INDUSTRY_KPI_CATALOG)).toHaveLength(13);
    const mfgMissing = evaluateIndustryKpis('IND-MFG', {
      revenue: '1000',
      cogs: '500',
      opex: '200',
    });
    expect(mfgMissing[0].status).toBe('INSUFFICIENT_OPERATIONAL_DRIVERS');

    const mfgComputed = evaluateIndustryKpis('IND-MFG', {
      revenue: '1000',
      cogs: '500',
      opex: '200',
      units_produced: '40',
      capacity_units: '50',
    });
    expect(mfgComputed[0].status).toBe('COMPUTED');
    expect(mfgComputed[0].value).toBe('80.00');
  });
});
