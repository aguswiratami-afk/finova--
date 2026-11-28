export type LocaleCode = 'id' | 'en';
export type ThemeMode = 'light' | 'dark';
export type TableDensity = 'compact' | 'comfortable';
export type RoundingMethod = 'HALF_UP' | 'HALF_EVEN';
export type OverbudgetPolicy = 'SOFT_WARNING_WITH_REASON' | 'HARD_BLOCK';

export type RouteKey =
  | 'dashboard'
  | 'companies'
  | 'organization'
  | 'financial-master'
  | 'budgets'
  | 'actuals'
  | 'commitments'
  | 'forecasts'
  | 'scenarios'
  | 'reports'
  | 'industry'
  | 'intelligence'
  | 'audit'
  | 'settings'
  | 'profile';

export interface UserProfile {
  id: string;
  email: string;
  full_name: string;
  preferred_locale: LocaleCode;
  preferred_theme: ThemeMode;
  table_density: TableDensity;
  last_active_company_id: string | null;
  is_platform_admin: boolean;
  is_active: boolean;
}

export interface CompanyPolicySummary {
  company_id: string;
  overbudget_policy: OverbudgetPolicy;
  overbudget_warning_threshold_pct: string;
  variance_explanation_threshold_pct: string;
  variance_explanation_threshold_amt: string;
  include_pr_in_commitment: boolean;
  enable_branch_accounting: boolean;
  allow_unbudgeted_commitment: boolean;
  payroll_detail_restricted: boolean;
  require_mfa_for_approvers: boolean;
  rounding_method: RoundingMethod;
  display_currency_decimals: number;
}

export interface CompanyMembershipSummary {
  member_id: string;
  company_id: string;
  company_code: string;
  company_name: string;
  legal_name: string | null;
  base_currency: string;
  default_locale: LocaleCode;
  fiscal_start_month: number;
  brand_color_tag: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  membership_status: 'INVITED' | 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
  roles: Array<{
    role_code: string;
    role_name: string;
  }>;
  permissions: string[];
  scoped_department_ids?: string[];
  policy: CompanyPolicySummary;
}

export interface AuthSessionPayload {
  authenticated: boolean;
  auth_mode: 'supabase' | 'sandbox';
  dev_sample_enabled: boolean;
  user: UserProfile | null;
  active_company: CompanyMembershipSummary | null;
  memberships: CompanyMembershipSummary[];
  request_id: string;
}

export interface ApiErrorDetail {
  field?: string;
  message: string;
}

export interface ApiErrorEnvelope {
  ok: false;
  error: {
    code: string;
    message: string;
    request_id: string;
    correlation_id: string;
    details?: ApiErrorDetail[];
  };
}

export interface ApiSuccessEnvelope<T> {
  ok: true;
  data: T;
  meta?: {
    request_id: string;
    correlation_id?: string;
  };
}

export type ApiResponse<T> = ApiSuccessEnvelope<T> | ApiErrorEnvelope;

export interface WorkspaceSummaryPayload {
  company: {
    id: string;
    company_code: string;
    company_name: string;
    legal_name: string | null;
    base_currency: string;
    default_locale: LocaleCode;
    fiscal_start_month: number;
  };
  policy: CompanyPolicySummary;
  active_roles: Array<{role_code: string; role_name: string}>;
  effective_permissions: string[];
  fiscal_year_label: string;
  auth_mode: 'supabase' | 'sandbox';
}
