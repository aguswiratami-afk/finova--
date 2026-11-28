-- =============================================================================
-- Migration: 0004_budget_management.sql
-- Purpose  : Budget versions, scenarios, lines (NUMERIC(18,4)), allocations,
--            revisions, transfers, locks, comments, and attachments.
-- =============================================================================

CREATE TABLE public.budget_scenarios (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  scenario_code TEXT NOT NULL,
  scenario_name TEXT NOT NULL,
  scenario_type public.scenario_type NOT NULL DEFAULT 'BASE',
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (company_id, scenario_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.budget_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  fiscal_year_id UUID NOT NULL,
  budget_scenario_id UUID NOT NULL,
  parent_version_id UUID,
  version_code TEXT NOT NULL,
  version_name TEXT NOT NULL,
  version_number INT NOT NULL DEFAULT 1,
  version_type public.budget_version_type NOT NULL DEFAULT 'WORKING',
  status public.budget_status NOT NULL DEFAULT 'DRAFT',
  is_active_baseline BOOLEAN NOT NULL DEFAULT FALSE,
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  currency_code CHAR(3) NOT NULL REFERENCES public.currencies(currency_code),
  change_reason TEXT,
  submitted_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  submitted_at TIMESTAMPTZ,
  approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  published_at TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  row_version INT NOT NULL DEFAULT 1, -- Optimistic Concurrency Control
  FOREIGN KEY (company_id, fiscal_year_id) REFERENCES public.fiscal_years(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, budget_scenario_id) REFERENCES public.budget_scenarios(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, parent_version_id) REFERENCES public.budget_versions(company_id, id) ON DELETE RESTRICT,
  UNIQUE (company_id, fiscal_year_id, version_code),
  UNIQUE (company_id, id)
);

-- Enforce max 1 active published baseline per company per fiscal year
CREATE UNIQUE INDEX uq_active_published_budget_baseline
  ON public.budget_versions (company_id, fiscal_year_id)
  WHERE is_active_baseline = TRUE;

CREATE TABLE public.budget_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  budget_version_id UUID NOT NULL,
  fiscal_period_id UUID NOT NULL,
  account_id UUID NOT NULL,
  budget_category public.budget_category_type NOT NULL DEFAULT 'OPEX',
  branch_id UUID,
  department_id UUID,
  cost_center_id UUID,
  project_id UUID,
  profit_center_id UUID,
  currency_code CHAR(3) NOT NULL REFERENCES public.currencies(currency_code),
  fx_rate NUMERIC(18,8) NOT NULL DEFAULT 1.00000000 CHECK (fx_rate > 0),
  amount_txn NUMERIC(18,4) NOT NULL,
  amount_base NUMERIC(18,4) NOT NULL,
  quantity_driver NUMERIC(18,4),
  unit_rate_driver NUMERIC(18,4),
  assumption_note TEXT,
  owner_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  row_version INT NOT NULL DEFAULT 1,
  FOREIGN KEY (company_id, budget_version_id) REFERENCES public.budget_versions(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, fiscal_period_id) REFERENCES public.fiscal_periods(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, account_id) REFERENCES public.chart_of_accounts(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, branch_id) REFERENCES public.branches(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, department_id) REFERENCES public.departments(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, cost_center_id) REFERENCES public.cost_centers(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, project_id) REFERENCES public.projects(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, profit_center_id) REFERENCES public.profit_centers(company_id, id) ON DELETE RESTRICT,
  UNIQUE (company_id, id)
);

-- Prevent duplicate budget lines for identical dimension combinations (NULL-safe via COALESCE)
CREATE UNIQUE INDEX uq_budget_line_dimensions ON public.budget_lines (
  company_id,
  budget_version_id,
  fiscal_period_id,
  account_id,
  COALESCE(branch_id, '00000000-0000-0000-0000-000000000000'::uuid),
  COALESCE(department_id, '00000000-0000-0000-0000-000000000000'::uuid),
  COALESCE(cost_center_id, '00000000-0000-0000-0000-000000000000'::uuid),
  COALESCE(project_id, '00000000-0000-0000-0000-000000000000'::uuid)
);

CREATE TABLE public.budget_allocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  budget_version_id UUID NOT NULL,
  account_id UUID NOT NULL,
  allocation_method public.allocation_method_type NOT NULL,
  source_total_amount NUMERIC(18,4) NOT NULL,
  residual_period_id UUID,
  parameters_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  executed_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, budget_version_id) REFERENCES public.budget_versions(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, account_id) REFERENCES public.chart_of_accounts(company_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.budget_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  from_version_id UUID NOT NULL,
  to_version_id UUID NOT NULL,
  net_delta_amount NUMERIC(18,4) NOT NULL,
  reason TEXT NOT NULL,
  approval_request_id UUID,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, from_version_id) REFERENCES public.budget_versions(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, to_version_id) REFERENCES public.budget_versions(company_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.budget_transfers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  budget_version_id UUID NOT NULL,
  source_budget_line_id UUID NOT NULL,
  target_budget_line_id UUID NOT NULL,
  transfer_amount NUMERIC(18,4) NOT NULL CHECK (transfer_amount > 0),
  currency_code CHAR(3) NOT NULL REFERENCES public.currencies(currency_code),
  reason TEXT NOT NULL,
  status public.approval_request_status NOT NULL DEFAULT 'DRAFT',
  approval_request_id UUID,
  requested_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  executed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, budget_version_id) REFERENCES public.budget_versions(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, source_budget_line_id) REFERENCES public.budget_lines(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, target_budget_line_id) REFERENCES public.budget_lines(company_id, id) ON DELETE RESTRICT,
  CHECK (source_budget_line_id <> target_budget_line_id)
);

CREATE TABLE public.budget_locks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  budget_version_id UUID NOT NULL,
  locked_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  lock_reason TEXT,
  locked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  unlocked_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  unlocked_at TIMESTAMPTZ,
  unlock_reason TEXT,
  FOREIGN KEY (company_id, budget_version_id) REFERENCES public.budget_versions(company_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.budget_approval_steps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  budget_version_id UUID NOT NULL,
  step_order SMALLINT NOT NULL,
  approver_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  decision public.approval_decision_type,
  comment TEXT,
  decided_at TIMESTAMPTZ,
  FOREIGN KEY (company_id, budget_version_id) REFERENCES public.budget_versions(company_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.budget_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  budget_version_id UUID NOT NULL,
  budget_line_id UUID,
  author_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  comment_text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, budget_version_id) REFERENCES public.budget_versions(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, budget_line_id) REFERENCES public.budget_lines(company_id, id) ON DELETE CASCADE
);

CREATE TABLE public.budget_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  budget_version_id UUID NOT NULL,
  storage_path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size_bytes INT NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 15728640),
  uploaded_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, budget_version_id) REFERENCES public.budget_versions(company_id, id) ON DELETE CASCADE
);
