-- =============================================================================
-- Migration: 0005_actual_transactions.sql
-- Purpose  : Actual management transactions (header+lines), staging batches,
--            saved mappings, reconciliation, adjustments, and non-destructive reversals.
-- =============================================================================

CREATE TABLE public.transaction_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  source_code TEXT NOT NULL,
  source_name TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('MANUAL', 'CSV_EXCEL', 'ERP_API', 'ACCOUNTING_API', 'BANK_FEED', 'PAYROLL_FEED')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (company_id, source_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.transaction_mappings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  source_id UUID,
  mapping_name TEXT NOT NULL,
  column_mapping_json JSONB NOT NULL,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, source_id) REFERENCES public.transaction_sources(company_id, id) ON DELETE SET NULL,
  UNIQUE (company_id, mapping_name)
);

CREATE TABLE public.transaction_import_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  source_id UUID NOT NULL,
  file_name TEXT,
  storage_path TEXT,
  file_checksum_sha256 TEXT,
  file_size_bytes INT CHECK (file_size_bytes IS NULL OR (file_size_bytes > 0 AND file_size_bytes <= 10485760)),
  declared_source_total NUMERIC(18,4),
  computed_total NUMERIC(18,4) NOT NULL DEFAULT 0,
  total_rows INT NOT NULL DEFAULT 0,
  valid_rows INT NOT NULL DEFAULT 0,
  error_rows INT NOT NULL DEFAULT 0,
  duplicate_rows INT NOT NULL DEFAULT 0,
  status public.import_batch_status NOT NULL DEFAULT 'UPLOADING',
  uploaded_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  validated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  validated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, source_id) REFERENCES public.transaction_sources(company_id, id) ON DELETE RESTRICT,
  UNIQUE (company_id, id)
);

CREATE TABLE public.transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  source_id UUID NOT NULL,
  import_batch_id UUID,
  fiscal_period_id UUID NOT NULL,
  document_number TEXT NOT NULL,
  external_ref TEXT,
  transaction_date DATE NOT NULL,
  posting_date DATE NOT NULL,
  currency_code CHAR(3) NOT NULL REFERENCES public.currencies(currency_code),
  fx_rate NUMERIC(18,8) NOT NULL DEFAULT 1.00000000 CHECK (fx_rate > 0),
  description TEXT,
  status public.actual_tx_status NOT NULL DEFAULT 'IMPORTED',
  reconciliation_status public.reconciliation_status NOT NULL DEFAULT 'UNRECONCILED',
  is_management_adjustment BOOLEAN NOT NULL DEFAULT FALSE,
  is_late_entry BOOLEAN NOT NULL DEFAULT FALSE,
  is_intercompany BOOLEAN NOT NULL DEFAULT FALSE,
  counterparty_company_id UUID REFERENCES public.companies(id) ON DELETE RESTRICT,
  is_payroll_sensitive BOOLEAN NOT NULL DEFAULT FALSE,
  attachment_storage_path TEXT,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  validated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  validated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, source_id) REFERENCES public.transaction_sources(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, import_batch_id) REFERENCES public.transaction_import_batches(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, fiscal_period_id) REFERENCES public.fiscal_periods(company_id, id) ON DELETE RESTRICT,
  CHECK (counterparty_company_id IS NULL OR counterparty_company_id <> company_id),
  UNIQUE (company_id, id)
);

-- Prevent duplicate external transactions from same source system (except reversed)
CREATE UNIQUE INDEX uq_actual_external_ref ON public.transactions (company_id, source_id, external_ref)
  WHERE external_ref IS NOT NULL AND status <> 'REVERSED';

CREATE TABLE public.transaction_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  transaction_id UUID NOT NULL,
  line_no INT NOT NULL DEFAULT 1,
  account_id UUID NOT NULL,
  branch_id UUID,
  department_id UUID,
  cost_center_id UUID,
  project_id UUID,
  profit_center_id UUID,
  amount_txn NUMERIC(18,4) NOT NULL,
  amount_base NUMERIC(18,4) NOT NULL,
  line_description TEXT,
  is_payroll_detail BOOLEAN NOT NULL DEFAULT FALSE,
  FOREIGN KEY (company_id, transaction_id) REFERENCES public.transactions(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, account_id) REFERENCES public.chart_of_accounts(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, branch_id) REFERENCES public.branches(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, department_id) REFERENCES public.departments(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, cost_center_id) REFERENCES public.cost_centers(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, project_id) REFERENCES public.projects(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, profit_center_id) REFERENCES public.profit_centers(company_id, id) ON DELETE RESTRICT,
  UNIQUE (transaction_id, line_no),
  UNIQUE (company_id, id)
);

CREATE TABLE public.transaction_import_rows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  batch_id UUID NOT NULL,
  row_number INT NOT NULL,
  raw_payload JSONB NOT NULL,
  external_ref TEXT,
  validation_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (validation_status IN ('PENDING', 'VALID', 'ERROR', 'DUPLICATE', 'POSTED')),
  error_code TEXT,
  error_message TEXT,
  duplicate_of_tx_id UUID,
  posted_transaction_id UUID,
  FOREIGN KEY (company_id, batch_id) REFERENCES public.transaction_import_batches(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, duplicate_of_tx_id) REFERENCES public.transactions(company_id, id) ON DELETE SET NULL,
  FOREIGN KEY (company_id, posted_transaction_id) REFERENCES public.transactions(company_id, id) ON DELETE SET NULL
);

CREATE TABLE public.transaction_reconciliations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  fiscal_period_id UUID NOT NULL,
  external_system_name TEXT NOT NULL,
  external_control_total NUMERIC(18,4) NOT NULL,
  finova_computed_total NUMERIC(18,4) NOT NULL,
  variance_amount NUMERIC(18,4) GENERATED ALWAYS AS (finova_computed_total - external_control_total) STORED,
  tolerance_amount NUMERIC(18,4) NOT NULL DEFAULT 0.0000,
  status public.reconciliation_status NOT NULL DEFAULT 'UNRECONCILED',
  notes TEXT,
  reconciled_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  reconciled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, fiscal_period_id) REFERENCES public.fiscal_periods(company_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.transaction_adjustments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  transaction_id UUID NOT NULL,
  adjustment_type TEXT NOT NULL CHECK (adjustment_type IN ('ACCRUAL', 'RECLASSIFICATION', 'ALLOCATION', 'LATE_CATCHUP', 'INTERCOMPANY_ELIM')),
  reason TEXT NOT NULL,
  approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, transaction_id) REFERENCES public.transactions(company_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.transaction_reversals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  original_transaction_id UUID NOT NULL,
  reversal_transaction_id UUID NOT NULL,
  reason TEXT NOT NULL,
  reversed_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  reversed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, original_transaction_id) REFERENCES public.transactions(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, reversal_transaction_id) REFERENCES public.transactions(company_id, id) ON DELETE RESTRICT,
  UNIQUE (original_transaction_id)
);
