-- =============================================================================
-- Migration: 0017_consolidation_eliminations.sql
-- Purpose  : Master Prompter 13 remediation — Multi-Company Consolidation
--            Translation Policies, Intercompany Elimination Ledger, and
--            Consolidation Reconciliation Runs with strict FORCE RLS.
-- Note     : Non-destructive additive migration preserving 0001..0016.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.consolidation_translation_policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  consolidation_group_id UUID NOT NULL REFERENCES public.consolidation_groups(id) ON DELETE CASCADE,
  income_statement_rate_type TEXT NOT NULL DEFAULT 'AVERAGE' CHECK (income_statement_rate_type IN ('SPOT', 'AVERAGE', 'CLOSING', 'HISTORICAL')),
  balance_sheet_rate_type TEXT NOT NULL DEFAULT 'CLOSING' CHECK (balance_sheet_rate_type IN ('SPOT', 'AVERAGE', 'CLOSING', 'HISTORICAL')),
  cash_flow_rate_type TEXT NOT NULL DEFAULT 'AVERAGE' CHECK (cash_flow_rate_type IN ('SPOT', 'AVERAGE', 'CLOSING', 'HISTORICAL')),
  historical_investment_rate_type TEXT NOT NULL DEFAULT 'HISTORICAL' CHECK (historical_investment_rate_type IN ('SPOT', 'AVERAGE', 'CLOSING', 'HISTORICAL')),
  intercompany_rate_type TEXT NOT NULL DEFAULT 'SPOT' CHECK (intercompany_rate_type IN ('SPOT', 'AVERAGE', 'CLOSING', 'HISTORICAL')),
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (consolidation_group_id)
);

CREATE TABLE IF NOT EXISTS public.consolidation_elimination_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  consolidation_group_id UUID NOT NULL REFERENCES public.consolidation_groups(id) ON DELETE RESTRICT,
  reporting_period TEXT NOT NULL CHECK (reporting_period ~ '^\d{4}-\d{2}$'),
  seller_company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  buyer_company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  intercompany_account_code TEXT NOT NULL,
  reference_tx_id TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('REVENUE_COGS', 'RECEIVABLE_PAYABLE', 'MANAGEMENT_FEE', 'INTEREST')),
  transaction_currency CHAR(3) NOT NULL REFERENCES public.currencies(currency_code),
  transaction_amount NUMERIC(18,4) NOT NULL CHECK (transaction_amount > 0),
  reporting_currency CHAR(3) NOT NULL REFERENCES public.currencies(currency_code),
  exchange_rate_used NUMERIC(18,6) NOT NULL CHECK (exchange_rate_used > 0),
  reporting_amount NUMERIC(18,4) NOT NULL CHECK (reporting_amount > 0),
  status TEXT NOT NULL DEFAULT 'IDENTIFIED' CHECK (
    status IN ('IDENTIFIED', 'MATCHED', 'REVIEWED', 'ELIMINATED', 'RECONCILED', 'PUBLISHED', 'REVERSED')
  ),
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reversed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reversal_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (seller_company_id <> buyer_company_id)
);

-- Prevent duplicate active elimination for the same intercompany reference within a group & period
CREATE UNIQUE INDEX IF NOT EXISTS uq_consolidation_active_elimination
  ON public.consolidation_elimination_entries (
    consolidation_group_id,
    reporting_period,
    seller_company_id,
    buyer_company_id,
    reference_tx_id
  )
  WHERE status <> 'REVERSED';

CREATE TABLE IF NOT EXISTS public.consolidation_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  consolidation_group_id UUID NOT NULL REFERENCES public.consolidation_groups(id) ON DELETE RESTRICT,
  reporting_period TEXT NOT NULL CHECK (reporting_period ~ '^\d{4}-\d{2}$'),
  reporting_currency CHAR(3) NOT NULL REFERENCES public.currencies(currency_code),
  pre_elimination_revenue NUMERIC(18,4) NOT NULL DEFAULT 0,
  pre_elimination_cogs NUMERIC(18,4) NOT NULL DEFAULT 0,
  pre_elimination_opex NUMERIC(18,4) NOT NULL DEFAULT 0,
  total_eliminated_revenue NUMERIC(18,4) NOT NULL DEFAULT 0,
  total_eliminated_cogs NUMERIC(18,4) NOT NULL DEFAULT 0,
  total_eliminated_opex NUMERIC(18,4) NOT NULL DEFAULT 0,
  post_elimination_ebitda NUMERIC(18,4) NOT NULL DEFAULT 0,
  reconciled BOOLEAN NOT NULL DEFAULT TRUE,
  executed_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  executed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_consolidation_elim_group_period
  ON public.consolidation_elimination_entries (consolidation_group_id, reporting_period, status);
CREATE INDEX IF NOT EXISTS idx_consolidation_runs_group_period
  ON public.consolidation_runs (consolidation_group_id, reporting_period, executed_at DESC);

DO $$
DECLARE
  v_tbl TEXT;
  v_tables TEXT[] := ARRAY[
    'consolidation_translation_policies',
    'consolidation_elimination_entries',
    'consolidation_runs'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY;', v_tbl);
  END LOOP;
END $$;

CREATE POLICY consolidation_translation_select ON public.consolidation_translation_policies
  FOR SELECT TO authenticated
  USING (
    private.is_platform_admin()
    OR EXISTS (
      SELECT 1 FROM public.consolidation_group_members cgm
      WHERE cgm.consolidation_group_id = consolidation_translation_policies.consolidation_group_id
        AND private.is_company_member(cgm.company_id)
    )
  );

CREATE POLICY consolidation_translation_write ON public.consolidation_translation_policies
  FOR ALL TO authenticated
  USING (
    private.is_platform_admin()
    OR EXISTS (
      SELECT 1 FROM public.consolidation_group_members cgm
      WHERE cgm.consolidation_group_id = consolidation_translation_policies.consolidation_group_id
        AND private.has_company_permission(cgm.company_id, 'company.update')
    )
  )
  WITH CHECK (
    private.is_platform_admin()
    OR EXISTS (
      SELECT 1 FROM public.consolidation_group_members cgm
      WHERE cgm.consolidation_group_id = consolidation_translation_policies.consolidation_group_id
        AND private.has_company_permission(cgm.company_id, 'company.update')
    )
  );

CREATE POLICY consolidation_elim_select ON public.consolidation_elimination_entries
  FOR SELECT TO authenticated
  USING (
    private.is_platform_admin()
    OR (
      private.has_company_permission(seller_company_id, 'report.read')
      OR private.has_company_permission(buyer_company_id, 'report.read')
    )
  );

CREATE POLICY consolidation_elim_write ON public.consolidation_elimination_entries
  FOR ALL TO authenticated
  USING (
    private.is_platform_admin()
    OR private.has_company_permission(seller_company_id, 'actual.reconcile')
    OR private.has_company_permission(buyer_company_id, 'actual.reconcile')
  )
  WITH CHECK (
    private.is_platform_admin()
    OR (
      (
        private.has_company_permission(seller_company_id, 'actual.reconcile')
        OR private.has_company_permission(buyer_company_id, 'actual.reconcile')
      )
      AND EXISTS (
        SELECT 1 FROM public.consolidation_group_members cgm1
        WHERE cgm1.consolidation_group_id = consolidation_elimination_entries.consolidation_group_id
          AND cgm1.company_id = seller_company_id
      )
      AND EXISTS (
        SELECT 1 FROM public.consolidation_group_members cgm2
        WHERE cgm2.consolidation_group_id = consolidation_elimination_entries.consolidation_group_id
          AND cgm2.company_id = buyer_company_id
      )
    )
  );

CREATE POLICY consolidation_runs_select ON public.consolidation_runs
  FOR SELECT TO authenticated
  USING (
    private.is_platform_admin()
    OR EXISTS (
      SELECT 1 FROM public.consolidation_group_members cgm
      WHERE cgm.consolidation_group_id = consolidation_runs.consolidation_group_id
        AND private.has_company_permission(cgm.company_id, 'report.read')
    )
  );

CREATE POLICY consolidation_runs_insert ON public.consolidation_runs
  FOR INSERT TO authenticated
  WITH CHECK (
    private.is_platform_admin()
    OR EXISTS (
      SELECT 1 FROM public.consolidation_group_members cgm
      WHERE cgm.consolidation_group_id = consolidation_runs.consolidation_group_id
        AND private.has_company_permission(cgm.company_id, 'report.read')
    )
  );
