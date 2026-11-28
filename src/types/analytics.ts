import type {LocaleCode, RoundingMethod} from '@/src/types/domain';

export type AnalyticsDataOrigin =
  | 'SUPABASE_LIVE'
  | 'SANDBOX_OPERATIONAL'
  | 'SANDBOX_SAMPLE'
  | 'COMPANY_LEDGER_EMPTY';
export type DashboardPersona = 'EXECUTIVE' | 'CFO' | 'DEPARTMENT_HEAD';
export type SeverityLevel = 'INFORMATIONAL' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type DataCompleteness = 'COMPLETE' | 'PARTIAL' | 'MISSING';
export type EpistemicLabel =
  | 'CONFIRMED_EVIDENCE'
  | 'POTENTIAL_DRIVER'
  | 'SUSPECTED_CAUSE'
  | 'REQUIRES_REVIEW';

export type ActionPlanStatus =
  | 'OPEN'
  | 'IN_PROGRESS'
  | 'PENDING_REVIEW'
  | 'COMPLETED'
  | 'REJECTED'
  | 'CANCELLED';

export interface AnalyticalFactRecord {
  id: string;
  company_id: string;
  fiscal_year: string;
  fiscal_period: string; // e.g. '2026-01'
  period_order: number;
  department_id: string;
  department_name: string;
  account_code: string;
  account_name: string;
  canonical_line:
    | 'REV_OPERATING'
    | 'COGS_MATERIAL'
    | 'COGS_LABOR'
    | 'OPEX_PERSONNEL'
    | 'OPEX_GA'
    | 'DA_DEPRECIATION'
    | 'FIN_EXPENSE'
    | 'TAX_INCOME'
    | 'CAPEX_ASSET';
  nature: 'REVENUE' | 'EXPENSE';
  budget_amount: string;
  actual_amount: string;
  open_commitment_amount: string;
  forecast_amount: string;
  currency_code: string;
  external_ref?: string;
  reconciled: boolean;
  fx_rate_missing?: boolean;
}

export interface CompanyBalanceSnapshot {
  cash_balance: string;
  accounts_receivable: string;
  accounts_payable: string;
  inventory: string;
  current_assets: string;
  current_liabilities: string;
  period_days: number;
  capex_budget: string;
  capex_actual: string;
  fx_exposed_cost_base: string;
  floating_debt_base: string;
}

export interface KpiMetadata {
  kpiId: string;
  nameId: string;
  nameEn: string;
  category:
    | 'REVENUE'
    | 'PROFITABILITY'
    | 'COST_EFFICIENCY'
    | 'LIQUIDITY'
    | 'WORKING_CAPITAL'
    | 'CAPITAL'
    | 'BUDGET';
  formula: string;
  unit: 'CURRENCY' | 'PCT' | 'RATIO' | 'DAYS' | 'MONTHS';
  purposeId: string;
  purposeEn: string;
}

export interface ComputedKpiValue extends KpiMetadata {
  numerator: string | null;
  denominator: string | null;
  value: string | null;
  dataCompleteness: DataCompleteness;
  caveat: string | null;
}

export interface ManagementPnlRow {
  lineCode: string;
  lineNameId: string;
  lineNameEn: string;
  nature: 'REVENUE' | 'EXPENSE' | 'SUBTOTAL';
  budgetAmount: string;
  actualAmount: string;
  openCommitmentAmount: string;
  availableBudgetAmount: string;
  varianceAmount: string;
  variancePct: string | null;
  isFavorable: boolean | null;
}

export interface DepartmentPerformanceRow {
  departmentId: string;
  departmentName: string;
  budgetAmount: string;
  actualAmount: string;
  openCommitmentAmount: string;
  availableBudgetAmount: string;
  utilizationPct: string | null;
  varianceAmount: string;
  variancePct: string | null;
  isFavorable: boolean | null;
}

export interface DataQualityIssueItem {
  id: string;
  companyId: string;
  period: string;
  category:
    | 'MISSING_DATA'
    | 'DUPLICATE_TX'
    | 'MISSING_FX_RATE'
    | 'UNRECONCILED_ACTUAL'
    | 'INCOMPLETE_BUDGET_COVERAGE'
    | 'OUTLIER_TX';
  severity: SeverityLevel;
  affectedMetric: string;
  sourceRef: string;
  suggestedResolution: string;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
  detectedAt: string;
}

export interface FinancialRiskAlertItem {
  id: string;
  companyId: string;
  departmentId: string | null;
  riskCategory:
    | 'REVENUE_DECLINE'
    | 'MARGIN_DETERIORATION'
    | 'COST_OVERRUN'
    | 'CASH_SHORTAGE'
    | 'WORKING_CAPITAL_PRESSURE'
    | 'BUDGET_OVERRUN'
    | 'FORECAST_DETERIORATION'
    | 'FX_EXPOSURE';
  severity: SeverityLevel;
  detectionRuleCode: string;
  affectedMetric: string;
  observedValue: string;
  thresholdValue: string;
  baselineValue: string | null;
  period: string;
  recommendedAction: string;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'IN_PROGRESS' | 'RESOLVED';
  detectedAt: string;
}

export interface RootCauseItem {
  id: string;
  departmentName: string;
  accountName: string;
  causeCategory:
    | 'PRICE_VARIANCE'
    | 'VOLUME_VARIANCE'
    | 'MIX_VARIANCE'
    | 'RATE_VARIANCE'
    | 'TIMING_VARIANCE'
    | 'CURRENCY_VARIANCE'
    | 'DATA_QUALITY_ISSUE';
  epistemicLabel: EpistemicLabel;
  varianceImpactAmount: string;
  evidenceSummary: string;
}

export interface ForecastSeriesPoint {
  period: string;
  sourceLayer: 'ACTUAL_LOCKED' | 'FORECAST';
  budgetRevenue: number;
  actualOrForecastRevenue: number;
  budgetCost: number;
  actualOrForecastCost: number;
  lowerBoundRevenue: number | null;
  upperBoundRevenue: number | null;
}

export interface ForecastAccuracySummary {
  sampleCount: number;
  mae: string | null;
  rmse: string | null;
  wapePct: string | null;
  mapePct: string | null;
  biasAmount: string | null;
  biasDirection: 'OVERESTIMATE' | 'UNDERESTIMATE' | 'BALANCED' | 'INSUFFICIENT_DATA';
  note: string;
}

export interface WhatIfParametersInput {
  revenue_growth_pct: number;
  selling_price_pct: number;
  sales_volume_pct: number;
  material_cost_pct: number;
  labor_cost_pct: number;
  fx_rate_pct: number;
  interest_rate_bps: number;
  inflation_pct: number;
  capex_delta: number;
}

export interface WhatIfComparisonOutput {
  baseline: {
    revenue: string;
    grossProfit: string;
    ebitda: string;
    netIncome: string;
    operatingCashFlow: string;
    breakEvenRevenue: string | null;
    budgetUtilizationPct: string | null;
  };
  projected: {
    revenue: string;
    grossProfit: string;
    ebitda: string;
    netIncome: string;
    operatingCashFlow: string;
    breakEvenRevenue: string | null;
    budgetUtilizationPct: string | null;
  };
  deltas: {
    revenueDelta: string;
    ebitdaDelta: string;
    netIncomeDelta: string;
    cashFlowDelta: string;
  };
  methodologyNote: string;
}

export interface MacroIndicatorObservationItem {
  indicatorCode: string;
  indicatorName: string;
  category: 'INTEREST_RATE' | 'INFLATION' | 'EXCHANGE_RATE' | 'COMMODITY';
  unit: string;
  observedValue: string;
  observationDate: string;
  officialSourceName: string;
  verificationStatus: 'VERIFIED' | 'UNVERIFIED';
}

export interface MacroExposureItem {
  id: string;
  exposureCode: string;
  exposureName: string;
  exposureCategory: string;
  currencyCode: string;
  exposureBaseAmount: string;
  sensitivityCoefficient: string;
  hedgingCoveragePct: string;
  estimatedImpactOn10PctShock: string;
  mitigationStatus: string;
}

export interface ManagementActionPlanItem {
  id: string;
  companyId: string;
  relatedAlertId: string | null;
  actionTitle: string;
  description: string;
  relatedMetric: string;
  ownerName: string;
  dueDate: string;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  expectedFinancialImpact: string;
  realizedFinancialImpact: string | null;
  currencyCode: string;
  status: ActionPlanStatus;
  createdAt: string;
}

export interface IndustryKpiEvaluationItem {
  kpiCode: string;
  nameId: string;
  nameEn: string;
  formula: string;
  unit: string;
  value: string | null;
  status: 'COMPUTED' | 'INSUFFICIENT_OPERATIONAL_DRIVERS';
  caveat: string;
}

export interface AiAssistantStructuredOutput {
  observed_facts: string[];
  interpretation: string;
  data_limitations: string[];
  cited_sources: string[];
  recommended_actions: string[];
  confidence: 'LOW' | 'MEDIUM' | 'HIGH';
  model_name: string;
  prompt_version: string;
  generated_at: string;
}

export interface AnalyticsOverviewPayload {
  company: {
    id: string;
    company_code: string;
    company_name: string;
    base_currency: string;
    locale: LocaleCode;
    rounding_method: RoundingMethod;
    display_decimals: number;
  };
  data_origin: AnalyticsDataOrigin;
  persona: DashboardPersona;
  filters: {
    fiscal_period: string;
    department_id: string;
    available_periods: string[];
    available_departments: Array<{id: string; name: string}>;
  };
  reconciliation_proof: {
    total_budget: string;
    total_actual: string;
    total_open_commitment: string;
    total_available_budget: string;
    reconciled_fact_count: number;
    unreconciled_fact_count: number;
    reconciled?: boolean;
    reconciliation_difference?: string;
  };
  freshness?: {
    source_updated_at: string;
    analytics_calculated_at: string;
    data_version: number;
    freshness_policy: 'REALTIME_DIRECT';
  };
  kpis: ComputedKpiValue[];
  pnl_rows: ManagementPnlRow[];
  department_rows: DepartmentPerformanceRow[];
  monthly_trend: ForecastSeriesPoint[];
  forecast_accuracy: ForecastAccuracySummary;
  risk_alerts: FinancialRiskAlertItem[];
  data_quality_issues: DataQualityIssueItem[];
  root_causes: RootCauseItem[];
  macro_indicators: MacroIndicatorObservationItem[];
  macro_exposures: MacroExposureItem[];
  action_plans: ManagementActionPlanItem[];
}
