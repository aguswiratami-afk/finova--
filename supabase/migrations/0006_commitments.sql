-- =============================================================================
-- Migration: 0006_commitments.sql
-- Purpose  : Purchase/contract commitments, partial actual consumption links
--            (anti-double counting), releases, and status history.
-- =============================================================================

CREATE TABLE public.commitment_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  source_code TEXT NOT NULL,
  source_name TEXT NOT NULL,
  UNIQUE (company_id, source_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.commitments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  source_id UUID,
  doc_type public.commitment_doc_type NOT NULL DEFAULT 'PO',
  doc_number TEXT NOT NULL,
  external_ref TEXT,
  vendor_name TEXT NOT NULL,
  commitment_date DATE NOT NULL,
  expected_realization_date DATE,
  currency_code CHAR(3) NOT NULL REFERENCES public.currencies(currency_code),
  fx_rate NUMERIC(18,8) NOT NULL DEFAULT 1.00000000 CHECK (fx_rate > 0),
  approved_amount_base NUMERIC(18,4) NOT NULL CHECK (approved_amount_base >= 0),
  consumed_amount_base NUMERIC(18,4) NOT NULL DEFAULT 0 CHECK (consumed_amount_base >= 0),
  released_amount_base NUMERIC(18,4) NOT NULL DEFAULT 0 CHECK (released_amount_base >= 0),
  open_amount_base NUMERIC(18,4) GENERATED ALWAYS AS (GREATEST(0, approved_amount_base - consumed_amount_base - released_amount_base)) STORED,
  status public.commitment_status NOT NULL DEFAULT 'APPROVED',
  is_unbudgeted_override BOOLEAN NOT NULL DEFAULT FALSE,
  override_reason TEXT,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, source_id) REFERENCES public.commitment_sources(company_id, id) ON DELETE SET NULL,
  CHECK (consumed_amount_base + released_amount_base <= approved_amount_base),
  UNIQUE (company_id, doc_type, doc_number),
  UNIQUE (company_id, id)
);

CREATE TABLE public.commitment_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  commitment_id UUID NOT NULL,
  line_no INT NOT NULL DEFAULT 1,
  fiscal_period_id UUID NOT NULL,
  account_id UUID NOT NULL,
  branch_id UUID,
  department_id UUID,
  cost_center_id UUID,
  project_id UUID,
  approved_amount_base NUMERIC(18,4) NOT NULL CHECK (approved_amount_base >= 0),
  consumed_amount_base NUMERIC(18,4) NOT NULL DEFAULT 0 CHECK (consumed_amount_base >= 0),
  released_amount_base NUMERIC(18,4) NOT NULL DEFAULT 0 CHECK (released_amount_base >= 0),
  open_amount_base NUMERIC(18,4) GENERATED ALWAYS AS (GREATEST(0, approved_amount_base - consumed_amount_base - released_amount_base)) STORED,
  description TEXT,
  FOREIGN KEY (company_id, commitment_id) REFERENCES public.commitments(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, fiscal_period_id) REFERENCES public.fiscal_periods(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, account_id) REFERENCES public.chart_of_accounts(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, branch_id) REFERENCES public.branches(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, department_id) REFERENCES public.departments(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, cost_center_id) REFERENCES public.cost_centers(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, project_id) REFERENCES public.projects(company_id, id) ON DELETE RESTRICT,
  CHECK (consumed_amount_base + released_amount_base <= approved_amount_base),
  UNIQUE (commitment_id, line_no),
  UNIQUE (company_id, id)
);

-- Explicit link between commitment lines & actual transaction lines prevents double counting
CREATE TABLE public.commitment_actual_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  commitment_line_id UUID NOT NULL,
  transaction_line_id UUID NOT NULL,
  consumed_amount_base NUMERIC(18,4) NOT NULL CHECK (consumed_amount_base > 0),
  linked_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  linked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, commitment_line_id) REFERENCES public.commitment_lines(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, transaction_line_id) REFERENCES public.transaction_lines(company_id, id) ON DELETE RESTRICT,
  UNIQUE (commitment_line_id, transaction_line_id)
);

CREATE TABLE public.commitment_releases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  commitment_id UUID NOT NULL,
  commitment_line_id UUID,
  released_amount_base NUMERIC(18,4) NOT NULL CHECK (released_amount_base > 0),
  release_type TEXT NOT NULL CHECK (release_type IN ('PARTIAL_RELEASE', 'CLOSE_REMAINDER', 'FULL_CANCELLATION')),
  reason TEXT NOT NULL,
  released_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  released_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, commitment_id) REFERENCES public.commitments(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, commitment_line_id) REFERENCES public.commitment_lines(company_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.commitment_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  commitment_id UUID NOT NULL,
  previous_status public.commitment_status,
  new_status public.commitment_status NOT NULL,
  changed_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  reason TEXT,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, commitment_id) REFERENCES public.commitments(company_id, id) ON DELETE CASCADE
);
