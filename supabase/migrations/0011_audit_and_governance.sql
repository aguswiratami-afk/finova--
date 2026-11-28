-- =============================================================================
-- Migration: 0011_audit_and_governance.sql
-- Purpose  : Immutable audit logs, formula metadata versioning, security events,
--            import/integration/activity logs, saved views, and notifications.
-- =============================================================================

CREATE TABLE public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID REFERENCES public.companies(id) ON DELETE RESTRICT, -- NULL for platform-level events
  actor_user_id UUID, -- Deliberately no cascade delete so audit outlives account cleanup
  actor_role_snapshot TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID,
  before_value JSONB,
  after_value JSONB,
  reason TEXT,
  correlation_id TEXT,
  source_channel TEXT NOT NULL DEFAULT 'WEB_APP',
  ip_masked TEXT,
  user_agent TEXT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.audit_logs IS 'Append-only immutable governance audit trail. UPDATE and DELETE are blocked via trigger and privilege revocation.';

CREATE TABLE public.data_change_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  table_name TEXT NOT NULL,
  record_id UUID NOT NULL,
  column_name TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT,
  changed_by UUID,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.user_activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID REFERENCES public.companies(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL,
  activity_type TEXT NOT NULL,
  route_path TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.import_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  batch_id UUID,
  event_stage TEXT NOT NULL,
  message TEXT NOT NULL,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.integration_api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  key_name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash_sha256 TEXT NOT NULL UNIQUE,
  allowed_scopes TEXT[] NOT NULL DEFAULT ARRAY['actual.ingest']::TEXT[],
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_used_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.integration_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  api_key_id UUID REFERENCES public.integration_api_keys(id) ON DELETE SET NULL,
  idempotency_key TEXT,
  endpoint TEXT NOT NULL,
  http_status SMALLINT NOT NULL,
  duration_ms INT,
  error_summary TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, endpoint, idempotency_key)
);

CREATE TABLE public.security_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID REFERENCES public.companies(id) ON DELETE RESTRICT,
  actor_user_id UUID,
  event_type TEXT NOT NULL, -- RLS_DENIED, SOD_BLOCKED, RATE_LIMIT, INVALID_SWITCH, FAILED_LOGIN
  severity TEXT NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.system_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID REFERENCES public.companies(id) ON DELETE CASCADE, -- NULL = global platform setting
  setting_key TEXT NOT NULL,
  setting_value JSONB NOT NULL,
  updated_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, setting_key)
);

CREATE TABLE public.notification_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  recipient_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  title_id TEXT NOT NULL,
  title_en TEXT NOT NULL,
  target_route TEXT,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Formula Governance & Versioning Registry (Tahap 2 Section 34-35)
CREATE TABLE public.formula_definitions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID REFERENCES public.companies(id) ON DELETE RESTRICT, -- NULL = global standard formula
  formula_code TEXT NOT NULL,
  formula_version TEXT NOT NULL DEFAULT 'v1.0',
  formula_name TEXT NOT NULL,
  business_definition TEXT NOT NULL,
  math_expression TEXT NOT NULL,
  unit TEXT NOT NULL,
  null_handling TEXT NOT NULL DEFAULT 'PROPAGATE_NULL',
  zero_denominator_handling TEXT NOT NULL DEFAULT 'RETURN_NULL',
  rounding_policy TEXT NOT NULL DEFAULT 'HALF_UP_2DP_DISPLAY',
  is_configurable BOOLEAN NOT NULL DEFAULT TRUE,
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  approval_status public.approval_request_status NOT NULL DEFAULT 'APPROVED',
  UNIQUE (company_id, formula_code, formula_version)
);

-- Saved Report Filters / Views (Tahap 4 Input)
CREATE TABLE public.saved_report_views (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  owner_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  report_type TEXT NOT NULL,
  view_name TEXT NOT NULL,
  filter_state_json JSONB NOT NULL,
  is_shared_company BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
