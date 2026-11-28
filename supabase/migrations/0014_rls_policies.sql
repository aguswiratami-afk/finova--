-- =============================================================================
-- Migration: 0014_rls_policies.sql
-- Purpose  : Strict Multi-Tenant Row Level Security (ENABLE + FORCE RLS),
--            explicit SELECT/INSERT/UPDATE/DELETE policies, security_invoker
--            reporting views, guarded materialized view, and storage policies.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- SECTION 1: PRIVILEGE HARDENING FOR IMMUTABLE TABLES
-- -----------------------------------------------------------------------------
REVOKE UPDATE, DELETE ON public.audit_logs FROM authenticated, anon;
REVOKE UPDATE, DELETE ON public.data_change_history FROM authenticated, anon;
REVOKE UPDATE, DELETE ON public.approval_actions FROM authenticated, anon;
REVOKE UPDATE, DELETE ON public.security_events FROM authenticated, anon;

-- -----------------------------------------------------------------------------
-- SECTION 2: ENABLE & FORCE ROW LEVEL SECURITY ON ALL PUBLIC TABLES
-- -----------------------------------------------------------------------------
-- Note: `service_role` in Supabase carries BYPASSRLS, so backend edge/jobs work
-- while `authenticated` and table owners remain strictly subject to RLS.

DO $$
DECLARE
  v_tbl TEXT;
  v_tables TEXT[] := ARRAY[
    'profiles', 'organization_groups', 'companies', 'company_bootstrap_requests',
    'company_policies', 'permissions', 'roles', 'role_permissions',
    'company_members', 'company_invitations', 'member_role_assignments',
    'member_scopes', 'permission_overrides', 'legal_entities', 'locations',
    'branches', 'business_units', 'divisions', 'departments', 'cost_centers',
    'profit_centers', 'projects', 'project_cost_centers', 'organization_hierarchies',
    'currencies', 'countries', 'canonical_reporting_lines', 'fiscal_years',
    'fiscal_periods', 'exchange_rates', 'account_categories', 'account_groups',
    'financial_classifications', 'chart_of_accounts', 'financial_mapping_rules',
    'financial_dimensions', 'financial_dimension_values', 'consolidation_groups',
    'consolidation_group_members', 'budget_scenarios', 'budget_versions',
    'budget_lines', 'budget_allocations', 'budget_revisions', 'budget_transfers',
    'budget_locks', 'budget_approval_steps', 'budget_comments', 'budget_attachments',
    'transaction_sources', 'transaction_mappings', 'transaction_import_batches',
    'transactions', 'transaction_lines', 'transaction_import_rows',
    'transaction_reconciliations', 'transaction_adjustments', 'transaction_reversals',
    'commitment_sources', 'commitments', 'commitment_lines',
    'commitment_actual_links', 'commitment_releases', 'commitment_status_history',
    'forecast_versions', 'scenario_definitions', 'forecast_runs',
    'forecast_drivers', 'forecast_assumptions', 'forecast_lines',
    'scenario_parameters', 'scenario_results', 'scenario_comparisons',
    'approval_workflows', 'approval_workflow_versions', 'approval_steps',
    'approval_delegations', 'approval_requests', 'approval_assignments',
    'approval_actions', 'approval_comments', 'industry_templates',
    'industry_template_versions', 'industry_kpis', 'industry_budget_templates',
    'industry_forecast_drivers', 'company_industry_templates', 'news_sources',
    'external_news', 'economic_indicators', 'economic_indicator_observations',
    'industry_exposures', 'financial_exposures', 'impact_assessments',
    'impact_assessment_factors', 'intelligence_reviews', 'mitigation_actions',
    'audit_logs', 'data_change_history', 'user_activity_logs', 'import_logs',
    'integration_api_keys', 'integration_logs', 'security_events',
    'system_settings', 'notification_events', 'formula_definitions', 'saved_report_views'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY;', v_tbl);
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- SECTION 3: GLOBAL REFERENCE TABLES (Read-Only Authenticated, Platform Admin Write)
-- -----------------------------------------------------------------------------
CREATE POLICY currencies_select_auth ON public.currencies FOR SELECT TO authenticated USING (auth.uid() IS NOT NULL);
CREATE POLICY currencies_write_admin ON public.currencies FOR ALL TO authenticated
  USING (private.is_platform_admin()) WITH CHECK (private.is_platform_admin());

CREATE POLICY countries_select_auth ON public.countries FOR SELECT TO authenticated USING (auth.uid() IS NOT NULL);
CREATE POLICY countries_write_admin ON public.countries FOR ALL TO authenticated
  USING (private.is_platform_admin()) WITH CHECK (private.is_platform_admin());

CREATE POLICY canonical_lines_select_auth ON public.canonical_reporting_lines FOR SELECT TO authenticated USING (auth.uid() IS NOT NULL);
CREATE POLICY canonical_lines_write_admin ON public.canonical_reporting_lines FOR ALL TO authenticated
  USING (private.is_platform_admin()) WITH CHECK (private.is_platform_admin());

CREATE POLICY permissions_select_auth ON public.permissions FOR SELECT TO authenticated USING (auth.uid() IS NOT NULL);
CREATE POLICY permissions_write_admin ON public.permissions FOR ALL TO authenticated
  USING (private.is_platform_admin()) WITH CHECK (private.is_platform_admin());

CREATE POLICY industry_templates_select_auth ON public.industry_templates FOR SELECT TO authenticated USING (auth.uid() IS NOT NULL);
CREATE POLICY industry_templates_write_admin ON public.industry_templates FOR ALL TO authenticated
  USING (private.is_platform_admin()) WITH CHECK (private.is_platform_admin());

CREATE POLICY industry_template_versions_select_auth ON public.industry_template_versions FOR SELECT TO authenticated USING (auth.uid() IS NOT NULL);
CREATE POLICY industry_template_versions_write_admin ON public.industry_template_versions FOR ALL TO authenticated
  USING (private.is_platform_admin()) WITH CHECK (private.is_platform_admin());

CREATE POLICY industry_kpis_select_auth ON public.industry_kpis FOR SELECT TO authenticated USING (auth.uid() IS NOT NULL);
CREATE POLICY industry_kpis_write_admin ON public.industry_kpis FOR ALL TO authenticated
  USING (private.is_platform_admin()) WITH CHECK (private.is_platform_admin());

CREATE POLICY industry_budget_tpl_select_auth ON public.industry_budget_templates FOR SELECT TO authenticated USING (auth.uid() IS NOT NULL);
CREATE POLICY industry_budget_tpl_write_admin ON public.industry_budget_templates FOR ALL TO authenticated
  USING (private.is_platform_admin()) WITH CHECK (private.is_platform_admin());

CREATE POLICY industry_drivers_select_auth ON public.industry_forecast_drivers FOR SELECT TO authenticated USING (auth.uid() IS NOT NULL);
CREATE POLICY industry_drivers_write_admin ON public.industry_forecast_drivers FOR ALL TO authenticated
  USING (private.is_platform_admin()) WITH CHECK (private.is_platform_admin());

CREATE POLICY industry_exposures_select_auth ON public.industry_exposures FOR SELECT TO authenticated USING (auth.uid() IS NOT NULL);
CREATE POLICY industry_exposures_write_admin ON public.industry_exposures FOR ALL TO authenticated
  USING (private.is_platform_admin()) WITH CHECK (private.is_platform_admin());

-- -----------------------------------------------------------------------------
-- SECTION 4: IDENTITY, COMPANY & MEMBERSHIP POLICIES
-- -----------------------------------------------------------------------------
-- profiles: Users see own profile or co-members within same active company
CREATE POLICY profiles_select ON public.profiles FOR SELECT TO authenticated
  USING (
    id = auth.uid()
    OR private.is_platform_admin()
    OR EXISTS (
      SELECT 1 FROM public.company_members cm_self
      JOIN public.company_members cm_other ON cm_self.company_id = cm_other.company_id
      WHERE cm_self.user_id = auth.uid() AND cm_self.status = 'ACTIVE'
        AND cm_other.user_id = profiles.id AND cm_other.status = 'ACTIVE'
    )
  );
CREATE POLICY profiles_insert_self ON public.profiles FOR INSERT TO authenticated
  WITH CHECK (id = auth.uid() AND is_platform_admin = FALSE);
CREATE POLICY profiles_update_self ON public.profiles FOR UPDATE TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid() AND is_platform_admin = (SELECT p.is_platform_admin FROM public.profiles p WHERE p.id = auth.uid()));

-- organization_groups & consolidation_groups
CREATE POLICY org_groups_select ON public.organization_groups FOR SELECT TO authenticated
  USING (
    private.is_platform_admin()
    OR EXISTS (SELECT 1 FROM public.companies c WHERE c.group_id = organization_groups.id AND private.is_company_member(c.id))
  );
CREATE POLICY org_groups_insert ON public.organization_groups FOR INSERT TO authenticated
  WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY org_groups_update ON public.organization_groups FOR UPDATE TO authenticated
  USING (private.is_platform_admin() OR created_by = auth.uid())
  WITH CHECK (private.is_platform_admin() OR created_by = auth.uid());

CREATE POLICY consolidation_groups_select ON public.consolidation_groups FOR SELECT TO authenticated
  USING (
    private.is_platform_admin()
    OR EXISTS (SELECT 1 FROM public.consolidation_group_members cgm WHERE cgm.consolidation_group_id = consolidation_groups.id AND private.is_company_member(cgm.company_id))
  );
CREATE POLICY consolidation_groups_manage ON public.consolidation_groups FOR ALL TO authenticated
  USING (private.is_platform_admin()) WITH CHECK (private.is_platform_admin());

CREATE POLICY consolidation_members_select ON public.consolidation_group_members FOR SELECT TO authenticated
  USING (private.is_company_member(company_id) OR private.is_platform_admin());
CREATE POLICY consolidation_members_manage ON public.consolidation_group_members FOR ALL TO authenticated
  USING (private.has_company_permission(company_id, 'company.update'))
  WITH CHECK (private.has_company_permission(company_id, 'company.update'));

-- companies: Direct insert blocked for normal users -> must go via RPC create_company_with_owner
CREATE POLICY companies_select ON public.companies FOR SELECT TO authenticated
  USING (private.is_company_member(id) OR private.is_platform_admin());
CREATE POLICY companies_insert_blocked ON public.companies FOR INSERT TO authenticated
  WITH CHECK (private.is_platform_admin());
CREATE POLICY companies_update ON public.companies FOR UPDATE TO authenticated
  USING (private.has_company_permission(id, 'company.update'))
  WITH CHECK (private.has_company_permission(id, 'company.update'));
CREATE POLICY companies_delete_blocked ON public.companies FOR DELETE TO authenticated
  USING (FALSE);

CREATE POLICY bootstrap_req_select ON public.company_bootstrap_requests FOR SELECT TO authenticated
  USING (user_id = auth.uid());

-- company_policies
CREATE POLICY company_policies_select ON public.company_policies FOR SELECT TO authenticated
  USING (private.is_company_member(company_id));
CREATE POLICY company_policies_update ON public.company_policies FOR UPDATE TO authenticated
  USING (private.has_company_permission(company_id, 'company.update'))
  WITH CHECK (private.has_company_permission(company_id, 'company.update'));

-- roles & role_permissions
CREATE POLICY roles_select ON public.roles FOR SELECT TO authenticated
  USING (company_id IS NULL OR private.is_company_member(company_id) OR private.is_platform_admin());
CREATE POLICY roles_write ON public.roles FOR ALL TO authenticated
  USING (company_id IS NOT NULL AND private.has_company_permission(company_id, 'member.manage') AND is_platform_role = FALSE)
  WITH CHECK (company_id IS NOT NULL AND private.has_company_permission(company_id, 'member.manage') AND is_platform_role = FALSE);

CREATE POLICY role_permissions_select ON public.role_permissions FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.roles r WHERE r.id = role_permissions.role_id AND (r.company_id IS NULL OR private.is_company_member(r.company_id))));

-- company_members, invitations, role assignments, scopes, overrides
CREATE POLICY company_members_select ON public.company_members FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR private.is_company_member(company_id));
CREATE POLICY company_members_manage ON public.company_members FOR UPDATE TO authenticated
  USING (private.has_company_permission(company_id, 'member.manage'))
  WITH CHECK (private.has_company_permission(company_id, 'member.manage'));
CREATE POLICY company_members_delete_blocked ON public.company_members FOR DELETE TO authenticated
  USING (FALSE); -- Soft-revoke status='REVOKED' only

CREATE POLICY company_invitations_select ON public.company_invitations FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'member.invite') OR lower(email) = lower(COALESCE(auth.jwt()->>'email', '')));
CREATE POLICY company_invitations_manage ON public.company_invitations FOR ALL TO authenticated
  USING (private.has_company_permission(company_id, 'member.invite'))
  WITH CHECK (private.has_company_permission(company_id, 'member.invite'));

CREATE POLICY member_roles_select ON public.member_role_assignments FOR SELECT TO authenticated
  USING (private.is_company_member(company_id));
CREATE POLICY member_roles_write ON public.member_role_assignments FOR ALL TO authenticated
  USING (private.has_company_permission(company_id, 'member.manage'))
  WITH CHECK (private.has_company_permission(company_id, 'member.manage'));

CREATE POLICY member_scopes_select ON public.member_scopes FOR SELECT TO authenticated
  USING (private.is_company_member(company_id));
CREATE POLICY member_scopes_write ON public.member_scopes FOR ALL TO authenticated
  USING (private.has_company_permission(company_id, 'member.manage'))
  WITH CHECK (private.has_company_permission(company_id, 'member.manage'));

CREATE POLICY perm_overrides_select ON public.permission_overrides FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'member.manage') OR private.has_company_permission(company_id, 'audit.read'));
CREATE POLICY perm_overrides_write ON public.permission_overrides FOR ALL TO authenticated
  USING (private.has_company_permission(company_id, 'member.manage'))
  WITH CHECK (private.has_company_permission(company_id, 'member.manage'));

-- Organization Structure & Financial Master Data (Read = Company Member, Write = config.manage / company.update)
DO $$
DECLARE
  v_tbl TEXT;
  v_org_master_tables TEXT[] := ARRAY[
    'legal_entities', 'locations', 'branches', 'business_units', 'divisions',
    'departments', 'cost_centers', 'profit_centers', 'projects',
    'project_cost_centers', 'organization_hierarchies', 'fiscal_years',
    'fiscal_periods', 'exchange_rates', 'account_categories', 'account_groups',
    'financial_classifications', 'chart_of_accounts', 'financial_mapping_rules',
    'financial_dimensions', 'financial_dimension_values', 'company_industry_templates',
    'transaction_sources', 'transaction_mappings', 'commitment_sources'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_org_master_tables LOOP
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (private.is_company_member(company_id));',
      v_tbl || '_select', v_tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (private.has_company_permission(company_id, ''company.update''));',
      v_tbl || '_insert', v_tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (private.has_company_permission(company_id, ''company.update'')) WITH CHECK (private.has_company_permission(company_id, ''company.update''));',
      v_tbl || '_update', v_tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (FALSE);',
      v_tbl || '_delete_blocked', v_tbl
    );
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- SECTION 5: BUDGET DOMAIN RLS POLICIES
-- -----------------------------------------------------------------------------
CREATE POLICY budget_scenarios_select ON public.budget_scenarios FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'budget.read'));
CREATE POLICY budget_scenarios_write ON public.budget_scenarios FOR ALL TO authenticated
  USING (private.has_company_permission(company_id, 'budget.create'))
  WITH CHECK (private.has_company_permission(company_id, 'budget.create'));

-- budget_versions: Direct status transitions to APPROVED/PUBLISHED/LOCKED blocked; must use RPC
CREATE POLICY budget_versions_select ON public.budget_versions FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'budget.read'));
CREATE POLICY budget_versions_insert ON public.budget_versions FOR INSERT TO authenticated
  WITH CHECK (private.has_company_permission(company_id, 'budget.create') AND status = 'DRAFT'::public.budget_status);
CREATE POLICY budget_versions_update ON public.budget_versions FOR UPDATE TO authenticated
  USING (private.has_company_permission(company_id, 'budget.update') AND status IN ('DRAFT'::public.budget_status, 'RETURNED'::public.budget_status) AND is_locked = FALSE)
  WITH CHECK (private.has_company_permission(company_id, 'budget.update') AND status IN ('DRAFT'::public.budget_status, 'RETURNED'::public.budget_status) AND is_locked = FALSE);
CREATE POLICY budget_versions_delete ON public.budget_versions FOR DELETE TO authenticated
  USING (private.has_company_permission(company_id, 'budget.create') AND status = 'DRAFT'::public.budget_status AND created_by = auth.uid());

-- budget_lines: Scoped by department/cost_center/project/branch + budget version lock state
CREATE POLICY budget_lines_select ON public.budget_lines FOR SELECT TO authenticated
  USING (
    private.has_company_permission(company_id, 'budget.read')
    AND private.has_scope_access(company_id, department_id, cost_center_id, project_id, branch_id)
  );
CREATE POLICY budget_lines_insert ON public.budget_lines FOR INSERT TO authenticated
  WITH CHECK (
    private.has_company_permission(company_id, 'budget.update')
    AND private.has_scope_access(company_id, department_id, cost_center_id, project_id, branch_id)
    AND EXISTS (
      SELECT 1 FROM public.budget_versions bv
      WHERE bv.id = budget_lines.budget_version_id AND bv.company_id = budget_lines.company_id
        AND bv.is_locked = FALSE AND bv.status IN ('DRAFT'::public.budget_status, 'RETURNED'::public.budget_status)
    )
  );
CREATE POLICY budget_lines_update ON public.budget_lines FOR UPDATE TO authenticated
  USING (
    private.has_company_permission(company_id, 'budget.update')
    AND private.has_scope_access(company_id, department_id, cost_center_id, project_id, branch_id)
    AND EXISTS (
      SELECT 1 FROM public.budget_versions bv
      WHERE bv.id = budget_lines.budget_version_id AND bv.company_id = budget_lines.company_id
        AND bv.is_locked = FALSE AND bv.status IN ('DRAFT'::public.budget_status, 'RETURNED'::public.budget_status)
    )
  )
  WITH CHECK (
    private.has_company_permission(company_id, 'budget.update')
    AND private.has_scope_access(company_id, department_id, cost_center_id, project_id, branch_id)
  );
CREATE POLICY budget_lines_delete ON public.budget_lines FOR DELETE TO authenticated
  USING (
    private.has_company_permission(company_id, 'budget.update')
    AND private.has_scope_access(company_id, department_id, cost_center_id, project_id, branch_id)
    AND EXISTS (
      SELECT 1 FROM public.budget_versions bv
      WHERE bv.id = budget_lines.budget_version_id AND bv.company_id = budget_lines.company_id
        AND bv.is_locked = FALSE AND bv.status IN ('DRAFT'::public.budget_status, 'RETURNED'::public.budget_status)
    )
  );

-- Supporting budget tables
CREATE POLICY budget_allocations_select ON public.budget_allocations FOR SELECT TO authenticated USING (private.has_company_permission(company_id, 'budget.read'));
CREATE POLICY budget_allocations_insert ON public.budget_allocations FOR INSERT TO authenticated WITH CHECK (private.has_company_permission(company_id, 'budget.update'));

CREATE POLICY budget_revisions_select ON public.budget_revisions FOR SELECT TO authenticated USING (private.has_company_permission(company_id, 'budget.read'));
CREATE POLICY budget_revisions_insert ON public.budget_revisions FOR INSERT TO authenticated WITH CHECK (private.has_company_permission(company_id, 'budget.create'));

CREATE POLICY budget_transfers_select ON public.budget_transfers FOR SELECT TO authenticated USING (private.has_company_permission(company_id, 'budget.read'));
CREATE POLICY budget_transfers_insert ON public.budget_transfers FOR INSERT TO authenticated WITH CHECK (private.has_company_permission(company_id, 'budget.transfer'));

CREATE POLICY budget_locks_select ON public.budget_locks FOR SELECT TO authenticated USING (private.has_company_permission(company_id, 'budget.read'));
CREATE POLICY budget_locks_write ON public.budget_locks FOR ALL TO authenticated
  USING (private.has_company_permission(company_id, 'budget.lock')) WITH CHECK (private.has_company_permission(company_id, 'budget.lock'));

CREATE POLICY budget_approval_steps_select ON public.budget_approval_steps FOR SELECT TO authenticated USING (private.has_company_permission(company_id, 'budget.read'));
CREATE POLICY budget_comments_select ON public.budget_comments FOR SELECT TO authenticated USING (private.has_company_permission(company_id, 'budget.read'));
CREATE POLICY budget_comments_insert ON public.budget_comments FOR INSERT TO authenticated WITH CHECK (private.has_company_permission(company_id, 'budget.read') AND author_id = auth.uid());

CREATE POLICY budget_attachments_select ON public.budget_attachments FOR SELECT TO authenticated USING (private.has_company_permission(company_id, 'budget.read'));
CREATE POLICY budget_attachments_insert ON public.budget_attachments FOR INSERT TO authenticated WITH CHECK (private.has_company_permission(company_id, 'budget.update') AND uploaded_by = auth.uid());
CREATE POLICY budget_attachments_delete ON public.budget_attachments FOR DELETE TO authenticated USING (private.has_company_permission(company_id, 'budget.update') AND uploaded_by = auth.uid());

-- -----------------------------------------------------------------------------
-- SECTION 6: ACTUAL TRANSACTIONS DOMAIN RLS POLICIES
-- -----------------------------------------------------------------------------
CREATE POLICY import_batches_select ON public.transaction_import_batches FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'actual.read'));
CREATE POLICY import_batches_insert ON public.transaction_import_batches FOR INSERT TO authenticated
  WITH CHECK (private.has_company_permission(company_id, 'actual.import'));
CREATE POLICY import_batches_update ON public.transaction_import_batches FOR UPDATE TO authenticated
  USING (private.has_company_permission(company_id, 'actual.import'))
  WITH CHECK (private.has_company_permission(company_id, 'actual.import'));

CREATE POLICY import_rows_select ON public.transaction_import_rows FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'actual.read'));
CREATE POLICY import_rows_write ON public.transaction_import_rows FOR ALL TO authenticated
  USING (private.has_company_permission(company_id, 'actual.import'))
  WITH CHECK (private.has_company_permission(company_id, 'actual.import'));

CREATE POLICY transactions_select ON public.transactions FOR SELECT TO authenticated
  USING (
    private.has_company_permission(company_id, 'actual.read')
    AND (is_payroll_sensitive = FALSE OR private.can_view_payroll_detail(company_id))
  );
CREATE POLICY transactions_insert ON public.transactions FOR INSERT TO authenticated
  WITH CHECK (
    (private.has_company_permission(company_id, 'actual.import') OR private.has_company_permission(company_id, 'actual.adjust'))
    AND private.is_period_open(company_id, fiscal_period_id)
  );
CREATE POLICY transactions_update ON public.transactions FOR UPDATE TO authenticated
  USING (
    private.has_company_permission(company_id, 'actual.adjust')
    AND private.is_period_open(company_id, fiscal_period_id)
    AND status NOT IN ('POSTED_TO_REPORTING'::public.actual_tx_status, 'REVERSED'::public.actual_tx_status)
  )
  WITH CHECK (
    private.has_company_permission(company_id, 'actual.adjust')
    AND private.is_period_open(company_id, fiscal_period_id)
  );
CREATE POLICY transactions_delete_blocked ON public.transactions FOR DELETE TO authenticated
  USING (FALSE); -- Historical actuals use transaction_reversals, never DELETE

CREATE POLICY transaction_lines_select ON public.transaction_lines FOR SELECT TO authenticated
  USING (
    private.has_company_permission(company_id, 'actual.read')
    AND private.has_scope_access(company_id, department_id, cost_center_id, project_id, branch_id)
    AND (is_payroll_detail = FALSE OR private.can_view_payroll_detail(company_id))
  );
CREATE POLICY transaction_lines_insert ON public.transaction_lines FOR INSERT TO authenticated
  WITH CHECK (
    (private.has_company_permission(company_id, 'actual.import') OR private.has_company_permission(company_id, 'actual.adjust'))
    AND private.has_scope_access(company_id, department_id, cost_center_id, project_id, branch_id)
  );
CREATE POLICY transaction_lines_delete_blocked ON public.transaction_lines FOR DELETE TO authenticated
  USING (FALSE);

CREATE POLICY tx_reconciliations_select ON public.transaction_reconciliations FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'actual.read'));
CREATE POLICY tx_reconciliations_write ON public.transaction_reconciliations FOR ALL TO authenticated
  USING (private.has_company_permission(company_id, 'actual.reconcile'))
  WITH CHECK (private.has_company_permission(company_id, 'actual.reconcile'));

CREATE POLICY tx_adjustments_select ON public.transaction_adjustments FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'actual.read'));
CREATE POLICY tx_adjustments_insert ON public.transaction_adjustments FOR INSERT TO authenticated
  WITH CHECK (private.has_company_permission(company_id, 'actual.adjust'));

CREATE POLICY tx_reversals_select ON public.transaction_reversals FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'actual.read'));
CREATE POLICY tx_reversals_insert ON public.transaction_reversals FOR INSERT TO authenticated
  WITH CHECK (private.has_company_permission(company_id, 'actual.adjust'));

-- -----------------------------------------------------------------------------
-- SECTION 7: COMMITMENT DOMAIN RLS POLICIES
-- -----------------------------------------------------------------------------
CREATE POLICY commitments_select ON public.commitments FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'commitment.read'));
CREATE POLICY commitments_insert ON public.commitments FOR INSERT TO authenticated
  WITH CHECK (private.has_company_permission(company_id, 'commitment.create'));
CREATE POLICY commitments_update ON public.commitments FOR UPDATE TO authenticated
  USING (private.has_company_permission(company_id, 'commitment.release'))
  WITH CHECK (private.has_company_permission(company_id, 'commitment.release'));
CREATE POLICY commitments_delete_blocked ON public.commitments FOR DELETE TO authenticated
  USING (FALSE);

CREATE POLICY commitment_lines_select ON public.commitment_lines FOR SELECT TO authenticated
  USING (
    private.has_company_permission(company_id, 'commitment.read')
    AND private.has_scope_access(company_id, department_id, cost_center_id, project_id, branch_id)
  );
CREATE POLICY commitment_lines_insert ON public.commitment_lines FOR INSERT TO authenticated
  WITH CHECK (
    private.has_company_permission(company_id, 'commitment.create')
    AND private.has_scope_access(company_id, department_id, cost_center_id, project_id, branch_id)
  );

CREATE POLICY commitment_links_select ON public.commitment_actual_links FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'commitment.read'));
CREATE POLICY commitment_links_insert ON public.commitment_actual_links FOR INSERT TO authenticated
  WITH CHECK (private.has_company_permission(company_id, 'actual.reconcile'));

CREATE POLICY commitment_releases_select ON public.commitment_releases FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'commitment.read'));
CREATE POLICY commitment_releases_insert ON public.commitment_releases FOR INSERT TO authenticated
  WITH CHECK (private.has_company_permission(company_id, 'commitment.release'));

CREATE POLICY commitment_history_select ON public.commitment_status_history FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'commitment.read'));

-- -----------------------------------------------------------------------------
-- SECTION 8: FORECAST & SCENARIO DOMAIN RLS POLICIES
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl TEXT;
  v_fc_tables TEXT[] := ARRAY[
    'forecast_versions', 'scenario_definitions', 'forecast_runs',
    'forecast_drivers', 'forecast_assumptions', 'forecast_lines',
    'scenario_parameters', 'scenario_results', 'scenario_comparisons'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_fc_tables LOOP
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (private.has_company_permission(company_id, ''forecast.read''));',
      v_tbl || '_select', v_tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (private.has_company_permission(company_id, ''forecast.create''));',
      v_tbl || '_insert', v_tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (private.has_company_permission(company_id, ''forecast.create'')) WITH CHECK (private.has_company_permission(company_id, ''forecast.create''));',
      v_tbl || '_update', v_tbl
    );
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- SECTION 9: APPROVAL WORKFLOW DOMAIN RLS POLICIES
-- -----------------------------------------------------------------------------
CREATE POLICY approval_workflows_select ON public.approval_workflows FOR SELECT TO authenticated USING (private.is_company_member(company_id));
CREATE POLICY approval_workflows_write ON public.approval_workflows FOR ALL TO authenticated
  USING (private.has_company_permission(company_id, 'company.update')) WITH CHECK (private.has_company_permission(company_id, 'company.update'));

CREATE POLICY approval_wf_ver_select ON public.approval_workflow_versions FOR SELECT TO authenticated USING (private.is_company_member(company_id));
CREATE POLICY approval_wf_ver_write ON public.approval_workflow_versions FOR ALL TO authenticated
  USING (private.has_company_permission(company_id, 'company.update')) WITH CHECK (private.has_company_permission(company_id, 'company.update'));

CREATE POLICY approval_steps_select ON public.approval_steps FOR SELECT TO authenticated USING (private.is_company_member(company_id));
CREATE POLICY approval_steps_write ON public.approval_steps FOR ALL TO authenticated
  USING (private.has_company_permission(company_id, 'company.update')) WITH CHECK (private.has_company_permission(company_id, 'company.update'));

CREATE POLICY approval_delegations_select ON public.approval_delegations FOR SELECT TO authenticated
  USING (private.is_company_member(company_id) AND (delegator_user_id = auth.uid() OR delegate_user_id = auth.uid() OR private.has_company_permission(company_id, 'member.manage')));
CREATE POLICY approval_delegations_write ON public.approval_delegations FOR ALL TO authenticated
  USING (private.is_company_member(company_id) AND (delegator_user_id = auth.uid() OR private.has_company_permission(company_id, 'member.manage')))
  WITH CHECK (private.is_company_member(company_id) AND (delegator_user_id = auth.uid() OR private.has_company_permission(company_id, 'member.manage')));

-- Direct approval_requests/actions state mutations blocked from client; must go through SECURITY DEFINER RPC
CREATE POLICY approval_requests_select ON public.approval_requests FOR SELECT TO authenticated
  USING (private.is_company_member(company_id));
CREATE POLICY approval_assignments_select ON public.approval_assignments FOR SELECT TO authenticated
  USING (private.is_company_member(company_id));
CREATE POLICY approval_actions_select ON public.approval_actions FOR SELECT TO authenticated
  USING (private.is_company_member(company_id));

CREATE POLICY approval_comments_select ON public.approval_comments FOR SELECT TO authenticated
  USING (private.is_company_member(company_id));
CREATE POLICY approval_comments_insert ON public.approval_comments FOR INSERT TO authenticated
  WITH CHECK (private.is_company_member(company_id) AND author_id = auth.uid());

-- -----------------------------------------------------------------------------
-- SECTION 10: MACROECONOMIC INTELLIGENCE RLS POLICIES
-- -----------------------------------------------------------------------------
CREATE POLICY news_sources_select ON public.news_sources FOR SELECT TO authenticated
  USING (company_id IS NULL OR private.is_company_member(company_id));
CREATE POLICY news_sources_write ON public.news_sources FOR ALL TO authenticated
  USING ((company_id IS NULL AND private.is_platform_admin()) OR (company_id IS NOT NULL AND private.has_company_permission(company_id, 'intelligence.manage')))
  WITH CHECK ((company_id IS NULL AND private.is_platform_admin()) OR (company_id IS NOT NULL AND private.has_company_permission(company_id, 'intelligence.manage')));

CREATE POLICY external_news_select ON public.external_news FOR SELECT TO authenticated
  USING (company_id IS NULL OR private.has_company_permission(company_id, 'intelligence.read'));
CREATE POLICY external_news_write ON public.external_news FOR ALL TO authenticated
  USING ((company_id IS NULL AND private.is_platform_admin()) OR (company_id IS NOT NULL AND private.has_company_permission(company_id, 'intelligence.manage')))
  WITH CHECK ((company_id IS NULL AND private.is_platform_admin()) OR (company_id IS NOT NULL AND private.has_company_permission(company_id, 'intelligence.manage')));

CREATE POLICY econ_indicators_select ON public.economic_indicators FOR SELECT TO authenticated
  USING (company_id IS NULL OR private.is_company_member(company_id));
CREATE POLICY econ_indicators_write ON public.economic_indicators FOR ALL TO authenticated
  USING ((company_id IS NULL AND private.is_platform_admin()) OR (company_id IS NOT NULL AND private.has_company_permission(company_id, 'intelligence.manage')))
  WITH CHECK ((company_id IS NULL AND private.is_platform_admin()) OR (company_id IS NOT NULL AND private.has_company_permission(company_id, 'intelligence.manage')));

CREATE POLICY econ_obs_select ON public.economic_indicator_observations FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.economic_indicators ei WHERE ei.id = indicator_id AND (ei.company_id IS NULL OR private.is_company_member(ei.company_id))));
CREATE POLICY econ_obs_write ON public.economic_indicator_observations FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.economic_indicators ei WHERE ei.id = indicator_id AND ((ei.company_id IS NULL AND private.is_platform_admin()) OR (ei.company_id IS NOT NULL AND private.has_company_permission(ei.company_id, 'intelligence.manage')))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.economic_indicators ei WHERE ei.id = indicator_id AND ((ei.company_id IS NULL AND private.is_platform_admin()) OR (ei.company_id IS NOT NULL AND private.has_company_permission(ei.company_id, 'intelligence.manage')))));

DO $$
DECLARE
  v_tbl TEXT;
  v_intel_tables TEXT[] := ARRAY['financial_exposures', 'impact_assessments', 'impact_assessment_factors', 'intelligence_reviews', 'mitigation_actions'];
BEGIN
  FOREACH v_tbl IN ARRAY v_intel_tables LOOP
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (private.has_company_permission(company_id, ''intelligence.read''));', v_tbl || '_select', v_tbl);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (private.has_company_permission(company_id, ''intelligence.manage''));', v_tbl || '_insert', v_tbl);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (private.has_company_permission(company_id, ''intelligence.manage'')) WITH CHECK (private.has_company_permission(company_id, ''intelligence.manage''));', v_tbl || '_update', v_tbl);
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- SECTION 11: AUDIT & GOVERNANCE RLS POLICIES
-- -----------------------------------------------------------------------------
CREATE POLICY audit_logs_select ON public.audit_logs FOR SELECT TO authenticated
  USING (
    (company_id IS NULL AND private.is_platform_admin())
    OR (company_id IS NOT NULL AND private.has_company_permission(company_id, 'audit.read'))
  );
-- Direct INSERT blocked for client; only via SECURITY DEFINER record_audit_event or service_role

CREATE POLICY data_change_select ON public.data_change_history FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'audit.read'));

CREATE POLICY user_activity_select ON public.user_activity_logs FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR (company_id IS NOT NULL AND private.has_company_permission(company_id, 'audit.read')));
CREATE POLICY user_activity_insert ON public.user_activity_logs FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

CREATE POLICY import_logs_select ON public.import_logs FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'actual.read'));

CREATE POLICY integration_keys_select ON public.integration_api_keys FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'company.update'));
CREATE POLICY integration_keys_write ON public.integration_api_keys FOR ALL TO authenticated
  USING (private.has_company_permission(company_id, 'company.update'))
  WITH CHECK (private.has_company_permission(company_id, 'company.update'));

CREATE POLICY integration_logs_select ON public.integration_logs FOR SELECT TO authenticated
  USING (private.has_company_permission(company_id, 'audit.read'));

CREATE POLICY security_events_select ON public.security_events FOR SELECT TO authenticated
  USING (
    (company_id IS NULL AND private.is_platform_admin())
    OR (company_id IS NOT NULL AND private.has_company_permission(company_id, 'audit.read'))
  );

CREATE POLICY system_settings_select ON public.system_settings FOR SELECT TO authenticated
  USING (company_id IS NULL OR private.is_company_member(company_id));
CREATE POLICY system_settings_write ON public.system_settings FOR ALL TO authenticated
  USING ((company_id IS NULL AND private.is_platform_admin()) OR (company_id IS NOT NULL AND private.has_company_permission(company_id, 'company.update')))
  WITH CHECK ((company_id IS NULL AND private.is_platform_admin()) OR (company_id IS NOT NULL AND private.has_company_permission(company_id, 'company.update')));

CREATE POLICY notifications_select ON public.notification_events FOR SELECT TO authenticated
  USING (recipient_user_id = auth.uid() AND private.is_company_member(company_id));
CREATE POLICY notifications_update_read ON public.notification_events FOR UPDATE TO authenticated
  USING (recipient_user_id = auth.uid() AND private.is_company_member(company_id))
  WITH CHECK (recipient_user_id = auth.uid());

CREATE POLICY formula_defs_select ON public.formula_definitions FOR SELECT TO authenticated
  USING (company_id IS NULL OR private.is_company_member(company_id));
CREATE POLICY formula_defs_write ON public.formula_definitions FOR ALL TO authenticated
  USING ((company_id IS NULL AND private.is_platform_admin()) OR (company_id IS NOT NULL AND private.has_company_permission(company_id, 'company.update')))
  WITH CHECK ((company_id IS NULL AND private.is_platform_admin()) OR (company_id IS NOT NULL AND private.has_company_permission(company_id, 'company.update')));

CREATE POLICY saved_views_select ON public.saved_report_views FOR SELECT TO authenticated
  USING (private.is_company_member(company_id) AND (owner_user_id = auth.uid() OR is_shared_company = TRUE));
CREATE POLICY saved_views_write ON public.saved_report_views FOR ALL TO authenticated
  USING (private.is_company_member(company_id) AND owner_user_id = auth.uid())
  WITH CHECK (private.is_company_member(company_id) AND owner_user_id = auth.uid());

-- -----------------------------------------------------------------------------
-- SECTION 12: REPORTING VIEWS (WITH security_invoker = true) & MATERIALIZED VIEW
-- -----------------------------------------------------------------------------

-- View 1: 4-Layer Budget vs Actual vs Open Commitment (Available Budget)
CREATE OR REPLACE VIEW public.v_budget_vs_actual_commitment
WITH (security_invoker = true)
AS
WITH budget_agg AS (
  SELECT
    bl.company_id,
    bv.fiscal_year_id,
    bl.budget_version_id,
    bl.fiscal_period_id,
    bl.account_id,
    bl.department_id,
    bl.cost_center_id,
    bl.project_id,
    SUM(bl.amount_base) AS budget_amount
  FROM public.budget_lines bl
  JOIN public.budget_versions bv ON bv.id = bl.budget_version_id AND bv.company_id = bl.company_id
  WHERE bv.is_active_baseline = TRUE
  GROUP BY bl.company_id, bv.fiscal_year_id, bl.budget_version_id, bl.fiscal_period_id,
           bl.account_id, bl.department_id, bl.cost_center_id, bl.project_id
),
actual_agg AS (
  SELECT
    tl.company_id,
    t.fiscal_period_id,
    tl.account_id,
    tl.department_id,
    tl.cost_center_id,
    tl.project_id,
    SUM(tl.amount_base) AS actual_amount
  FROM public.transaction_lines tl
  JOIN public.transactions t ON t.id = tl.transaction_id AND t.company_id = tl.company_id
  WHERE t.status NOT IN ('REVERSED'::public.actual_tx_status, 'REJECTED'::public.actual_tx_status)
  GROUP BY tl.company_id, t.fiscal_period_id, tl.account_id, tl.department_id, tl.cost_center_id, tl.project_id
),
commitment_agg AS (
  SELECT
    cl.company_id,
    cl.fiscal_period_id,
    cl.account_id,
    cl.department_id,
    cl.cost_center_id,
    cl.project_id,
    SUM(cl.open_amount_base) AS open_commitment_amount
  FROM public.commitment_lines cl
  JOIN public.commitments c ON c.id = cl.commitment_id AND c.company_id = cl.company_id
  WHERE c.status NOT IN ('CANCELLED'::public.commitment_status, 'RELEASED'::public.commitment_status)
  GROUP BY cl.company_id, cl.fiscal_period_id, cl.account_id, cl.department_id, cl.cost_center_id, cl.project_id
)
SELECT
  b.company_id,
  b.fiscal_year_id,
  b.budget_version_id,
  b.fiscal_period_id,
  fp.period_code,
  b.account_id,
  coa.account_code,
  coa.account_name,
  coa.account_type,
  b.department_id,
  b.cost_center_id,
  b.project_id,
  b.budget_amount,
  COALESCE(a.actual_amount, 0::NUMERIC(18,4)) AS actual_amount,
  COALESCE(cm.open_commitment_amount, 0::NUMERIC(18,4)) AS open_commitment_amount,
  (b.budget_amount - COALESCE(a.actual_amount, 0) - COALESCE(cm.open_commitment_amount, 0))::NUMERIC(18,4) AS available_budget_amount,
  CASE
    WHEN b.budget_amount = 0 THEN NULL
    ELSE ROUND(((COALESCE(a.actual_amount, 0) + COALESCE(cm.open_commitment_amount, 0)) / b.budget_amount) * 100, 2)
  END AS absorption_pct
FROM budget_agg b
JOIN public.fiscal_periods fp ON fp.id = b.fiscal_period_id AND fp.company_id = b.company_id
JOIN public.chart_of_accounts coa ON coa.id = b.account_id AND coa.company_id = b.company_id
LEFT JOIN actual_agg a
  ON a.company_id = b.company_id
 AND a.fiscal_period_id = b.fiscal_period_id
 AND a.account_id = b.account_id
 AND a.department_id IS NOT DISTINCT FROM b.department_id
 AND a.cost_center_id IS NOT DISTINCT FROM b.cost_center_id
 AND a.project_id IS NOT DISTINCT FROM b.project_id
LEFT JOIN commitment_agg cm
  ON cm.company_id = b.company_id
 AND cm.fiscal_period_id = b.fiscal_period_id
 AND cm.account_id = b.account_id
 AND cm.department_id IS NOT DISTINCT FROM b.department_id
 AND cm.cost_center_id IS NOT DISTINCT FROM b.cost_center_id
 AND cm.project_id IS NOT DISTINCT FROM b.project_id;

-- View 2: Management P&L Traceable Rollup
CREATE OR REPLACE VIEW public.v_management_pnl
WITH (security_invoker = true)
AS
SELECT
  v.company_id,
  v.fiscal_year_id,
  v.fiscal_period_id,
  v.period_code,
  crl.line_code AS canonical_line_code,
  crl.line_name_id,
  crl.line_name_en,
  crl.display_order,
  v.account_type,
  SUM(v.budget_amount) AS budget_amount,
  SUM(v.actual_amount) AS actual_amount,
  SUM(v.open_commitment_amount) AS open_commitment_amount,
  SUM(v.available_budget_amount) AS available_budget_amount
FROM public.v_budget_vs_actual_commitment v
LEFT JOIN public.financial_mapping_rules fmr
  ON fmr.company_id = v.company_id
 AND fmr.company_account_id = v.account_id
 AND fmr.source_system IS NULL
 AND fmr.is_active = TRUE
LEFT JOIN public.canonical_reporting_lines crl
  ON crl.line_code = fmr.canonical_line_code
GROUP BY v.company_id, v.fiscal_year_id, v.fiscal_period_id, v.period_code,
         crl.line_code, crl.line_name_id, crl.line_name_en, crl.display_order, v.account_type;

-- View 3: Rolling Forecast (Locked Actuals + Forecast)
CREATE OR REPLACE VIEW public.v_rolling_forecast
WITH (security_invoker = true)
AS
SELECT
  fr.company_id,
  fr.id AS forecast_run_id,
  fv.version_code AS forecast_version_code,
  sd.scenario_code,
  sd.scenario_type,
  fr.formula_version,
  fr.calculated_at,
  fl.fiscal_period_id,
  fp.period_code,
  fp.period_number,
  fl.account_id,
  coa.account_code,
  coa.account_type,
  fl.source_layer,
  fl.forecast_method,
  fl.amount_base,
  fl.currency_code
FROM public.forecast_runs fr
JOIN public.forecast_versions fv ON fv.id = fr.forecast_version_id AND fv.company_id = fr.company_id
JOIN public.scenario_definitions sd ON sd.id = fr.scenario_id AND sd.company_id = fr.company_id
JOIN public.forecast_lines fl ON fl.forecast_run_id = fr.id AND fl.company_id = fr.company_id
JOIN public.fiscal_periods fp ON fp.id = fl.fiscal_period_id AND fp.company_id = fr.company_id
JOIN public.chart_of_accounts coa ON coa.id = fl.account_id AND coa.company_id = fr.company_id;

-- Materialized View: Monthly Management Summary (Pre-aggregated for Heavy Executive Dashboards)
-- Direct table/matview access revoked from authenticated; served safely via get_monthly_management_summary RPC
CREATE MATERIALIZED VIEW public.mv_monthly_management_summary AS
SELECT
  t.company_id,
  fp.fiscal_year_id,
  t.fiscal_period_id,
  fp.period_code,
  coa.account_type,
  tl.department_id,
  SUM(tl.amount_base) AS total_actual_base,
  COUNT(DISTINCT t.id) AS tx_count,
  MAX(t.updated_at) AS source_last_updated_at,
  now() AS refreshed_at
FROM public.transactions t
JOIN public.transaction_lines tl ON tl.transaction_id = t.id AND tl.company_id = t.company_id
JOIN public.fiscal_periods fp ON fp.id = t.fiscal_period_id AND fp.company_id = t.company_id
JOIN public.chart_of_accounts coa ON coa.id = tl.account_id AND coa.company_id = tl.company_id
WHERE t.status NOT IN ('REVERSED'::public.actual_tx_status, 'REJECTED'::public.actual_tx_status)
GROUP BY t.company_id, fp.fiscal_year_id, t.fiscal_period_id, fp.period_code, coa.account_type, tl.department_id;

CREATE UNIQUE INDEX uq_mv_monthly_mgmt_summary
  ON public.mv_monthly_management_summary (
    company_id, fiscal_year_id, fiscal_period_id, account_type,
    COALESCE(department_id, '00000000-0000-0000-0000-000000000000'::uuid)
  );

REVOKE ALL ON public.mv_monthly_management_summary FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mv_monthly_management_summary TO service_role;

-- Safe RLS-checked RPC wrapper for Materialized View consumption
CREATE OR REPLACE FUNCTION public.get_monthly_management_summary(
  p_company_id UUID,
  p_fiscal_year_id UUID
)
RETURNS TABLE (
  fiscal_period_id UUID,
  period_code TEXT,
  account_type public.account_type,
  department_id UUID,
  total_actual_base NUMERIC(18,4),
  tx_count BIGINT,
  refreshed_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    m.fiscal_period_id,
    m.period_code,
    m.account_type,
    m.department_id,
    m.total_actual_base,
    m.tx_count,
    m.refreshed_at
  FROM public.mv_monthly_management_summary m
  WHERE m.company_id = p_company_id
    AND m.fiscal_year_id = p_fiscal_year_id
    AND private.has_company_permission(p_company_id, 'actual.read')
    AND private.has_scope_access(p_company_id, m.department_id, NULL, NULL, NULL);
$$;

GRANT EXECUTE ON FUNCTION public.get_monthly_management_summary(UUID, UUID) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- SECTION 13: SUPABASE STORAGE BUCKETS & OBJECT RLS POLICIES
-- -----------------------------------------------------------------------------
-- Convention: Storage path prefix MUST begin with `<company_id>/...`
-- Checked via (storage.foldername(name))[1]::uuid
DO $$
BEGIN
  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES
    ('finova-imports', 'finova-imports', FALSE, 10485760, ARRAY['text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel']),
    ('finova-attachments', 'finova-attachments', FALSE, 15728640, ARRAY['application/pdf', 'image/png', 'image/jpeg', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']),
    ('finova-exports', 'finova-exports', FALSE, 15728640, ARRAY['application/pdf', 'text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']),
    ('finova-company-docs', 'finova-company-docs', FALSE, 15728640, ARRAY['application/pdf', 'image/png', 'image/jpeg'])
  ON CONFLICT (id) DO NOTHING;

  CREATE POLICY finova_storage_select ON storage.objects FOR SELECT TO authenticated
    USING (
      bucket_id IN ('finova-imports', 'finova-attachments', 'finova-exports', 'finova-company-docs')
      AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
      AND private.is_company_member(((storage.foldername(name))[1])::uuid)
    );

  CREATE POLICY finova_storage_insert ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (
      bucket_id IN ('finova-imports', 'finova-attachments', 'finova-company-docs')
      AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
      AND (
        (bucket_id = 'finova-imports' AND private.has_company_permission(((storage.foldername(name))[1])::uuid, 'actual.import'))
        OR (bucket_id = 'finova-attachments' AND private.has_company_permission(((storage.foldername(name))[1])::uuid, 'budget.update'))
        OR (bucket_id = 'finova-company-docs' AND private.has_company_permission(((storage.foldername(name))[1])::uuid, 'company.update'))
      )
    );

  CREATE POLICY finova_storage_delete ON storage.objects FOR DELETE TO authenticated
    USING (
      bucket_id IN ('finova-imports', 'finova-attachments', 'finova-company-docs')
      AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
      AND private.has_company_permission(((storage.foldername(name))[1])::uuid, 'company.update')
    );
EXCEPTION
  WHEN undefined_table OR undefined_function OR insufficient_privilege OR duplicate_object THEN
    RAISE NOTICE 'Storage schema setup skipped or partially applied in this environment.';
END $$;
