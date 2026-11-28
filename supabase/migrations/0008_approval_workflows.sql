-- =============================================================================
-- Migration: 0008_approval_workflows.sql
-- Purpose  : Configurable multi-level/parallel/conditional approval workflows,
--            delegations, SoD-protected decisions, and optimistic locking.
-- =============================================================================

CREATE TABLE public.approval_workflows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  workflow_code TEXT NOT NULL,
  workflow_name TEXT NOT NULL,
  request_type TEXT NOT NULL CHECK (request_type IN (
    'BUDGET_APPROVAL', 'BUDGET_REVISION', 'BUDGET_TRANSFER',
    'COMMITMENT_APPROVAL', 'EXPENSE_OVERRIDE', 'FORECAST_PUBLISH',
    'DATA_CORRECTION', 'PERIOD_REOPEN', 'FINANCIAL_ADJUSTMENT'
  )),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (company_id, workflow_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.approval_workflow_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  workflow_id UUID NOT NULL,
  version_number INT NOT NULL DEFAULT 1,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, workflow_id) REFERENCES public.approval_workflows(company_id, id) ON DELETE CASCADE,
  UNIQUE (workflow_id, version_number),
  UNIQUE (company_id, id)
);

CREATE TABLE public.approval_steps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  workflow_version_id UUID NOT NULL,
  step_order SMALLINT NOT NULL CHECK (step_order >= 1),
  step_name TEXT NOT NULL,
  is_parallel BOOLEAN NOT NULL DEFAULT FALSE,
  min_amount NUMERIC(18,4) NOT NULL DEFAULT 0,
  max_amount NUMERIC(18,4),
  condition_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  required_role_id UUID REFERENCES public.roles(id) ON DELETE RESTRICT,
  sla_hours INT NOT NULL DEFAULT 48 CHECK (sla_hours > 0),
  FOREIGN KEY (company_id, workflow_version_id) REFERENCES public.approval_workflow_versions(company_id, id) ON DELETE CASCADE,
  UNIQUE (company_id, id)
);

CREATE TABLE public.approval_delegations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  delegator_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  delegate_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  scope_type public.scope_type NOT NULL DEFAULT 'COMPANY',
  scope_entity_id UUID,
  valid_from TIMESTAMPTZ NOT NULL,
  valid_to TIMESTAMPTZ NOT NULL,
  reason TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (delegator_user_id <> delegate_user_id),
  CHECK (valid_to > valid_from),
  UNIQUE (company_id, id)
);

CREATE TABLE public.approval_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  workflow_version_id UUID NOT NULL,
  request_type TEXT NOT NULL,
  target_entity_type TEXT NOT NULL,
  target_entity_id UUID NOT NULL,
  request_amount NUMERIC(18,4) NOT NULL DEFAULT 0,
  currency_code CHAR(3) NOT NULL REFERENCES public.currencies(currency_code),
  current_step_order SMALLINT NOT NULL DEFAULT 1,
  status public.approval_request_status NOT NULL DEFAULT 'SUBMITTED',
  submitted_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  row_version INT NOT NULL DEFAULT 1, -- Optimistic locking against concurrent approvals
  FOREIGN KEY (company_id, workflow_version_id) REFERENCES public.approval_workflow_versions(company_id, id) ON DELETE RESTRICT,
  UNIQUE (company_id, id)
);

CREATE TABLE public.approval_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  approval_request_id UUID NOT NULL,
  approval_step_id UUID NOT NULL,
  step_order SMALLINT NOT NULL,
  assigned_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  assigned_role_id UUID REFERENCES public.roles(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'RETURNED', 'REJECTED', 'SKIPPED', 'ESCALATED')),
  due_at TIMESTAMPTZ,
  FOREIGN KEY (company_id, approval_request_id) REFERENCES public.approval_requests(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, approval_step_id) REFERENCES public.approval_steps(company_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.approval_actions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  approval_request_id UUID NOT NULL,
  step_order SMALLINT NOT NULL,
  actor_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  delegation_id UUID,
  decision public.approval_decision_type NOT NULL,
  previous_state public.approval_request_status NOT NULL,
  new_state public.approval_request_status NOT NULL,
  comment TEXT,
  sod_verified BOOLEAN NOT NULL DEFAULT TRUE,
  decided_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, approval_request_id) REFERENCES public.approval_requests(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, delegation_id) REFERENCES public.approval_delegations(company_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.approval_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  approval_request_id UUID NOT NULL,
  author_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  comment_text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, approval_request_id) REFERENCES public.approval_requests(company_id, id) ON DELETE CASCADE
);
