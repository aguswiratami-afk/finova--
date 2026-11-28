import {z} from 'zod';

const decimalStringSchema = z
  .string()
  .trim()
  .regex(/^-?\d+(\.\d{1,6})?$/, 'Harus berupa angka desimal valid.');

const positiveDecimalStringSchema = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,6})?$/, 'Harus berupa angka desimal non-negatif valid.');

export const createCompanySchema = z.object({
  company_code: z
    .string()
    .trim()
    .min(2)
    .max(24)
    .regex(/^[A-Za-z0-9_-]+$/, 'Kode perusahaan hanya huruf, angka, -, _'),
  company_name: z.string().trim().min(2).max(120),
  legal_name: z.string().trim().max(150).optional().nullable(),
  base_currency: z.string().trim().length(3).transform((v) => v.toUpperCase()),
  reporting_currency: z
    .string()
    .trim()
    .length(3)
    .transform((v) => v.toUpperCase())
    .optional(),
  default_locale: z.enum(['id', 'en']).default('id'),
  fiscal_start_month: z.coerce.number().int().min(1).max(12).default(1),
});

export const updateCompanySchema = z.object({
  company_name: z.string().trim().min(2).max(120).optional(),
  legal_name: z.string().trim().max(150).nullable().optional(),
  base_currency: z.string().trim().length(3).transform((v) => v.toUpperCase()).optional(),
  reporting_currency: z.string().trim().length(3).transform((v) => v.toUpperCase()).optional(),
  default_locale: z.enum(['id', 'en']).optional(),
  fiscal_start_month: z.coerce.number().int().min(1).max(12).optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED', 'ARCHIVED']).optional(),
});

export const inviteMemberSchema = z.object({
  email: z.string().trim().email(),
  role_code: z.enum(['CFO', 'FINANCE_CONTROLLER', 'BUDGET_OWNER', 'DEPT_HEAD', 'AUDITOR', 'READ_ONLY']),
});

export const createOrgUnitSchema = z.object({
  unit_type: z.enum([
    'BRANCH',
    'BUSINESS_UNIT',
    'DIVISION',
    'DEPARTMENT',
    'COST_CENTER',
    'PROFIT_CENTER',
    'PROJECT',
  ]),
  code: z.string().trim().min(2).max(32).regex(/^[A-Za-z0-9_-]+$/),
  name: z.string().trim().min(2).max(120),
  parent_id: z.string().trim().nullable().optional(),
  linked_cost_center_ids: z.array(z.string().trim()).optional().default([]),
  manager_name: z.string().trim().max(100).nullable().optional(),
  effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  effective_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

export const updateOrgUnitSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  parent_id: z.string().trim().nullable().optional(),
  linked_cost_center_ids: z.array(z.string().trim()).optional(),
  manager_name: z.string().trim().max(100).nullable().optional(),
  effective_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  is_active: z.boolean().optional(),
});

export const createOrgAssignmentSchema = z.object({
  user_email: z.string().trim().email(),
  unit_id: z.string().trim().min(1),
  assignment_role: z.string().trim().min(2).max(60),
  effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const createAccountSchema = z.object({
  account_code: z.string().trim().min(2).max(24).regex(/^[A-Za-z0-9._-]+$/),
  account_name: z.string().trim().min(2).max(120),
  category: z.enum(['REVENUE', 'COGS', 'OPEX', 'CAPEX', 'ASSET', 'LIABILITY', 'OTHER']),
  nature: z.enum(['REVENUE', 'EXPENSE', 'BALANCE']),
  cost_classification: z.enum(['COGS', 'OPEX', 'CAPEX', 'REVENUE', 'NON_OPERATING']),
  canonical_line: z.enum([
    'REV_OPERATING',
    'COGS_MATERIAL',
    'COGS_LABOR',
    'OPEX_PERSONNEL',
    'OPEX_GA',
    'DA_DEPRECIATION',
    'FIN_EXPENSE',
    'TAX_INCOME',
    'CAPEX_ASSET',
  ]),
  is_intercompany: z.boolean().optional().default(false),
});

export const updateFiscalPeriodStatusSchema = z.object({
  status: z.enum(['OPEN', 'CLOSED', 'LOCKED']),
});

export const createExchangeRateSchema = z.object({
  from_currency: z.string().trim().length(3).transform((v) => v.toUpperCase()),
  to_currency: z.string().trim().length(3).transform((v) => v.toUpperCase()),
  rate: positiveDecimalStringSchema,
  rate_type: z.enum(['SPOT', 'AVERAGE', 'CLOSING', 'HISTORICAL']),
  effective_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  source: z.string().trim().min(2).max(80).default('MANUAL_TREASURY'),
});

export const createBudgetVersionSchema = z.object({
  version_code: z.string().trim().min(2).max(32).regex(/^[A-Za-z0-9_-]+$/),
  version_name: z.string().trim().min(2).max(120),
  fiscal_year: z.string().trim().min(4).max(16),
  scope_description: z.string().trim().min(2).max(240),
  scenario: z.enum(['BASELINE', 'OPTIMISTIC', 'CONSERVATIVE', 'REVISED']).default('BASELINE'),
  currency_code: z.string().trim().length(3).transform((v) => v.toUpperCase()).optional(),
  require_sod_maker_checker: z.boolean().default(true),
});

export const addBudgetLineSchema = z.object({
  fiscal_period: z.string().regex(/^\d{4}-\d{2}$/),
  account_id: z.string().trim().min(1),
  department_id: z.string().trim().min(1),
  cost_center_id: z.string().trim().nullable().optional(),
  project_id: z.string().trim().nullable().optional(),
  currency_code: z.string().trim().length(3).transform((v) => v.toUpperCase()).optional(),
  amount: positiveDecimalStringSchema,
  notes: z.string().trim().max(240).optional().default(''),
});

export const budgetTransitionSchema = z.object({
  action: z.enum([
    'SUBMIT',
    'START_REVIEW',
    'RETURN_REVISION',
    'APPROVE',
    'REJECT',
    'PUBLISH',
    'LOCK',
    'REOPEN',
    'ARCHIVE',
  ]),
  reason: z.string().trim().max(300).optional().default(''),
});

export const budgetTransferSchema = z.object({
  from_line_id: z.string().trim().min(1),
  to_line_id: z.string().trim().min(1),
  amount: positiveDecimalStringSchema,
  reason: z.string().trim().min(3).max(300),
});

export const createActualSchema = z.object({
  source_system: z.string().trim().min(2).max(40).default('MANUAL_ENTRY'),
  external_tx_id: z.string().trim().min(2).max(64),
  reference_no: z.string().trim().min(2).max(64),
  tx_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  fiscal_period: z.string().regex(/^\d{4}-\d{2}$/),
  account_id: z.string().trim().min(1),
  department_id: z.string().trim().min(1),
  cost_center_id: z.string().trim().nullable().optional(),
  project_id: z.string().trim().nullable().optional(),
  currency_code: z.string().trim().length(3).transform((v) => v.toUpperCase()).optional(),
  amount: decimalStringSchema,
  description: z.string().trim().min(2).max(300),
  counterparty_company_id: z.string().trim().nullable().optional(),
  is_intercompany: z.boolean().optional().default(false),
});

export const reverseActualSchema = z.object({
  reason: z.string().trim().min(3).max(300),
});

export const createCommitmentSchema = z.object({
  reference_type: z.enum(['PO', 'CONTRACT']),
  reference_no: z.string().trim().min(2).max(64),
  vendor_name: z.string().trim().min(2).max(120),
  budget_version_id: z.string().trim().nullable().optional(),
  budget_line_id: z.string().trim().nullable().optional(),
  account_code: z.string().trim().min(2).max(24),
  department_id: z.string().trim().min(1),
  cost_center_id: z.string().trim().nullable().optional(),
  project_id: z.string().trim().nullable().optional(),
  fiscal_period: z.string().regex(/^\d{4}-\d{2}$/),
  original_amount: positiveDecimalStringSchema,
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  expiry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const realizeCommitmentSchema = z.object({
  realize_amount: positiveDecimalStringSchema,
  actual_reference_no: z.string().trim().min(2).max(64),
});

export const cancelCommitmentSchema = z.object({
  cancel_amount: positiveDecimalStringSchema.optional(),
  reason: z.string().trim().min(3).max(240),
});

export const updateSettingsSchema = z.object({
  company_name: z.string().trim().min(2).max(120).optional(),
  legal_name: z.string().trim().max(150).nullable().optional(),
  base_currency: z.string().trim().length(3).transform((v) => v.toUpperCase()).optional(),
  reporting_currency: z.string().trim().length(3).transform((v) => v.toUpperCase()).optional(),
  default_locale: z.enum(['id', 'en']).optional(),
  fiscal_start_month: z.coerce.number().int().min(1).max(12).optional(),
  overbudget_policy: z.enum(['SOFT_WARNING_WITH_REASON', 'HARD_BLOCK']).optional(),
  overbudget_warning_threshold_pct: positiveDecimalStringSchema.optional(),
  variance_explanation_threshold_pct: positiveDecimalStringSchema.optional(),
  variance_explanation_threshold_amt: positiveDecimalStringSchema.optional(),
  include_pr_in_commitment: z.boolean().optional(),
  enable_branch_accounting: z.boolean().optional(),
  allow_unbudgeted_commitment: z.boolean().optional(),
  payroll_detail_restricted: z.boolean().optional(),
  require_mfa_for_approvers: z.boolean().optional(),
  require_sod_maker_checker: z.boolean().optional(),
  rounding_method: z.enum(['HALF_UP', 'HALF_EVEN']).optional(),
  display_currency_decimals: z.coerce.number().int().min(0).max(4).optional(),
  default_import_locale: z.enum(['id-ID', 'en-US']).optional(),
  notifications_enabled: z.boolean().optional(),
  webhook_alerts_enabled: z.boolean().optional(),
});

export const createConsolidationGroupSchema = z.object({
  group_code: z.string().trim().min(2).max(32).regex(/^[A-Za-z0-9_-]+$/),
  group_name: z.string().trim().min(2).max(120),
  reporting_currency: z.string().trim().length(3).transform((v) => v.toUpperCase()),
  member_company_ids: z.array(z.string().trim().min(1)).min(1),
});

export const createEliminationEntrySchema = z.object({
  group_id: z.string().trim().min(1),
  reporting_period: z.string().regex(/^\d{4}-\d{2}$/),
  seller_company_id: z.string().trim().min(1),
  buyer_company_id: z.string().trim().min(1),
  intercompany_account_code: z.string().trim().min(2).max(24),
  reference_tx_id: z.string().trim().min(2).max(64),
  category: z.enum(['REVENUE_COGS', 'RECEIVABLE_PAYABLE', 'MANAGEMENT_FEE', 'INTEREST']),
  transaction_currency: z.string().trim().length(3).transform((v) => v.toUpperCase()),
  transaction_amount: positiveDecimalStringSchema,
  exchange_rate_used: positiveDecimalStringSchema.default('1'),
});

export const transitionEliminationSchema = z.object({
  action: z.enum(['MATCH', 'REVIEW', 'ELIMINATE', 'RECONCILE', 'PUBLISH', 'REVERSE']),
  reason: z.string().trim().max(240).optional().default(''),
});

export const formulaEvalSchema = z.object({
  formula: z.enum(['QUICK_RATIO', 'BREAK_EVEN', 'ROI']),
  payload: z.record(z.string(), z.unknown()),
});
