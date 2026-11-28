-- =============================================================================
-- Migration: 0003_financial_master_data.sql
-- Purpose  : Currencies, countries, fiscal years/periods, exchange rates,
--            hybrid canonical CoA, custom dimensions, and consolidation groups.
-- =============================================================================

-- 1. Global Reference Tables
CREATE TABLE public.currencies (
  currency_code CHAR(3) PRIMARY KEY,
  currency_name TEXT NOT NULL,
  symbol TEXT NOT NULL,
  decimal_digits SMALLINT NOT NULL DEFAULT 2 CHECK (decimal_digits BETWEEN 0 AND 4),
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE public.countries (
  country_code CHAR(2) PRIMARY KEY,
  country_name_id TEXT NOT NULL,
  country_name_en TEXT NOT NULL,
  default_currency CHAR(3) REFERENCES public.currencies(currency_code)
);

-- Canonical FINOVA Standard Reporting Lines (Global spine for P&L, CF, BS Indicators & Consolidation)
CREATE TABLE public.canonical_reporting_lines (
  line_code TEXT PRIMARY KEY,
  line_name_id TEXT NOT NULL,
  line_name_en TEXT NOT NULL,
  statement_type TEXT NOT NULL CHECK (statement_type IN ('PNL', 'CASH_FLOW', 'BS_INDICATOR', 'CAPEX')),
  account_type public.account_type NOT NULL,
  display_order INT NOT NULL,
  is_subtotal BOOLEAN NOT NULL DEFAULT FALSE
);

-- 2. Fiscal Calendar (Tenant-Scoped)
CREATE TABLE public.fiscal_years (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  year_code TEXT NOT NULL,
  year_name TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_date > start_date),
  UNIQUE (company_id, year_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.fiscal_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL,
  fiscal_year_id UUID NOT NULL,
  period_number SMALLINT NOT NULL CHECK (period_number BETWEEN 1 AND 13),
  period_code TEXT NOT NULL,
  period_name TEXT NOT NULL,
  quarter_number SMALLINT NOT NULL CHECK (quarter_number BETWEEN 1 AND 4),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status public.fiscal_period_status NOT NULL DEFAULT 'OPEN',
  locked_at TIMESTAMPTZ,
  locked_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reopen_reason TEXT,
  FOREIGN KEY (company_id, fiscal_year_id) REFERENCES public.fiscal_years(company_id, id) ON DELETE RESTRICT,
  CHECK (end_date >= start_date),
  UNIQUE (company_id, fiscal_year_id, period_number),
  UNIQUE (company_id, id)
);

-- 3. Exchange Rates (8-decimal precision)
CREATE TABLE public.exchange_rates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  from_currency CHAR(3) NOT NULL REFERENCES public.currencies(currency_code),
  to_currency CHAR(3) NOT NULL REFERENCES public.currencies(currency_code),
  rate_type public.exchange_rate_type NOT NULL,
  rate_date DATE,
  fiscal_period_id UUID,
  rate_value NUMERIC(18,8) NOT NULL CHECK (rate_value > 0),
  rate_version INT NOT NULL DEFAULT 1,
  source_name TEXT NOT NULL DEFAULT 'Manual',
  override_reason TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, fiscal_period_id) REFERENCES public.fiscal_periods(company_id, id) ON DELETE RESTRICT,
  CHECK (from_currency <> to_currency)
);

-- 4. Management Chart of Accounts & Classification
CREATE TABLE public.account_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  category_code TEXT NOT NULL,
  category_name TEXT NOT NULL,
  account_type public.account_type NOT NULL,
  UNIQUE (company_id, category_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.account_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  category_id UUID NOT NULL,
  group_code TEXT NOT NULL,
  group_name TEXT NOT NULL,
  display_order INT NOT NULL DEFAULT 100,
  FOREIGN KEY (company_id, category_id) REFERENCES public.account_categories(company_id, id) ON DELETE RESTRICT,
  UNIQUE (company_id, group_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.financial_classifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  classification_code TEXT NOT NULL,
  classification_name TEXT NOT NULL,
  dimension_type TEXT NOT NULL CHECK (dimension_type IN ('INCOME', 'EXPENSE', 'CAPITAL', 'NATURE', 'REPORTING')),
  UNIQUE (company_id, classification_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.chart_of_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  parent_account_id UUID,
  account_group_id UUID,
  account_code TEXT NOT NULL,
  account_name TEXT NOT NULL,
  account_description TEXT,
  account_level SMALLINT NOT NULL DEFAULT 4 CHECK (account_level BETWEEN 1 AND 5),
  account_type public.account_type NOT NULL,
  normal_balance public.normal_balance_type NOT NULL,
  financial_nature public.financial_nature_type NOT NULL DEFAULT 'OPERATING',
  cost_behavior public.cost_behavior_type NOT NULL DEFAULT 'NON_APPLICABLE',
  variable_pct NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (variable_pct BETWEEN 0 AND 100),
  is_controllable BOOLEAN NOT NULL DEFAULT TRUE,
  is_postable BOOLEAN NOT NULL DEFAULT TRUE,
  is_payroll_sensitive BOOLEAN NOT NULL DEFAULT FALSE,
  requires_cost_center BOOLEAN NOT NULL DEFAULT FALSE,
  requires_project BOOLEAN NOT NULL DEFAULT FALSE,
  requires_asset_category BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  effective_to DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, parent_account_id) REFERENCES public.chart_of_accounts(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, account_group_id) REFERENCES public.account_groups(company_id, id) ON DELETE RESTRICT,
  UNIQUE (company_id, account_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.financial_mapping_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  company_account_id UUID NOT NULL,
  canonical_line_code TEXT NOT NULL REFERENCES public.canonical_reporting_lines(line_code),
  source_system TEXT, -- NULL = internal reporting mapping; non-null = external ERP code mapping
  external_account_code TEXT,
  mapping_version INT NOT NULL DEFAULT 1,
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  effective_to DATE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  FOREIGN KEY (company_id, company_account_id) REFERENCES public.chart_of_accounts(company_id, id) ON DELETE RESTRICT,
  UNIQUE (company_id, id)
);
CREATE UNIQUE INDEX uq_ext_account_map ON public.financial_mapping_rules (company_id, source_system, external_account_code)
  WHERE source_system IS NOT NULL AND external_account_code IS NOT NULL AND is_active = TRUE;

-- 5. Configurable Additional Financial Dimensions (Product, Channel, Asset Category, Industry Dim)
CREATE TABLE public.financial_dimensions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  dimension_code TEXT NOT NULL,
  dimension_name TEXT NOT NULL,
  is_mandatory_on_revenue BOOLEAN NOT NULL DEFAULT FALSE,
  is_mandatory_on_capex BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (company_id, dimension_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.financial_dimension_values (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL,
  dimension_id UUID NOT NULL,
  value_code TEXT NOT NULL,
  value_name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  FOREIGN KEY (company_id, dimension_id) REFERENCES public.financial_dimensions(company_id, id) ON DELETE CASCADE,
  UNIQUE (company_id, dimension_id, value_code),
  UNIQUE (company_id, id)
);

-- 6. Consolidation Group Membership
CREATE TABLE public.consolidation_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_group_id UUID REFERENCES public.organization_groups(id) ON DELETE RESTRICT,
  group_code TEXT NOT NULL UNIQUE,
  group_name TEXT NOT NULL,
  reporting_currency CHAR(3) NOT NULL REFERENCES public.currencies(currency_code),
  enable_intercompany_elimination BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.consolidation_group_members (
  consolidation_group_id UUID NOT NULL REFERENCES public.consolidation_groups(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  ownership_pct NUMERIC(7,4) NOT NULL DEFAULT 100.0000 CHECK (ownership_pct > 0 AND ownership_pct <= 100),
  consolidation_method TEXT NOT NULL DEFAULT 'FULL' CHECK (consolidation_method IN ('FULL', 'PROPORTIONAL')),
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  effective_to DATE,
  PRIMARY KEY (consolidation_group_id, company_id)
);
