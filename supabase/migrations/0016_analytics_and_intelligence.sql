-- =============================================================================
-- Migration: 0016_analytics_and_intelligence.sql
-- Purpose  : Tahap 9 Analytics, KPI Thresholds & Snapshots, Data Quality Issues,
--            Financial Risk Early Warnings, Root Cause Analysis, AI Governance
--            Logs, Management Insights, and Corrective Action Plans.
-- =============================================================================

CREATE TABLE public.kpi_thresholds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  kpi_code TEXT NOT NULL,
  industry_code TEXT,
  warning_threshold NUMERIC(18,4) NOT NULL,
  critical_threshold NUMERIC(18,4) NOT NULL,
  comparator TEXT NOT NULL CHECK (comparator IN ('LT', 'LTE', 'GT', 'GTE')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, kpi_code)
);

CREATE TABLE public.kpi_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  fiscal_year_id UUID NOT NULL,
  fiscal_period_id UUID,
  department_id UUID,
  kpi_code TEXT NOT NULL,
  numerator_amount NUMERIC(18,4),
  denominator_amount NUMERIC(18,4),
  computed_value NUMERIC(18,6),
  unit TEXT NOT NULL,
  currency_code CHAR(3) REFERENCES public.currencies(currency_code),
  data_completeness TEXT NOT NULL DEFAULT 'COMPLETE' CHECK (data_completeness IN ('COMPLETE', 'PARTIAL', 'MISSING')),
  computed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, fiscal_year_id) REFERENCES public.fiscal_years(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, fiscal_period_id) REFERENCES public.fiscal_periods(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, department_id) REFERENCES public.departments(company_id, id) ON DELETE SET NULL
);

CREATE TABLE public.data_quality_issues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  fiscal_period_id UUID,
  issue_category TEXT NOT NULL CHECK (
    issue_category IN (
      'MISSING_DATA', 'DUPLICATE_TX', 'INVALID_ACCOUNT_MAP', 'INVALID_PERIOD',
      'CURRENCY_MISMATCH', 'MISSING_FX_RATE', 'SIGN_CONVENTION', 'UNRECONCILED_ACTUAL',
      'OUTLIER_TX', 'INCOMPLETE_BUDGET_COVERAGE'
    )
  ),
  severity TEXT NOT NULL CHECK (severity IN ('INFORMATIONAL', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  affected_metric TEXT NOT NULL,
  source_table TEXT,
  source_record_id UUID,
  suggested_resolution TEXT NOT NULL,
  resolution_status TEXT NOT NULL DEFAULT 'OPEN' CHECK (resolution_status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'DISMISSED')),
  detected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ,
  FOREIGN KEY (company_id, fiscal_period_id) REFERENCES public.fiscal_periods(company_id, id) ON DELETE SET NULL
);

CREATE TABLE public.financial_risk_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  fiscal_period_id UUID,
  department_id UUID,
  risk_category TEXT NOT NULL CHECK (
    risk_category IN (
      'REVENUE_DECLINE', 'MARGIN_DETERIORATION', 'COST_OVERRUN', 'CASH_SHORTAGE',
      'WORKING_CAPITAL_PRESSURE', 'BUDGET_OVERRUN', 'FORECAST_DETERIORATION',
      'FX_EXPOSURE', 'COMMODITY_EXPOSURE', 'INTEREST_RATE_EXPOSURE', 'PROJECT_LOSS'
    )
  ),
  severity TEXT NOT NULL CHECK (severity IN ('INFORMATIONAL', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  detection_rule_code TEXT NOT NULL,
  affected_metric TEXT NOT NULL,
  observed_value NUMERIC(18,4) NOT NULL,
  threshold_value NUMERIC(18,4) NOT NULL,
  baseline_value NUMERIC(18,4),
  recommended_action TEXT NOT NULL,
  owner_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS', 'RESOLVED', 'DISMISSED')),
  resolution_notes TEXT,
  detected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, fiscal_period_id) REFERENCES public.fiscal_periods(company_id, id) ON DELETE SET NULL,
  FOREIGN KEY (company_id, department_id) REFERENCES public.departments(company_id, id) ON DELETE SET NULL,
  UNIQUE (company_id, id)
);

CREATE TABLE public.root_cause_analyses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  fiscal_period_id UUID,
  department_id UUID,
  account_id UUID,
  cause_category TEXT NOT NULL CHECK (
    cause_category IN (
      'PRICE_VARIANCE', 'VOLUME_VARIANCE', 'MIX_VARIANCE', 'RATE_VARIANCE',
      'EFFICIENCY_VARIANCE', 'TIMING_VARIANCE', 'CURRENCY_VARIANCE',
      'ONE_OFF_EXPENSE', 'ALLOCATION_CHANGE', 'DATA_QUALITY_ISSUE'
    )
  ),
  epistemic_label TEXT NOT NULL DEFAULT 'POTENTIAL_DRIVER' CHECK (
    epistemic_label IN ('CONFIRMED_EVIDENCE', 'POTENTIAL_DRIVER', 'SUSPECTED_CAUSE', 'REQUIRES_REVIEW')
  ),
  variance_impact_amount NUMERIC(18,4) NOT NULL,
  currency_code CHAR(3) NOT NULL REFERENCES public.currencies(currency_code),
  evidence_summary TEXT NOT NULL,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, fiscal_period_id) REFERENCES public.fiscal_periods(company_id, id) ON DELETE SET NULL,
  FOREIGN KEY (company_id, department_id) REFERENCES public.departments(company_id, id) ON DELETE SET NULL,
  FOREIGN KEY (company_id, account_id) REFERENCES public.chart_of_accounts(company_id, id) ON DELETE SET NULL
);

CREATE TABLE public.management_insights (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  insight_category TEXT NOT NULL CHECK (
    insight_category IN (
      'PERFORMANCE', 'COST_OPTIMIZATION', 'REVENUE_OPPORTUNITY', 'CASH_WARNING',
      'BUDGET_DISCIPLINE', 'FORECAST_DEVIATION', 'INDUSTRY_BENCHMARK', 'MACRO_EXPOSURE', 'PROJECT_RISK'
    )
  ),
  headline TEXT NOT NULL,
  observed_facts TEXT NOT NULL,
  interpretation TEXT NOT NULL,
  data_limitations TEXT,
  evidence_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  potential_financial_impact NUMERIC(18,4),
  currency_code CHAR(3) REFERENCES public.currencies(currency_code),
  confidence_level public.confidence_level NOT NULL DEFAULT 'MEDIUM',
  verification_status public.verification_status NOT NULL DEFAULT 'UNVERIFIED',
  source_references TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id)
);

CREATE TABLE public.ai_interaction_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  actor_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  model_name TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  question_text TEXT NOT NULL,
  response_summary TEXT NOT NULL,
  cited_sources_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  confidence_level public.confidence_level NOT NULL DEFAULT 'MEDIUM',
  latency_ms INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.management_action_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  related_alert_id UUID,
  related_insight_id UUID,
  action_title TEXT NOT NULL,
  description TEXT,
  related_metric TEXT NOT NULL,
  owner_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  due_date DATE,
  priority TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  expected_financial_impact NUMERIC(18,4),
  realized_financial_impact NUMERIC(18,4),
  currency_code CHAR(3) NOT NULL DEFAULT 'IDR' REFERENCES public.currencies(currency_code),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'PENDING_REVIEW', 'COMPLETED', 'REJECTED', 'CANCELLED')),
  completion_evidence TEXT,
  approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, related_alert_id) REFERENCES public.financial_risk_alerts(company_id, id) ON DELETE SET NULL,
  FOREIGN KEY (company_id, related_insight_id) REFERENCES public.management_insights(company_id, id) ON DELETE SET NULL
);

CREATE INDEX idx_kpi_snapshots_lookup ON public.kpi_snapshots (company_id, fiscal_year_id, kpi_code, computed_at DESC);
CREATE INDEX idx_risk_alerts_open ON public.financial_risk_alerts (company_id, status, severity, detected_at DESC);
CREATE INDEX idx_action_plans_company ON public.management_action_plans (company_id, status, priority);
CREATE INDEX idx_ai_logs_company ON public.ai_interaction_logs (company_id, created_at DESC);

REVOKE UPDATE, DELETE ON public.ai_interaction_logs FROM authenticated, anon;

DO $$
DECLARE
  v_tbl TEXT;
  v_tables TEXT[] := ARRAY[
    'kpi_thresholds', 'kpi_snapshots', 'data_quality_issues',
    'financial_risk_alerts', 'root_cause_analyses', 'management_insights',
    'ai_interaction_logs', 'management_action_plans'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY;', v_tbl);
  END LOOP;
END $$;

CREATE POLICY kpi_thresholds_select ON public.kpi_thresholds FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'report.read'));
CREATE POLICY kpi_thresholds_write ON public.kpi_thresholds FOR ALL TO authenticated
  USING (private.has_company_permission(company_id, 'company.update'))
  WITH CHECK (private.has_company_permission(company_id, 'company.update'));

CREATE POLICY kpi_snapshots_select ON public.kpi_snapshots FOR SELECT TO authenticated
  USING (
    private.has_company_permission(company_id, 'report.read')
    AND private.has_scope_access(company_id, department_id, NULL, NULL, NULL)
  );

CREATE POLICY data_quality_select ON public.data_quality_issues FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'actual.read'));
CREATE POLICY data_quality_update ON public.data_quality_issues FOR UPDATE TO authenticated
  USING (private.has_company_permission(company_id, 'actual.reconcile'))
  WITH CHECK (private.has_company_permission(company_id, 'actual.reconcile'));

CREATE POLICY risk_alerts_select ON public.financial_risk_alerts FOR SELECT TO authenticated
  USING (
    private.has_company_permission(company_id, 'intelligence.read')
    AND private.has_scope_access(company_id, department_id, NULL, NULL, NULL)
  );
CREATE POLICY risk_alerts_write ON public.financial_risk_alerts FOR ALL TO authenticated
  USING (private.has_company_permission(company_id, 'intelligence.manage'))
  WITH CHECK (private.has_company_permission(company_id, 'intelligence.manage'));

CREATE POLICY root_cause_select ON public.root_cause_analyses FOR SELECT TO authenticated
  USING (
    private.has_company_permission(company_id, 'report.read')
    AND private.has_scope_access(company_id, department_id, NULL, NULL, NULL)
  );
CREATE POLICY root_cause_write ON public.root_cause_analyses FOR ALL TO authenticated
  USING (private.has_company_permission(company_id, 'actual.reconcile'))
  WITH CHECK (private.has_company_permission(company_id, 'actual.reconcile'));

CREATE POLICY insights_select ON public.management_insights FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'intelligence.read'));
CREATE POLICY insights_write ON public.management_insights FOR ALL TO authenticated
  USING (private.has_company_permission(company_id, 'intelligence.manage'))
  WITH CHECK (private.has_company_permission(company_id, 'intelligence.manage'));

CREATE POLICY ai_logs_select ON public.ai_interaction_logs FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'audit.read') OR actor_user_id = auth.uid());
CREATE POLICY ai_logs_insert ON public.ai_interaction_logs FOR INSERT TO authenticated
  WITH CHECK (private.is_company_member(company_id) AND actor_user_id = auth.uid());

CREATE POLICY action_plans_select ON public.management_action_plans FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'intelligence.read'));
CREATE POLICY action_plans_write ON public.management_action_plans FOR ALL TO authenticated
  USING (private.has_company_permission(company_id, 'intelligence.manage'))
  WITH CHECK (private.has_company_permission(company_id, 'intelligence.manage'));
