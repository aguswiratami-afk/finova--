-- =============================================================================
-- Migration: 0010_macro_intelligence.sql
-- Purpose  : Economic indicators, news sources, strict epistemic separation
--            (UNVERIFIED vs VERIFIED), exposures, impact assessments, & actions.
-- =============================================================================

CREATE TABLE public.news_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID REFERENCES public.companies(id) ON DELETE CASCADE, -- NULL = curated global source
  source_name TEXT NOT NULL,
  source_domain TEXT NOT NULL,
  credibility_tier TEXT NOT NULL DEFAULT 'OFFICIAL' CHECK (credibility_tier IN ('OFFICIAL', 'INSTITUTIONAL', 'MEDIA', 'INTERNAL')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE public.external_news (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID REFERENCES public.companies(id) ON DELETE CASCADE,
  news_source_id UUID REFERENCES public.news_sources(id) ON DELETE SET NULL,
  source_name TEXT NOT NULL,
  source_url TEXT NOT NULL,
  title TEXT NOT NULL,
  event_category TEXT NOT NULL CHECK (event_category IN ('INFLATION', 'INTEREST_RATE', 'EXCHANGE_RATE', 'COMMODITY', 'REGULATION', 'TAX_POLICY', 'INDUSTRY_RISK')),
  country_code CHAR(2) NOT NULL DEFAULT 'ID',
  industry_code TEXT,
  published_at TIMESTAMPTZ NOT NULL,
  retrieved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  observed_facts_summary TEXT NOT NULL,
  ai_interpretation TEXT, -- Strictly separated from verified facts
  human_conclusion TEXT,
  confidence_level public.confidence_level NOT NULL DEFAULT 'MEDIUM',
  verification_status public.verification_status NOT NULL DEFAULT 'UNVERIFIED',
  verified_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ
);

CREATE TABLE public.economic_indicators (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID REFERENCES public.companies(id) ON DELETE CASCADE,
  indicator_code TEXT NOT NULL,
  indicator_name TEXT NOT NULL,
  category TEXT NOT NULL,
  unit TEXT NOT NULL,
  country_code CHAR(2) NOT NULL DEFAULT 'ID',
  frequency TEXT NOT NULL CHECK (frequency IN ('DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'ANNUAL')),
  official_source_name TEXT NOT NULL,
  UNIQUE (company_id, indicator_code)
);

CREATE TABLE public.economic_indicator_observations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  indicator_id UUID NOT NULL REFERENCES public.economic_indicators(id) ON DELETE CASCADE,
  observation_date DATE NOT NULL,
  publication_date DATE NOT NULL,
  observed_value NUMERIC(18,6) NOT NULL,
  is_external_forecast BOOLEAN NOT NULL DEFAULT FALSE,
  confidence_level public.confidence_level NOT NULL DEFAULT 'HIGH',
  verification_status public.verification_status NOT NULL DEFAULT 'UNVERIFIED',
  verified_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  UNIQUE (indicator_id, observation_date, is_external_forecast)
);

CREATE TABLE public.industry_exposures (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id UUID NOT NULL REFERENCES public.industry_templates(id) ON DELETE CASCADE,
  indicator_category TEXT NOT NULL,
  typical_sensitivity_direction TEXT NOT NULL CHECK (typical_sensitivity_direction IN ('POSITIVE', 'NEGATIVE', 'MIXED')),
  notes TEXT
);

CREATE TABLE public.financial_exposures (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  exposure_code TEXT NOT NULL,
  exposure_name TEXT NOT NULL,
  exposure_category TEXT NOT NULL CHECK (exposure_category IN ('IMPORT_FX', 'EXPORT_FX', 'FCY_DEBT', 'FLOATING_DEBT', 'FUEL', 'COMMODITY_COST', 'COMMODITY_REV', 'LABOR_INFLATION')),
  linked_account_id UUID,
  exposure_base_amount NUMERIC(18,4) NOT NULL,
  currency_code CHAR(3) NOT NULL REFERENCES public.currencies(currency_code),
  sensitivity_coefficient NUMERIC(9,4) NOT NULL DEFAULT 1.0000,
  pass_through_factor NUMERIC(5,4) NOT NULL DEFAULT 1.0000 CHECK (pass_through_factor BETWEEN 0 AND 1),
  hedging_coverage_pct NUMERIC(5,4) NOT NULL DEFAULT 0.0000 CHECK (hedging_coverage_pct BETWEEN 0 AND 1),
  timing_lag_months SMALLINT NOT NULL DEFAULT 0 CHECK (timing_lag_months >= 0),
  owner_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  confidence_level public.confidence_level NOT NULL DEFAULT 'MEDIUM',
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  FOREIGN KEY (company_id, linked_account_id) REFERENCES public.chart_of_accounts(company_id, id) ON DELETE SET NULL,
  UNIQUE (company_id, exposure_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.impact_assessments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  assessment_title TEXT NOT NULL,
  linked_news_id UUID REFERENCES public.external_news(id) ON DELETE SET NULL,
  linked_scenario_id UUID,
  methodology TEXT NOT NULL DEFAULT 'DETERMINISTIC_SENSITIVITY',
  estimated_ebitda_impact NUMERIC(18,4),
  estimated_cash_impact NUMERIC(18,4),
  currency_code CHAR(3) NOT NULL REFERENCES public.currencies(currency_code),
  likelihood_score SMALLINT NOT NULL CHECK (likelihood_score BETWEEN 1 AND 5),
  impact_score SMALLINT NOT NULL CHECK (impact_score BETWEEN 1 AND 5),
  risk_score SMALLINT GENERATED ALWAYS AS (likelihood_score * impact_score) STORED,
  confidence_level public.confidence_level NOT NULL DEFAULT 'MEDIUM',
  verification_status public.verification_status NOT NULL DEFAULT 'UNVERIFIED',
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, linked_scenario_id) REFERENCES public.scenario_definitions(company_id, id) ON DELETE SET NULL,
  UNIQUE (company_id, id)
);

CREATE TABLE public.impact_assessment_factors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  assessment_id UUID NOT NULL,
  exposure_id UUID NOT NULL,
  indicator_id UUID REFERENCES public.economic_indicators(id) ON DELETE SET NULL,
  assumed_delta_pct NUMERIC(9,4) NOT NULL,
  computed_impact_amount NUMERIC(18,4) NOT NULL,
  FOREIGN KEY (company_id, assessment_id) REFERENCES public.impact_assessments(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, exposure_id) REFERENCES public.financial_exposures(company_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.intelligence_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  target_type TEXT NOT NULL CHECK (target_type IN ('NEWS', 'INDICATOR_OBS', 'IMPACT_ASSESSMENT')),
  target_id UUID NOT NULL,
  previous_status public.verification_status NOT NULL,
  new_status public.verification_status NOT NULL,
  reviewer_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  review_notes TEXT NOT NULL,
  reviewed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.mitigation_actions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  assessment_id UUID,
  action_title TEXT NOT NULL,
  description TEXT,
  pic_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  target_date DATE,
  estimated_financial_benefit NUMERIC(18,4),
  currency_code CHAR(3) REFERENCES public.currencies(currency_code),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, assessment_id) REFERENCES public.impact_assessments(company_id, id) ON DELETE SET NULL
);
