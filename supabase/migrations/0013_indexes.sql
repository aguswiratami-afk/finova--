-- =============================================================================
-- Migration: 0013_indexes.sql
-- Purpose  : Query-driven B-tree, composite, partial, covering, and GIN indexes.
-- Note     : Avoids redundant single-column indexes where composite UNIQUE
--            constraints on (company_id, ...) already provide leading coverage.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Identity, Membership & Scope Lookups (Hot Path for Every RLS Check)
-- -----------------------------------------------------------------------------
-- Query served: private.is_company_member & private.has_company_permission
-- Benefit     : Sub-millisecond active membership lookup per JWT auth.uid()
-- Trade-off   : Minimal write overhead (membership changes are infrequent)
CREATE INDEX idx_company_members_user_active
  ON public.company_members (user_id, company_id)
  WHERE status = 'ACTIVE'::public.membership_status;

-- Query served: private.has_scope_access checking department/cc/project scopes
-- Benefit     : Fast index-only scan on member scope verification
CREATE INDEX idx_member_scopes_member_lookup
  ON public.member_scopes (company_id, member_id, scope_type, scope_entity_id);

-- Query served: Permission override evaluation (DENY/ALLOW active check)
CREATE INDEX idx_permission_overrides_lookup
  ON public.permission_overrides (company_id, member_id, permission_id);

-- Query served: Pending invitations by email on user sign-in
CREATE INDEX idx_company_invitations_email_active
  ON public.company_invitations (lower(email), company_id)
  WHERE status = 'INVITED'::public.membership_status;

-- -----------------------------------------------------------------------------
-- 2. Organization & Financial Master Data
-- -----------------------------------------------------------------------------
-- Query served: Resolving posting_date -> fiscal_period_id during actual import/entry
CREATE INDEX idx_fiscal_periods_company_dates
  ON public.fiscal_periods (company_id, start_date, end_date)
  INCLUDE (fiscal_year_id, status);

-- Query served: Latest FX rate lookup by currency pair & type
CREATE INDEX idx_exchange_rates_lookup
  ON public.exchange_rates (company_id, from_currency, to_currency, rate_type, rate_date DESC);

-- Query served: Hierarchical CoA tree rendering & postable account filtering
CREATE INDEX idx_coa_company_type_active
  ON public.chart_of_accounts (company_id, account_type, is_postable)
  WHERE is_active = TRUE;

-- -----------------------------------------------------------------------------
-- 3. Budget Management (High-Volume Multi-Dimensional Reporting)
-- -----------------------------------------------------------------------------
-- Query served: Budget grid load & Budget vs Actual rollups per version & period
-- Benefit     : Covering index includes amount_base to minimize heap fetches
-- Trade-off   : Moderate write cost during bulk budget import/allocation
CREATE INDEX idx_budget_lines_version_period_account
  ON public.budget_lines (company_id, budget_version_id, fiscal_period_id, account_id)
  INCLUDE (department_id, cost_center_id, project_id, amount_base);

-- Query served: Department / Cost Center Budget Owner filtered views
CREATE INDEX idx_budget_lines_dept_cc
  ON public.budget_lines (company_id, budget_version_id, department_id, cost_center_id)
  WHERE department_id IS NOT NULL OR cost_center_id IS NOT NULL;

-- Query served: Project budgeting drilldown
CREATE INDEX idx_budget_lines_project
  ON public.budget_lines (company_id, budget_version_id, project_id)
  WHERE project_id IS NOT NULL;

-- Query served: Active budget versions listing per fiscal year
CREATE INDEX idx_budget_versions_company_fy_status
  ON public.budget_versions (company_id, fiscal_year_id, status, created_at DESC);

-- -----------------------------------------------------------------------------
-- 4. Actual Transactions (Largest Operational Table)
-- -----------------------------------------------------------------------------
-- Query served: Actual monitoring, P&L period close & transaction register pagination
-- Benefit     : Supports keyset/cursor pagination by (posting_date DESC, id DESC)
CREATE INDEX idx_transactions_company_period_date
  ON public.transactions (company_id, fiscal_period_id, posting_date DESC, id DESC)
  WHERE status <> 'REVERSED'::public.actual_tx_status;

-- Query served: Batch drilldown & import reconciliation
CREATE INDEX idx_transactions_import_batch
  ON public.transactions (company_id, import_batch_id)
  WHERE import_batch_id IS NOT NULL;

-- Query served: Multi-dimensional actual aggregation (P&L, Dept, Cost Center, Project)
CREATE INDEX idx_tx_lines_company_account_dims
  ON public.transaction_lines (company_id, account_id, department_id, cost_center_id, project_id)
  INCLUDE (amount_base);

-- Query served: Staging row error inspection during CSV/Excel import wizard
CREATE INDEX idx_import_rows_batch_status
  ON public.transaction_import_rows (company_id, batch_id, validation_status, row_number);

-- -----------------------------------------------------------------------------
-- 5. Commitments & Anti-Double-Counting
-- -----------------------------------------------------------------------------
-- Query served: Open commitments monitoring & Available Budget calculation
-- Benefit     : Partial index skips fully consumed/cancelled POs, keeping index tiny
CREATE INDEX idx_commitments_open_status
  ON public.commitments (company_id, status, commitment_date DESC)
  WHERE status IN (
    'REQUESTED'::public.commitment_status,
    'APPROVED'::public.commitment_status,
    'CONTRACTED'::public.commitment_status,
    'PARTIALLY_CONSUMED'::public.commitment_status
  );

-- Query served: Commitment line budget check by period/account/dept
CREATE INDEX idx_commitment_lines_budget_check
  ON public.commitment_lines (company_id, fiscal_period_id, account_id, department_id)
  INCLUDE (open_amount_base);

-- -----------------------------------------------------------------------------
-- 6. Forecast & Scenarios
-- -----------------------------------------------------------------------------
-- Query served: Rolling forecast & scenario comparison queries
CREATE INDEX idx_forecast_lines_run_period_account
  ON public.forecast_lines (company_id, forecast_run_id, fiscal_period_id, account_id)
  INCLUDE (source_layer, amount_base);

-- Query served: JSONB inspection of forecast run assumption snapshots (justified GIN)
CREATE INDEX idx_forecast_runs_assumptions_gin
  ON public.forecast_runs USING GIN (assumptions_snapshot_json);

-- -----------------------------------------------------------------------------
-- 7. Approval Workflows & Inbox Queue
-- -----------------------------------------------------------------------------
-- Query served: Approval Queue (Pending items per company ordered by SLA/submission)
CREATE INDEX idx_approval_requests_pending
  ON public.approval_requests (company_id, status, submitted_at DESC)
  WHERE status IN (
    'SUBMITTED'::public.approval_request_status,
    'IN_REVIEW'::public.approval_request_status
  );

-- Query served: Approver personal inbox ("My Pending Approvals")
CREATE INDEX idx_approval_assignments_inbox
  ON public.approval_assignments (company_id, assigned_user_id, assigned_role_id, due_at)
  WHERE status = 'PENDING';

-- Query served: Polymorphic lookup from target entity (budget/commitment) to workflow
CREATE INDEX idx_approval_requests_target
  ON public.approval_requests (company_id, target_entity_type, target_entity_id);

-- -----------------------------------------------------------------------------
-- 8. Macro Intelligence & Audit Governance
-- -----------------------------------------------------------------------------
-- Query served: Macro intelligence feed filtered by verification status & category
CREATE INDEX idx_external_news_feed
  ON public.external_news (verification_status, event_category, published_at DESC);

-- Query served: Audit Log Explorer filtered by company, entity, and time window
CREATE INDEX idx_audit_logs_company_time
  ON public.audit_logs (company_id, occurred_at DESC);

CREATE INDEX idx_audit_logs_entity_lookup
  ON public.audit_logs (company_id, entity_type, entity_id, occurred_at DESC);

-- Query served: Unread user notifications badge & dropdown
CREATE INDEX idx_notification_events_unread
  ON public.notification_events (recipient_user_id, company_id, created_at DESC)
  WHERE is_read = FALSE;
