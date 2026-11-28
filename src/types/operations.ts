import type {LocaleCode, OverbudgetPolicy, RoundingMethod} from '@/src/types/domain';

export type OrganizationUnitType =
  | 'BRANCH'
  | 'BUSINESS_UNIT'
  | 'DIVISION'
  | 'DEPARTMENT'
  | 'COST_CENTER'
  | 'PROFIT_CENTER'
  | 'PROJECT';

export interface OrganizationUnitRecord {
  id: string;
  company_id: string;
  unit_type: OrganizationUnitType;
  code: string;
  name: string;
  parent_id: string | null;
  linked_cost_center_ids: string[];
  manager_name: string | null;
  effective_from: string;
  effective_to: string | null;
  is_active: boolean;
  referenced_count: number;
  created_at: string;
  updated_at: string;
}

export interface OrganizationAssignmentRecord {
  id: string;
  company_id: string;
  user_email: string;
  unit_id: string;
  unit_name: string;
  unit_type: OrganizationUnitType;
  assignment_role: string;
  effective_from: string;
  effective_to: string | null;
  is_active: boolean;
}

export type AccountCategory = 'REVENUE' | 'COGS' | 'OPEX' | 'CAPEX' | 'ASSET' | 'LIABILITY' | 'OTHER';
export type AccountNature = 'REVENUE' | 'EXPENSE' | 'BALANCE';
export type CostClassification = 'COGS' | 'OPEX' | 'CAPEX' | 'REVENUE' | 'NON_OPERATING';

export interface ChartAccountRecord {
  id: string;
  company_id: string;
  account_code: string;
  account_name: string;
  category: AccountCategory;
  nature: AccountNature;
  cost_classification: CostClassification;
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
  is_intercompany: boolean;
  is_active: boolean;
  referenced_count: number;
  created_at: string;
}

export type FiscalPeriodStatus = 'OPEN' | 'CLOSED' | 'LOCKED';

export interface FiscalPeriodRecord {
  id: string;
  company_id: string;
  fiscal_year: string;
  period_code: string; // e.g. 2026-01
  period_order: number;
  start_date: string;
  end_date: string;
  status: FiscalPeriodStatus;
  updated_at: string;
}

export interface ExchangeRateRecord {
  id: string;
  company_id: string;
  from_currency: string;
  to_currency: string;
  rate: string;
  rate_type: 'SPOT' | 'AVERAGE' | 'CLOSING' | 'HISTORICAL';
  effective_date: string;
  source: string;
}

export interface FinancialDimensionRecord {
  id: string;
  company_id: string;
  dimension_code: string;
  dimension_name: string;
  values: string[];
  is_active: boolean;
}

export type BudgetLifecycleStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'UNDER_REVIEW'
  | 'REVISION_REQUIRED'
  | 'APPROVED'
  | 'REJECTED'
  | 'PUBLISHED'
  | 'LOCKED'
  | 'REOPENED'
  | 'ARCHIVED';

export interface BudgetLineRecord {
  id: string;
  budget_version_id: string;
  company_id: string;
  fiscal_period: string;
  account_id: string;
  account_code: string;
  account_name: string;
  department_id: string;
  department_name: string;
  cost_center_id: string | null;
  project_id: string | null;
  currency_code: string;
  amount: string;
  actual_consumed: string;
  open_commitment: string;
  available_budget: string;
  utilization_pct: string | null;
  notes: string;
}

export interface BudgetWorkflowHistoryItem {
  id: string;
  actor_user_id: string;
  actor_email: string;
  action: string;
  previous_status: BudgetLifecycleStatus | null;
  new_status: BudgetLifecycleStatus;
  reason: string;
  timestamp: string;
}

export interface BudgetTransferRecord {
  id: string;
  company_id: string;
  budget_version_id: string;
  from_line_id: string;
  to_line_id: string;
  amount: string;
  reason: string;
  actor_user_id: string;
  created_at: string;
}

export interface BudgetVersionRecord {
  id: string;
  company_id: string;
  version_code: string;
  version_name: string;
  fiscal_year: string;
  scope_description: string;
  scenario: 'BASELINE' | 'OPTIMISTIC' | 'CONSERVATIVE' | 'REVISED';
  currency_code: string;
  version_number: number;
  parent_version_id: string | null;
  status: BudgetLifecycleStatus;
  require_sod_maker_checker: boolean;
  created_by_user_id: string;
  created_by_email: string;
  submitted_by_user_id: string | null;
  reviewed_by_user_id: string | null;
  approved_by_user_id: string | null;
  published_by_user_id: string | null;
  locked_by_user_id: string | null;
  total_budget_amount: string;
  total_actual_consumed: string;
  total_open_commitment: string;
  total_available_budget: string;
  lines: BudgetLineRecord[];
  transfers: BudgetTransferRecord[];
  history: BudgetWorkflowHistoryItem[];
  created_at: string;
  updated_at: string;
}

export type ActualTransactionStatus = 'IMPORTED_RAW' | 'VALIDATED' | 'POSTED' | 'REVERSED';

export interface ActualTransactionRecord {
  id: string;
  company_id: string;
  source_system: string;
  external_tx_id: string;
  reference_no: string;
  tx_date: string;
  fiscal_period: string;
  account_id: string;
  account_code: string;
  account_name: string;
  nature: 'REVENUE' | 'EXPENSE';
  department_id: string;
  department_name: string;
  cost_center_id: string | null;
  project_id: string | null;
  currency_code: string;
  original_source_value: string;
  amount: string;
  description: string;
  status: ActualTransactionStatus;
  reconciled: boolean;
  import_batch_id: string | null;
  counterparty_company_id: string | null;
  is_intercompany: boolean;
  reversal_of_id: string | null;
  reversal_reason: string | null;
  dedup_fingerprint: string;
  created_by_user_id: string;
  created_at: string;
}

export type ImportBatchStatus =
  | 'UPLOADED'
  | 'PARSED'
  | 'VALIDATED'
  | 'COMMITTED'
  | 'CANCELLED'
  | 'FAILED';

export interface ImportStagingRow {
  row_number: number;
  raw_data: Record<string, string>;
  mapped_data: {
    source_system: string;
    external_tx_id: string;
    reference_no: string;
    tx_date: string;
    fiscal_period: string;
    account_code: string;
    department_code: string;
    cost_center_code: string;
    project_code: string;
    currency_code: string;
    original_amount: string;
    parsed_amount: string | null;
    description: string;
  } | null;
  status: 'VALID' | 'INVALID' | 'DUPLICATE';
  errors: string[];
  dedup_fingerprint: string | null;
}

export interface ImportBatchRecord {
  id: string;
  company_id: string;
  file_name: string;
  file_type: 'CSV' | 'XLSX';
  file_size_bytes: number;
  file_sha256: string;
  number_locale: 'id-ID' | 'en-US';
  detected_headers: string[];
  column_mapping: Record<string, string>;
  status: ImportBatchStatus;
  total_rows: number;
  valid_rows: number;
  invalid_rows: number;
  duplicate_rows: number;
  committed_tx_ids: string[];
  rows: ImportStagingRow[];
  created_by_user_id: string;
  created_at: string;
  committed_at: string | null;
}

export type CommitmentStatus =
  | 'ACTIVE'
  | 'PARTIALLY_REALIZED'
  | 'FULFILLED'
  | 'CANCELLED'
  | 'EXPIRED';

export interface CommitmentRecord {
  id: string;
  company_id: string;
  reference_type: 'PO' | 'CONTRACT';
  reference_no: string;
  vendor_name: string;
  budget_version_id: string | null;
  budget_line_id: string | null;
  account_code: string;
  department_id: string;
  department_name: string;
  cost_center_id: string | null;
  project_id: string | null;
  fiscal_period: string;
  currency_code: string;
  original_amount: string;
  realized_amount: string;
  cancelled_amount: string;
  remaining_amount: string;
  start_date: string;
  expiry_date: string;
  status: CommitmentStatus;
  reconciled: boolean;
  created_at: string;
  updated_at: string;
}

export type EliminationWorkflowStatus =
  | 'IDENTIFIED'
  | 'MATCHED'
  | 'REVIEWED'
  | 'ELIMINATED'
  | 'RECONCILED'
  | 'PUBLISHED'
  | 'REVERSED';

export interface ConsolidationGroupRecord {
  id: string;
  group_code: string;
  group_name: string;
  reporting_currency: string;
  member_company_ids: string[];
  translation_policy: {
    income_statement_rate_type: 'AVERAGE';
    balance_sheet_rate_type: 'CLOSING';
    cash_flow_rate_type: 'AVERAGE';
    historical_investment_rate_type: 'HISTORICAL';
    intercompany_rate_type: 'CLOSING';
  };
  created_at: string;
}

export interface EliminationEntryRecord {
  id: string;
  group_id: string;
  reporting_period: string;
  seller_company_id: string;
  seller_company_code: string;
  buyer_company_id: string;
  buyer_company_code: string;
  intercompany_account_code: string;
  reference_tx_id: string;
  category: 'REVENUE_COGS' | 'RECEIVABLE_PAYABLE' | 'MANAGEMENT_FEE' | 'INTEREST';
  transaction_currency: string;
  transaction_amount: string;
  reporting_currency: string;
  exchange_rate_used: string;
  eliminated_amount_reporting: string;
  status: EliminationWorkflowStatus;
  approved_by_user_id: string | null;
  reversal_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface ConsolidatedReportResult {
  group: ConsolidationGroupRecord;
  reporting_period: string;
  reporting_currency: string;
  member_summaries: Array<{
    company_id: string;
    company_code: string;
    company_name: string;
    base_currency: string;
    translation_rate_income: string;
    pre_elimination_revenue: string;
    pre_elimination_expense: string;
    pre_elimination_ebitda: string;
  }>;
  pre_elimination_totals: {
    revenue: string;
    expense: string;
    ebitda: string;
  };
  elimination_adjustments: {
    revenue_eliminated: string;
    expense_eliminated: string;
    net_ebitda_adjustment: string;
    active_elimination_count: number;
  };
  post_elimination_totals: {
    revenue: string;
    expense: string;
    ebitda: string;
  };
  reconciled: boolean;
  reconciliation_difference: string;
  assumptions_and_notes: string[];
  entries: EliminationEntryRecord[];
}

export interface CompanyInvitationRecord {
  id: string;
  company_id: string;
  email: string;
  role_code: string;
  status: 'PENDING' | 'ACCEPTED' | 'REVOKED';
  invited_by_user_id: string;
  created_at: string;
}

export interface CompanySettingsPayload {
  company_id: string;
  company_name: string;
  legal_name: string | null;
  base_currency: string;
  reporting_currency: string;
  default_locale: LocaleCode;
  fiscal_start_month: number;
  overbudget_policy: OverbudgetPolicy;
  overbudget_warning_threshold_pct: string;
  variance_explanation_threshold_pct: string;
  variance_explanation_threshold_amt: string;
  include_pr_in_commitment: boolean;
  enable_branch_accounting: boolean;
  allow_unbudgeted_commitment: boolean;
  payroll_detail_restricted: boolean;
  require_mfa_for_approvers: boolean;
  require_sod_maker_checker: boolean;
  rounding_method: RoundingMethod;
  display_currency_decimals: number;
  default_import_locale: 'id-ID' | 'en-US';
  notifications_enabled: boolean;
  webhook_alerts_enabled: boolean;
}

export interface PlatformSettingsPayload {
  require_supabase_ready: boolean;
  rate_limit_backend: 'redis-rest' | 'in-memory-fallback';
  gemini_configured: boolean;
  default_csp_frame_ancestors: string;
  retention_days_audit: number;
  max_import_file_mb: number;
}
