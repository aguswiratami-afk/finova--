-- =============================================================================
-- Migration: 0015_strategic_and_outbox.sql
-- Purpose  : Close Tahap 7 GAP-API-01 (Strategic Planning) & GAP-API-02
--            (Transactional Outbox + Outbound Webhooks) with strict FORCE RLS.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- SECTION 1: STRATEGIC PLANNING (GAP-API-01)
-- -----------------------------------------------------------------------------
CREATE TABLE public.strategic_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  plan_code TEXT NOT NULL,
  plan_name TEXT NOT NULL,
  horizon_start_year SMALLINT NOT NULL,
  horizon_end_year SMALLINT NOT NULL,
  status public.budget_status NOT NULL DEFAULT 'DRAFT',
  linked_budget_version_id UUID,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (horizon_end_year >= horizon_start_year),
  FOREIGN KEY (company_id, linked_budget_version_id) REFERENCES public.budget_versions(company_id, id) ON DELETE SET NULL,
  UNIQUE (company_id, plan_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.strategic_objectives (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  strategic_plan_id UUID NOT NULL,
  objective_code TEXT NOT NULL,
  objective_title TEXT NOT NULL,
  perspective TEXT NOT NULL CHECK (perspective IN ('FINANCIAL', 'CUSTOMER', 'INTERNAL_PROCESS', 'LEARNING_GROWTH')),
  owner_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  department_id UUID,
  weight_pct NUMERIC(5,2) NOT NULL DEFAULT 0.00 CHECK (weight_pct BETWEEN 0 AND 100),
  FOREIGN KEY (company_id, strategic_plan_id) REFERENCES public.strategic_plans(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, department_id) REFERENCES public.departments(company_id, id) ON DELETE SET NULL,
  UNIQUE (company_id, strategic_plan_id, objective_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.strategic_initiatives (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  objective_id UUID NOT NULL,
  initiative_code TEXT NOT NULL,
  initiative_name TEXT NOT NULL,
  linked_project_id UUID,
  target_budget_amount NUMERIC(18,4) NOT NULL DEFAULT 0,
  currency_code CHAR(3) NOT NULL REFERENCES public.currencies(currency_code),
  target_date DATE,
  status TEXT NOT NULL DEFAULT 'PLANNED' CHECK (status IN ('PLANNED', 'ACTIVE', 'AT_RISK', 'COMPLETED', 'CANCELLED')),
  FOREIGN KEY (company_id, objective_id) REFERENCES public.strategic_objectives(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, linked_project_id) REFERENCES public.projects(company_id, id) ON DELETE SET NULL,
  UNIQUE (company_id, initiative_code)
);

CREATE TABLE public.strategic_kpis (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  objective_id UUID NOT NULL,
  kpi_code TEXT NOT NULL,
  kpi_name TEXT NOT NULL,
  target_value NUMERIC(18,4) NOT NULL,
  unit TEXT NOT NULL,
  linked_formula_code TEXT,
  FOREIGN KEY (company_id, objective_id) REFERENCES public.strategic_objectives(company_id, id) ON DELETE CASCADE,
  UNIQUE (company_id, objective_id, kpi_code)
);

-- -----------------------------------------------------------------------------
-- SECTION 2: TRANSACTIONAL OUTBOX & OUTBOUND WEBHOOKS (GAP-API-02)
-- -----------------------------------------------------------------------------
CREATE TABLE public.webhook_endpoints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  endpoint_name TEXT NOT NULL,
  target_url TEXT NOT NULL,
  subscribed_events TEXT[] NOT NULL DEFAULT ARRAY['budget.published', 'risk.alert.created']::TEXT[],
  signing_secret_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id)
);

CREATE TABLE public.outbox_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  aggregate_type TEXT NOT NULL,
  aggregate_id UUID NOT NULL,
  event_type TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PROCESSING', 'DELIVERED', 'DEAD_LETTER')),
  attempts SMALLINT NOT NULL DEFAULT 0,
  next_retry_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at TIMESTAMPTZ,
  UNIQUE (company_id, id)
);

CREATE TABLE public.webhook_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  webhook_endpoint_id UUID NOT NULL,
  outbox_event_id UUID NOT NULL,
  http_status SMALLINT,
  response_excerpt TEXT,
  delivered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, webhook_endpoint_id) REFERENCES public.webhook_endpoints(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, outbox_event_id) REFERENCES public.outbox_events(company_id, id) ON DELETE CASCADE
);

-- -----------------------------------------------------------------------------
-- SECTION 3: INDEXES & STRICT TENANT RLS (ENABLE + FORCE)
-- -----------------------------------------------------------------------------
CREATE INDEX idx_outbox_pending ON public.outbox_events (status, next_retry_at) WHERE status IN ('PENDING', 'PROCESSING');
CREATE INDEX idx_strategic_plans_company ON public.strategic_plans (company_id, status);

DO $$
DECLARE
  v_tbl TEXT;
  v_tables TEXT[] := ARRAY[
    'strategic_plans', 'strategic_objectives', 'strategic_initiatives',
    'strategic_kpis', 'webhook_endpoints', 'outbox_events', 'webhook_deliveries'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY;', v_tbl);
  END LOOP;
END $$;

CREATE POLICY strategic_plans_select ON public.strategic_plans FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'budget.read'));
CREATE POLICY strategic_plans_write ON public.strategic_plans FOR ALL TO authenticated
  USING (private.has_company_permission(company_id, 'budget.create'))
  WITH CHECK (private.has_company_permission(company_id, 'budget.create'));

CREATE POLICY strategic_objectives_select ON public.strategic_objectives FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'budget.read'));
CREATE POLICY strategic_objectives_write ON public.strategic_objectives FOR ALL TO authenticated
  USING (private.has_company_permission(company_id, 'budget.update'))
  WITH CHECK (private.has_company_permission(company_id, 'budget.update'));

CREATE POLICY strategic_initiatives_select ON public.strategic_initiatives FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'budget.read'));
CREATE POLICY strategic_initiatives_write ON public.strategic_initiatives FOR ALL TO authenticated
  USING (private.has_company_permission(company_id, 'budget.update'))
  WITH CHECK (private.has_company_permission(company_id, 'budget.update'));

CREATE POLICY strategic_kpis_select ON public.strategic_kpis FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'report.read'));
CREATE POLICY strategic_kpis_write ON public.strategic_kpis FOR ALL TO authenticated
  USING (private.has_company_permission(company_id, 'budget.update'))
  WITH CHECK (private.has_company_permission(company_id, 'budget.update'));

CREATE POLICY webhook_endpoints_select ON public.webhook_endpoints FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'company.update'));
CREATE POLICY webhook_endpoints_write ON public.webhook_endpoints FOR ALL TO authenticated
  USING (private.has_company_permission(company_id, 'company.update'))
  WITH CHECK (private.has_company_permission(company_id, 'company.update'));

CREATE POLICY outbox_events_select ON public.outbox_events FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'audit.read'));
CREATE POLICY outbox_events_insert ON public.outbox_events FOR INSERT TO authenticated
  WITH CHECK (private.is_company_member(company_id));

CREATE POLICY webhook_deliveries_select ON public.webhook_deliveries FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'audit.read'));
