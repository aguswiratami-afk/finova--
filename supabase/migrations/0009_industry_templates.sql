-- =============================================================================
-- Migration: 0009_industry_templates.sql
-- Purpose  : Global versioned templates for 19+ industries and pinned
--            company adoption records (updates never break historical configs).
-- =============================================================================

CREATE TABLE public.industry_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  industry_code TEXT NOT NULL UNIQUE,
  industry_name_id TEXT NOT NULL,
  industry_name_en TEXT NOT NULL,
  description_id TEXT,
  description_en TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.industry_template_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id UUID NOT NULL REFERENCES public.industry_templates(id) ON DELETE CASCADE,
  version_number INT NOT NULL DEFAULT 1,
  version_label TEXT NOT NULL,
  is_latest BOOLEAN NOT NULL DEFAULT TRUE,
  coa_blueprint_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  reporting_layout_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (template_id, version_number)
);

CREATE TABLE public.industry_kpis (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  template_version_id UUID NOT NULL REFERENCES public.industry_template_versions(id) ON DELETE CASCADE,
  kpi_code TEXT NOT NULL,
  kpi_name_id TEXT NOT NULL,
  kpi_name_en TEXT NOT NULL,
  formula_expression TEXT NOT NULL,
  unit TEXT NOT NULL,
  favorable_direction TEXT NOT NULL CHECK (favorable_direction IN ('HIGHER', 'LOWER', 'BALANCED')),
  required_drivers_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  UNIQUE (template_version_id, kpi_code)
);

CREATE TABLE public.industry_budget_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  template_version_id UUID NOT NULL REFERENCES public.industry_template_versions(id) ON DELETE CASCADE,
  line_code TEXT NOT NULL,
  line_name_id TEXT NOT NULL,
  line_name_en TEXT NOT NULL,
  account_type public.account_type NOT NULL,
  canonical_line_code TEXT NOT NULL REFERENCES public.canonical_reporting_lines(line_code),
  cost_behavior public.cost_behavior_type NOT NULL DEFAULT 'NON_APPLICABLE',
  default_driver_code TEXT
);

CREATE TABLE public.industry_forecast_drivers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  template_version_id UUID NOT NULL REFERENCES public.industry_template_versions(id) ON DELETE CASCADE,
  driver_code TEXT NOT NULL,
  driver_name_id TEXT NOT NULL,
  driver_name_en TEXT NOT NULL,
  unit_label TEXT NOT NULL,
  default_method public.forecast_method_type NOT NULL DEFAULT 'DRIVER_BASED',
  UNIQUE (template_version_id, driver_code)
);

CREATE TABLE public.company_industry_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  template_id UUID NOT NULL REFERENCES public.industry_templates(id) ON DELETE RESTRICT,
  pinned_version_id UUID NOT NULL REFERENCES public.industry_template_versions(id) ON DELETE RESTRICT,
  is_primary BOOLEAN NOT NULL DEFAULT TRUE,
  custom_overrides_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  applied_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, template_id)
);
