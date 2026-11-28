-- =============================================================================
-- Migration: 0007_forecast_and_scenarios.sql
-- Purpose  : Rolling forecast runs, immutable historical snapshots, drivers,
--            assumptions, scenarios (Base/Opt/Pess/Custom), and sensitivity.
-- =============================================================================

CREATE TABLE public.forecast_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  fiscal_year_id UUID NOT NULL,
  version_code TEXT NOT NULL,
  version_name TEXT NOT NULL,
  horizon_months SMALLINT NOT NULL DEFAULT 12 CHECK (horizon_months IN (3, 6, 12, 18, 24)),
  status public.budget_status NOT NULL DEFAULT 'DRAFT',
  is_published BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, fiscal_year_id) REFERENCES public.fiscal_years(company_id, id) ON DELETE RESTRICT,
  UNIQUE (company_id, version_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.scenario_definitions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  scenario_code TEXT NOT NULL,
  scenario_name TEXT NOT NULL,
  scenario_type public.scenario_type NOT NULL,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, scenario_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.forecast_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  forecast_version_id UUID NOT NULL,
  scenario_id UUID NOT NULL,
  actual_cutoff_period_id UUID NOT NULL,
  source_budget_version_id UUID,
  formula_version TEXT NOT NULL DEFAULT 'v1.0',
  assumption_version INT NOT NULL DEFAULT 1,
  is_locked_snapshot BOOLEAN NOT NULL DEFAULT FALSE,
  assumptions_snapshot_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  executed_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  calculated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, forecast_version_id) REFERENCES public.forecast_versions(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, scenario_id) REFERENCES public.scenario_definitions(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, actual_cutoff_period_id) REFERENCES public.fiscal_periods(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, source_budget_version_id) REFERENCES public.budget_versions(company_id, id) ON DELETE SET NULL,
  UNIQUE (company_id, id)
);

CREATE TABLE public.forecast_drivers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  driver_code TEXT NOT NULL,
  driver_name TEXT NOT NULL,
  unit_label TEXT NOT NULL,
  default_method public.forecast_method_type NOT NULL DEFAULT 'DRIVER_BASED',
  UNIQUE (company_id, driver_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.forecast_assumptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  forecast_run_id UUID NOT NULL,
  driver_id UUID,
  account_id UUID,
  fiscal_period_id UUID NOT NULL,
  department_id UUID,
  driver_quantity NUMERIC(18,4),
  driver_rate NUMERIC(18,4),
  growth_pct NUMERIC(9,4),
  seasonality_index NUMERIC(9,4) DEFAULT 1.0000,
  notes TEXT,
  FOREIGN KEY (company_id, forecast_run_id) REFERENCES public.forecast_runs(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, driver_id) REFERENCES public.forecast_drivers(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, account_id) REFERENCES public.chart_of_accounts(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, fiscal_period_id) REFERENCES public.fiscal_periods(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, department_id) REFERENCES public.departments(company_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.forecast_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  forecast_run_id UUID NOT NULL,
  fiscal_period_id UUID NOT NULL,
  account_id UUID NOT NULL,
  branch_id UUID,
  department_id UUID,
  cost_center_id UUID,
  project_id UUID,
  source_layer TEXT NOT NULL CHECK (source_layer IN ('ACTUAL_LOCKED', 'FORECAST')),
  forecast_method public.forecast_method_type NOT NULL,
  currency_code CHAR(3) NOT NULL REFERENCES public.currencies(currency_code),
  amount_base NUMERIC(18,4) NOT NULL,
  override_reason TEXT,
  CHECK (forecast_method <> 'MANUAL_OVERRIDE' OR (override_reason IS NOT NULL AND length(trim(override_reason)) > 0)),
  FOREIGN KEY (company_id, forecast_run_id) REFERENCES public.forecast_runs(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, fiscal_period_id) REFERENCES public.fiscal_periods(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, account_id) REFERENCES public.chart_of_accounts(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, branch_id) REFERENCES public.branches(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, department_id) REFERENCES public.departments(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, cost_center_id) REFERENCES public.cost_centers(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, project_id) REFERENCES public.projects(company_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.scenario_parameters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  scenario_id UUID NOT NULL,
  parameter_key TEXT NOT NULL, -- revenue_growth_pct, fx_usd_idr, inflation_pct, cogs_pct, etc.
  parameter_value NUMERIC(18,6) NOT NULL,
  unit TEXT NOT NULL,
  applies_from_period_id UUID,
  FOREIGN KEY (company_id, scenario_id) REFERENCES public.scenario_definitions(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, applies_from_period_id) REFERENCES public.fiscal_periods(company_id, id) ON DELETE RESTRICT,
  UNIQUE (scenario_id, parameter_key)
);

CREATE TABLE public.scenario_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  forecast_run_id UUID NOT NULL,
  scenario_id UUID NOT NULL,
  revenue_total NUMERIC(18,4) NOT NULL,
  cogs_total NUMERIC(18,4) NOT NULL,
  gross_profit NUMERIC(18,4) NOT NULL,
  opex_total NUMERIC(18,4) NOT NULL,
  ebitda_total NUMERIC(18,4) NOT NULL,
  net_income_total NUMERIC(18,4) NOT NULL,
  closing_cash_projected NUMERIC(18,4) NOT NULL,
  currency_code CHAR(3) NOT NULL REFERENCES public.currencies(currency_code),
  calculated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, forecast_run_id) REFERENCES public.forecast_runs(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, scenario_id) REFERENCES public.scenario_definitions(company_id, id) ON DELETE CASCADE
);

CREATE TABLE public.scenario_comparisons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  comparison_name TEXT NOT NULL,
  base_run_id UUID NOT NULL,
  compared_run_ids UUID[] NOT NULL,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, base_run_id) REFERENCES public.forecast_runs(company_id, id) ON DELETE CASCADE
);
