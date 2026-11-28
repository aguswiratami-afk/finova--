-- =============================================================================
-- Migration: 0012_functions_and_triggers.sql
-- Purpose  : Private security-definer RLS helpers, 20 atomic RPC functions,
--            and safe governance/integrity triggers.
-- Security : All SECURITY DEFINER functions set `SET search_path = ''` and use
--            explicit `public.` / `auth.` schema qualification.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- SECTION 1: PRIVATE RLS HELPER FUNCTIONS (Not exposed via PostgREST)
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.is_platform_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (
      SELECT p.is_platform_admin
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.is_active = TRUE
    ),
    FALSE
  );
$$;

CREATE OR REPLACE FUNCTION private.is_company_member(p_company_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.company_members cm
    JOIN public.companies c ON c.id = cm.company_id
    WHERE cm.company_id = p_company_id
      AND cm.user_id = auth.uid()
      AND cm.status = 'ACTIVE'::public.membership_status
      AND c.status = 'ACTIVE'::public.company_status
  );
$$;

CREATE OR REPLACE FUNCTION private.has_company_permission(
  p_company_id UUID,
  p_permission_key TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member_id UUID;
  v_override_effect TEXT;
BEGIN
  IF auth.uid() IS NULL OR p_company_id IS NULL THEN
    RETURN FALSE;
  END IF;

  -- Active membership in an active company is mandatory
  SELECT cm.id
  INTO v_member_id
  FROM public.company_members cm
  JOIN public.companies c ON c.id = cm.company_id
  WHERE cm.company_id = p_company_id
    AND cm.user_id = auth.uid()
    AND cm.status = 'ACTIVE'::public.membership_status
    AND c.status = 'ACTIVE'::public.company_status;

  IF v_member_id IS NULL THEN
    RETURN FALSE;
  END IF;

  -- 1. Explicit DENY override takes absolute precedence
  SELECT po.effect
  INTO v_override_effect
  FROM public.permission_overrides po
  JOIN public.permissions perm ON perm.id = po.permission_id
  WHERE po.company_id = p_company_id
    AND po.member_id = v_member_id
    AND perm.permission_key = p_permission_key
    AND (po.expires_at IS NULL OR po.expires_at > now())
  ORDER BY CASE WHEN po.effect = 'DENY' THEN 0 ELSE 1 END, po.created_at DESC
  LIMIT 1;

  IF v_override_effect = 'DENY' THEN
    RETURN FALSE;
  ELSIF v_override_effect = 'ALLOW' THEN
    RETURN TRUE;
  END IF;

  -- 2. Role-based permission check
  RETURN EXISTS (
    SELECT 1
    FROM public.member_role_assignments mra
    JOIN public.role_permissions rp ON rp.role_id = mra.role_id
    JOIN public.permissions perm ON perm.id = rp.permission_id
    WHERE mra.company_id = p_company_id
      AND mra.member_id = v_member_id
      AND perm.permission_key = p_permission_key
      AND perm.is_platform_only = FALSE
  );
END;
$$;

CREATE OR REPLACE FUNCTION private.has_scope_access(
  p_company_id UUID,
  p_department_id UUID DEFAULT NULL,
  p_cost_center_id UUID DEFAULT NULL,
  p_project_id UUID DEFAULT NULL,
  p_branch_id UUID DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member_id UUID;
BEGIN
  IF auth.uid() IS NULL OR p_company_id IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT cm.id
  INTO v_member_id
  FROM public.company_members cm
  WHERE cm.company_id = p_company_id
    AND cm.user_id = auth.uid()
    AND cm.status = 'ACTIVE'::public.membership_status;

  IF v_member_id IS NULL THEN
    RETURN FALSE;
  END IF;

  -- Company-wide or Group-wide scope grants access to all organizational slices inside the company
  IF EXISTS (
    SELECT 1
    FROM public.member_scopes ms
    WHERE ms.company_id = p_company_id
      AND ms.member_id = v_member_id
      AND ms.scope_type IN ('COMPANY'::public.scope_type, 'GROUP'::public.scope_type)
  ) THEN
    RETURN TRUE;
  END IF;

  -- Narrower entity scope matching
  RETURN EXISTS (
    SELECT 1
    FROM public.member_scopes ms
    WHERE ms.company_id = p_company_id
      AND ms.member_id = v_member_id
      AND (
        (ms.scope_type = 'BRANCH'::public.scope_type AND p_branch_id IS NOT NULL AND ms.scope_entity_id = p_branch_id)
        OR (ms.scope_type = 'DEPARTMENT'::public.scope_type AND p_department_id IS NOT NULL AND ms.scope_entity_id = p_department_id)
        OR (ms.scope_type = 'COST_CENTER'::public.scope_type AND p_cost_center_id IS NOT NULL AND ms.scope_entity_id = p_cost_center_id)
        OR (ms.scope_type = 'PROJECT'::public.scope_type AND p_project_id IS NOT NULL AND ms.scope_entity_id = p_project_id)
      )
  );
END;
$$;

CREATE OR REPLACE FUNCTION private.is_period_open(
  p_company_id UUID,
  p_fiscal_period_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.fiscal_periods fp
    WHERE fp.company_id = p_company_id
      AND fp.id = p_fiscal_period_id
      AND fp.status = 'OPEN'::public.fiscal_period_status
  );
$$;

CREATE OR REPLACE FUNCTION private.can_view_payroll_detail(p_company_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (
    COALESCE(
      (SELECT NOT cp.payroll_detail_restricted FROM public.company_policies cp WHERE cp.company_id = p_company_id),
      FALSE
    )
    OR private.has_company_permission(p_company_id, 'payroll.detail.read')
  );
$$;

REVOKE ALL ON FUNCTION private.is_platform_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.is_company_member(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.has_company_permission(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.has_scope_access(UUID, UUID, UUID, UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.is_period_open(UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.can_view_payroll_detail(UUID) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION private.is_platform_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.is_company_member(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.has_company_permission(UUID, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.has_scope_access(UUID, UUID, UUID, UUID, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.is_period_open(UUID, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.can_view_payroll_detail(UUID) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- SECTION 2: ATOMIC RPC FUNCTIONS (20 Required Operations)
-- -----------------------------------------------------------------------------

-- 1. record_audit_event
CREATE OR REPLACE FUNCTION public.record_audit_event(
  p_company_id UUID,
  p_action TEXT,
  p_entity_type TEXT,
  p_entity_id UUID,
  p_before_value JSONB DEFAULT NULL,
  p_after_value JSONB DEFAULT NULL,
  p_reason TEXT DEFAULT NULL,
  p_correlation_id TEXT DEFAULT NULL,
  p_source_channel TEXT DEFAULT 'WEB_APP'
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_audit_id UUID;
  v_actor UUID := auth.uid();
  v_role_snapshot TEXT;
BEGIN
  IF v_actor IS NOT NULL AND p_company_id IS NOT NULL THEN
    SELECT string_agg(r.role_code, ',')
    INTO v_role_snapshot
    FROM public.company_members cm
    JOIN public.member_role_assignments mra ON mra.member_id = cm.id AND mra.company_id = cm.company_id
    JOIN public.roles r ON r.id = mra.role_id
    WHERE cm.company_id = p_company_id
      AND cm.user_id = v_actor
      AND cm.status = 'ACTIVE'::public.membership_status;
  END IF;

  INSERT INTO public.audit_logs (
    company_id, actor_user_id, actor_role_snapshot, action,
    entity_type, entity_id, before_value, after_value,
    reason, correlation_id, source_channel
  )
  VALUES (
    p_company_id, v_actor, COALESCE(v_role_snapshot, 'SYSTEM'), p_action,
    p_entity_type, p_entity_id, p_before_value, p_after_value,
    p_reason, p_correlation_id, COALESCE(p_source_channel, 'WEB_APP')
  )
  RETURNING id INTO v_audit_id;

  RETURN v_audit_id;
END;
$$;

-- 2. create_company_with_owner (Secure Tenant Bootstrap)
CREATE OR REPLACE FUNCTION public.create_company_with_owner(
  p_company_code TEXT,
  p_company_name TEXT,
  p_legal_name TEXT DEFAULT NULL,
  p_base_currency CHAR(3) DEFAULT 'IDR',
  p_fiscal_start_month SMALLINT DEFAULT 1,
  p_default_locale CHAR(2) DEFAULT 'id',
  p_group_id UUID DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_existing_company_id UUID;
  v_company_id UUID;
  v_member_id UUID;
  v_owner_role_id UUID;
  v_key TEXT := COALESCE(NULLIF(trim(p_idempotency_key), ''), gen_random_uuid()::TEXT);
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required to bootstrap a company.' USING ERRCODE = '42501';
  END IF;

  -- Check idempotency registry
  SELECT cbr.company_id
  INTO v_existing_company_id
  FROM public.company_bootstrap_requests cbr
  WHERE cbr.user_id = v_actor
    AND cbr.idempotency_key = v_key;

  IF v_existing_company_id IS NOT NULL THEN
    RETURN v_existing_company_id;
  END IF;

  SELECT id INTO v_owner_role_id
  FROM public.roles
  WHERE company_id IS NULL AND role_code = 'COMPANY_OWNER'
  LIMIT 1;

  IF v_owner_role_id IS NULL THEN
    RAISE EXCEPTION 'System role COMPANY_OWNER is not seeded.' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.companies (
    group_id, company_code, company_name, legal_name,
    base_currency, default_locale, fiscal_start_month, status, created_by
  )
  VALUES (
    p_group_id, upper(trim(p_company_code)), trim(p_company_name), p_legal_name,
    upper(p_base_currency), p_default_locale, p_fiscal_start_month,
    'ACTIVE'::public.company_status, v_actor
  )
  RETURNING id INTO v_company_id;

  INSERT INTO public.company_bootstrap_requests (user_id, idempotency_key, company_id)
  VALUES (v_actor, v_key, v_company_id);

  INSERT INTO public.company_policies (company_id)
  VALUES (v_company_id);

  INSERT INTO public.company_members (company_id, user_id, status, invited_by, joined_at)
  VALUES (v_company_id, v_actor, 'ACTIVE'::public.membership_status, v_actor, now())
  RETURNING id INTO v_member_id;

  INSERT INTO public.member_role_assignments (company_id, member_id, role_id, assigned_by)
  VALUES (v_company_id, v_member_id, v_owner_role_id, v_actor);

  INSERT INTO public.member_scopes (company_id, member_id, scope_type, scope_entity_id)
  VALUES (v_company_id, v_member_id, 'COMPANY'::public.scope_type, NULL);

  -- Default scenarios & sources
  INSERT INTO public.budget_scenarios (company_id, scenario_code, scenario_name, scenario_type, is_default)
  VALUES
    (v_company_id, 'BASE', 'Base Budget', 'BASE'::public.scenario_type, TRUE),
    (v_company_id, 'OPT', 'Optimistic', 'OPTIMISTIC'::public.scenario_type, FALSE),
    (v_company_id, 'PESS', 'Pessimistic', 'PESSIMISTIC'::public.scenario_type, FALSE);

  INSERT INTO public.scenario_definitions (company_id, scenario_code, scenario_name, scenario_type, created_by)
  VALUES
    (v_company_id, 'BASE', 'Base Case', 'BASE'::public.scenario_type, v_actor),
    (v_company_id, 'OPTIMISTIC', 'Optimistic Case', 'OPTIMISTIC'::public.scenario_type, v_actor),
    (v_company_id, 'PESSIMISTIC', 'Pessimistic Case', 'PESSIMISTIC'::public.scenario_type, v_actor);

  INSERT INTO public.transaction_sources (company_id, source_code, source_name, source_type)
  VALUES
    (v_company_id, 'MANUAL', 'Manual Entry', 'MANUAL'),
    (v_company_id, 'CSV_IMPORT', 'CSV / Excel Import', 'CSV_EXCEL');

  INSERT INTO public.commitment_sources (company_id, source_code, source_name)
  VALUES
    (v_company_id, 'MANUAL', 'Manual Commitment Entry'),
    (v_company_id, 'PROCUREMENT', 'Procurement PO/PR');

  UPDATE public.profiles
  SET last_active_company_id = v_company_id
  WHERE id = v_actor;

  PERFORM public.record_audit_event(
    v_company_id, 'COMPANY_BOOTSTRAP', 'companies', v_company_id,
    NULL, jsonb_build_object('company_code', p_company_code, 'company_name', p_company_name),
    'Initial company creation with owner assignment'
  );

  RETURN v_company_id;
END;
$$;

-- 3. invite_company_member
CREATE OR REPLACE FUNCTION public.invite_company_member(
  p_company_id UUID,
  p_email TEXT,
  p_role_id UUID,
  p_scope_type public.scope_type DEFAULT 'COMPANY',
  p_scope_entity_id UUID DEFAULT NULL,
  p_expires_in_hours INT DEFAULT 72
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_invitation_id UUID;
  v_token_hash TEXT;
  v_is_platform_role BOOLEAN;
BEGIN
  IF NOT private.has_company_permission(p_company_id, 'member.invite') THEN
    RAISE EXCEPTION 'Permission member.invite denied.' USING ERRCODE = '42501';
  END IF;

  SELECT is_platform_role INTO v_is_platform_role
  FROM public.roles
  WHERE id = p_role_id AND (company_id IS NULL OR company_id = p_company_id);

  IF v_is_platform_role IS NULL THEN
    RAISE EXCEPTION 'Invalid role_id for this company.' USING ERRCODE = '22023';
  END IF;

  IF v_is_platform_role THEN
    RAISE EXCEPTION 'Platform-only roles cannot be assigned via company invitation.' USING ERRCODE = '42501';
  END IF;

  v_token_hash := encode(pg_catalog.sha256((gen_random_uuid()::TEXT || now()::TEXT)::bytea), 'hex');

  INSERT INTO public.company_invitations (
    company_id, email, role_id, scope_type, scope_entity_id,
    token_hash, status, invited_by, expires_at
  )
  VALUES (
    p_company_id, lower(trim(p_email)), p_role_id, p_scope_type, p_scope_entity_id,
    v_token_hash, 'INVITED'::public.membership_status, v_actor,
    now() + make_interval(hours => GREATEST(1, p_expires_in_hours))
  )
  RETURNING id INTO v_invitation_id;

  PERFORM public.record_audit_event(
    p_company_id, 'MEMBER_INVITED', 'company_invitations', v_invitation_id,
    NULL, jsonb_build_object('email', lower(trim(p_email)), 'role_id', p_role_id, 'scope_type', p_scope_type),
    'Company member invitation issued'
  );

  RETURN v_invitation_id;
END;
$$;

-- 4. assign_company_role
CREATE OR REPLACE FUNCTION public.assign_company_role(
  p_company_id UUID,
  p_member_id UUID,
  p_role_id UUID,
  p_replace_existing BOOLEAN DEFAULT FALSE
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_assignment_id UUID;
  v_is_platform_role BOOLEAN;
  v_role_code TEXT;
BEGIN
  IF NOT private.has_company_permission(p_company_id, 'member.manage') THEN
    RAISE EXCEPTION 'Permission member.manage denied.' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.company_members
    WHERE id = p_member_id AND company_id = p_company_id
  ) THEN
    RAISE EXCEPTION 'Member does not belong to company.' USING ERRCODE = 'P0002';
  END IF;

  SELECT is_platform_role, role_code
  INTO v_is_platform_role, v_role_code
  FROM public.roles
  WHERE id = p_role_id AND (company_id IS NULL OR company_id = p_company_id);

  IF v_is_platform_role IS NULL OR v_is_platform_role THEN
    RAISE EXCEPTION 'Invalid or restricted role assignment.' USING ERRCODE = '42501';
  END IF;

  IF p_replace_existing THEN
    DELETE FROM public.member_role_assignments
    WHERE company_id = p_company_id AND member_id = p_member_id;
  END IF;

  INSERT INTO public.member_role_assignments (company_id, member_id, role_id, assigned_by)
  VALUES (p_company_id, p_member_id, p_role_id, v_actor)
  ON CONFLICT (member_id, role_id) DO UPDATE SET assigned_by = EXCLUDED.assigned_by
  RETURNING id INTO v_assignment_id;

  PERFORM public.record_audit_event(
    p_company_id, 'ROLE_ASSIGNED', 'member_role_assignments', v_assignment_id,
    NULL, jsonb_build_object('member_id', p_member_id, 'role_code', v_role_code),
    'Role assignment updated'
  );

  RETURN v_assignment_id;
END;
$$;

-- 5. create_budget_version
CREATE OR REPLACE FUNCTION public.create_budget_version(
  p_company_id UUID,
  p_fiscal_year_id UUID,
  p_budget_scenario_id UUID,
  p_version_code TEXT,
  p_version_name TEXT,
  p_version_type public.budget_version_type DEFAULT 'WORKING',
  p_currency_code CHAR(3) DEFAULT NULL,
  p_copy_from_version_id UUID DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_new_version_id UUID;
  v_next_num INT;
  v_currency CHAR(3);
BEGIN
  IF NOT private.has_company_permission(p_company_id, 'budget.create') THEN
    RAISE EXCEPTION 'Permission budget.create denied.' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.fiscal_years WHERE company_id = p_company_id AND id = p_fiscal_year_id) THEN
    RAISE EXCEPTION 'Invalid fiscal_year_id for company.' USING ERRCODE = '23503';
  END IF;

  SELECT COALESCE(p_currency_code, c.base_currency)
  INTO v_currency
  FROM public.companies c WHERE c.id = p_company_id;

  SELECT COALESCE(MAX(bv.version_number), 0) + 1
  INTO v_next_num
  FROM public.budget_versions bv
  WHERE bv.company_id = p_company_id AND bv.fiscal_year_id = p_fiscal_year_id;

  INSERT INTO public.budget_versions (
    company_id, fiscal_year_id, budget_scenario_id, parent_version_id,
    version_code, version_name, version_number, version_type,
    status, currency_code, created_by
  )
  VALUES (
    p_company_id, p_fiscal_year_id, p_budget_scenario_id, p_copy_from_version_id,
    upper(trim(p_version_code)), trim(p_version_name), v_next_num, p_version_type,
    'DRAFT'::public.budget_status, v_currency, v_actor
  )
  RETURNING id INTO v_new_version_id;

  IF p_copy_from_version_id IS NOT NULL THEN
    INSERT INTO public.budget_lines (
      company_id, budget_version_id, fiscal_period_id, account_id,
      budget_category, branch_id, department_id, cost_center_id,
      project_id, profit_center_id, currency_code, fx_rate,
      amount_txn, amount_base, quantity_driver, unit_rate_driver,
      assumption_note, owner_user_id, created_by
    )
    SELECT
      company_id, v_new_version_id, fiscal_period_id, account_id,
      budget_category, branch_id, department_id, cost_center_id,
      project_id, profit_center_id, currency_code, fx_rate,
      amount_txn, amount_base, quantity_driver, unit_rate_driver,
      assumption_note, owner_user_id, v_actor
    FROM public.budget_lines
    WHERE company_id = p_company_id AND budget_version_id = p_copy_from_version_id;
  END IF;

  PERFORM public.record_audit_event(
    p_company_id, 'BUDGET_VERSION_CREATED', 'budget_versions', v_new_version_id,
    NULL, jsonb_build_object('version_code', p_version_code, 'copy_from', p_copy_from_version_id),
    'Created new budget version'
  );

  RETURN v_new_version_id;
END;
$$;

-- 6. submit_budget
CREATE OR REPLACE FUNCTION public.submit_budget(
  p_company_id UUID,
  p_budget_version_id UUID,
  p_expected_row_version INT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_bv RECORD;
  v_line_count INT;
  v_total_amount NUMERIC(18,4);
  v_workflow_version_id UUID;
  v_req_id UUID;
BEGIN
  IF NOT private.has_company_permission(p_company_id, 'budget.submit') THEN
    RAISE EXCEPTION 'Permission budget.submit denied.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_bv
  FROM public.budget_versions
  WHERE company_id = p_company_id AND id = p_budget_version_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Budget version not found.' USING ERRCODE = 'P0002';
  END IF;

  IF p_expected_row_version IS NOT NULL AND v_bv.row_version <> p_expected_row_version THEN
    RAISE EXCEPTION 'Optimistic concurrency conflict on budget_versions.' USING ERRCODE = '40001';
  END IF;

  IF v_bv.status NOT IN ('DRAFT'::public.budget_status, 'RETURNED'::public.budget_status) THEN
    RAISE EXCEPTION 'Only DRAFT or RETURNED budget versions can be submitted. Current status: %', v_bv.status USING ERRCODE = '22023';
  END IF;

  SELECT COUNT(*), COALESCE(SUM(ABS(amount_base)), 0)
  INTO v_line_count, v_total_amount
  FROM public.budget_lines
  WHERE company_id = p_company_id AND budget_version_id = p_budget_version_id;

  IF v_line_count = 0 THEN
    RAISE EXCEPTION 'Cannot submit an empty budget version with 0 lines.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.budget_versions
  SET status = 'SUBMITTED'::public.budget_status,
      submitted_by = v_actor,
      submitted_at = now(),
      row_version = row_version + 1
  WHERE company_id = p_company_id AND id = p_budget_version_id;

  -- Link to active approval workflow version if configured
  SELECT awv.id INTO v_workflow_version_id
  FROM public.approval_workflows aw
  JOIN public.approval_workflow_versions awv ON awv.workflow_id = aw.id AND awv.company_id = aw.company_id
  WHERE aw.company_id = p_company_id
    AND aw.request_type = 'BUDGET_APPROVAL'
    AND aw.is_active = TRUE
    AND awv.is_active = TRUE
  ORDER BY awv.version_number DESC
  LIMIT 1;

  IF v_workflow_version_id IS NOT NULL THEN
    INSERT INTO public.approval_requests (
      company_id, workflow_version_id, request_type, target_entity_type,
      target_entity_id, request_amount, currency_code, current_step_order,
      status, submitted_by
    )
    VALUES (
      p_company_id, v_workflow_version_id, 'BUDGET_APPROVAL', 'budget_versions',
      p_budget_version_id, v_total_amount, v_bv.currency_code, 1,
      'SUBMITTED'::public.approval_request_status, v_actor
    )
    RETURNING id INTO v_req_id;
  END IF;

  PERFORM public.record_audit_event(
    p_company_id, 'BUDGET_SUBMITTED', 'budget_versions', p_budget_version_id,
    jsonb_build_object('status', v_bv.status),
    jsonb_build_object('status', 'SUBMITTED', 'approval_request_id', v_req_id),
    'Budget submitted for approval'
  );

  RETURN COALESCE(v_req_id, p_budget_version_id);
END;
$$;

-- 7. approve_budget (Enforces SoD + OCC)
CREATE OR REPLACE FUNCTION public.approve_budget(
  p_company_id UUID,
  p_budget_version_id UUID,
  p_expected_row_version INT,
  p_comment TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_bv RECORD;
  v_req RECORD;
BEGIN
  IF NOT private.has_company_permission(p_company_id, 'budget.approve') THEN
    RAISE EXCEPTION 'Permission budget.approve denied.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_bv
  FROM public.budget_versions
  WHERE company_id = p_company_id AND id = p_budget_version_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Budget version not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_bv.row_version <> p_expected_row_version THEN
    RAISE EXCEPTION 'Optimistic concurrency conflict: budget version was modified concurrently.' USING ERRCODE = '40001';
  END IF;

  IF v_bv.status NOT IN ('SUBMITTED'::public.budget_status, 'UNDER_REVIEW'::public.budget_status) THEN
    RAISE EXCEPTION 'Budget must be SUBMITTED or UNDER_REVIEW to approve. Current status: %', v_bv.status USING ERRCODE = '22023';
  END IF;

  -- Segregation of Duties (SoD): Submitter cannot approve own budget
  IF v_bv.submitted_by = v_actor THEN
    INSERT INTO public.security_events (company_id, actor_user_id, event_type, severity, details_json)
    VALUES (
      p_company_id, v_actor, 'SOD_BLOCKED', 'HIGH',
      jsonb_build_object('entity_type', 'budget_versions', 'entity_id', p_budget_version_id, 'reason', 'Submitter attempted self-approval')
    );
    RAISE EXCEPTION 'Segregation of Duties violation: submitter cannot approve their own budget.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.budget_versions
  SET status = 'APPROVED'::public.budget_status,
      approved_by = v_actor,
      approved_at = now(),
      row_version = row_version + 1
  WHERE company_id = p_company_id AND id = p_budget_version_id;

  SELECT * INTO v_req
  FROM public.approval_requests
  WHERE company_id = p_company_id
    AND target_entity_type = 'budget_versions'
    AND target_entity_id = p_budget_version_id
    AND status IN ('SUBMITTED'::public.approval_request_status, 'IN_REVIEW'::public.approval_request_status)
  ORDER BY submitted_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    UPDATE public.approval_requests
    SET status = 'APPROVED'::public.approval_request_status,
        completed_at = now(),
        row_version = row_version + 1
    WHERE id = v_req.id;

    INSERT INTO public.approval_actions (
      company_id, approval_request_id, step_order, actor_user_id,
      decision, previous_state, new_state, comment, sod_verified
    )
    VALUES (
      p_company_id, v_req.id, v_req.current_step_order, v_actor,
      'APPROVE'::public.approval_decision_type, v_req.status,
      'APPROVED'::public.approval_request_status, p_comment, TRUE
    );
  END IF;

  PERFORM public.record_audit_event(
    p_company_id, 'BUDGET_APPROVED', 'budget_versions', p_budget_version_id,
    jsonb_build_object('status', v_bv.status),
    jsonb_build_object('status', 'APPROVED', 'approved_by', v_actor),
    COALESCE(p_comment, 'Budget approved')
  );

  RETURN p_budget_version_id;
END;
$$;

-- 8. reject_budget
CREATE OR REPLACE FUNCTION public.reject_budget(
  p_company_id UUID,
  p_budget_version_id UUID,
  p_expected_row_version INT,
  p_reason TEXT,
  p_return_for_revision BOOLEAN DEFAULT TRUE
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_bv RECORD;
  v_new_budget_status public.budget_status;
  v_new_req_status public.approval_request_status;
  v_decision public.approval_decision_type;
  v_req RECORD;
BEGIN
  IF NOT private.has_company_permission(p_company_id, 'budget.approve') THEN
    RAISE EXCEPTION 'Permission budget.approve denied.' USING ERRCODE = '42501';
  END IF;

  IF p_reason IS NULL OR length(trim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'Rejection or return requires an explicit reason.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_bv
  FROM public.budget_versions
  WHERE company_id = p_company_id AND id = p_budget_version_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Budget version not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_bv.row_version <> p_expected_row_version THEN
    RAISE EXCEPTION 'Optimistic concurrency conflict on budget_versions.' USING ERRCODE = '40001';
  END IF;

  IF v_bv.status NOT IN ('SUBMITTED'::public.budget_status, 'UNDER_REVIEW'::public.budget_status) THEN
    RAISE EXCEPTION 'Budget must be SUBMITTED or UNDER_REVIEW to reject/return.' USING ERRCODE = '22023';
  END IF;

  IF p_return_for_revision THEN
    v_new_budget_status := 'RETURNED'::public.budget_status;
    v_new_req_status := 'RETURNED_FOR_REVISION'::public.approval_request_status;
    v_decision := 'RETURN'::public.approval_decision_type;
  ELSE
    v_new_budget_status := 'REJECTED'::public.budget_status;
    v_new_req_status := 'REJECTED'::public.approval_request_status;
    v_decision := 'REJECT'::public.approval_decision_type;
  END IF;

  UPDATE public.budget_versions
  SET status = v_new_budget_status,
      change_reason = trim(p_reason),
      row_version = row_version + 1
  WHERE company_id = p_company_id AND id = p_budget_version_id;

  SELECT * INTO v_req
  FROM public.approval_requests
  WHERE company_id = p_company_id
    AND target_entity_type = 'budget_versions'
    AND target_entity_id = p_budget_version_id
    AND status IN ('SUBMITTED'::public.approval_request_status, 'IN_REVIEW'::public.approval_request_status)
  ORDER BY submitted_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    UPDATE public.approval_requests
    SET status = v_new_req_status,
        completed_at = now(),
        row_version = row_version + 1
    WHERE id = v_req.id;

    INSERT INTO public.approval_actions (
      company_id, approval_request_id, step_order, actor_user_id,
      decision, previous_state, new_state, comment, sod_verified
    )
    VALUES (
      p_company_id, v_req.id, v_req.current_step_order, v_actor,
      v_decision, v_req.status, v_new_req_status, trim(p_reason), TRUE
    );
  END IF;

  PERFORM public.record_audit_event(
    p_company_id, CASE WHEN p_return_for_revision THEN 'BUDGET_RETURNED' ELSE 'BUDGET_REJECTED' END,
    'budget_versions', p_budget_version_id,
    jsonb_build_object('status', v_bv.status),
    jsonb_build_object('status', v_new_budget_status),
    trim(p_reason)
  );

  RETURN p_budget_version_id;
END;
$$;

-- 9. publish_budget
CREATE OR REPLACE FUNCTION public.publish_budget(
  p_company_id UUID,
  p_budget_version_id UUID,
  p_expected_row_version INT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_bv RECORD;
BEGIN
  IF NOT private.has_company_permission(p_company_id, 'budget.publish') THEN
    RAISE EXCEPTION 'Permission budget.publish denied.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_bv
  FROM public.budget_versions
  WHERE company_id = p_company_id AND id = p_budget_version_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Budget version not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_bv.row_version <> p_expected_row_version THEN
    RAISE EXCEPTION 'Optimistic concurrency conflict on budget_versions.' USING ERRCODE = '40001';
  END IF;

  IF v_bv.status <> 'APPROVED'::public.budget_status THEN
    RAISE EXCEPTION 'Only APPROVED budget versions can be published. Current status: %', v_bv.status USING ERRCODE = '22023';
  END IF;

  -- Supersede existing active published baseline in the same company + fiscal year
  UPDATE public.budget_versions
  SET is_active_baseline = FALSE,
      status = CASE WHEN status = 'PUBLISHED'::public.budget_status THEN 'SUPERSEDED'::public.budget_status ELSE status END,
      row_version = row_version + 1
  WHERE company_id = p_company_id
    AND fiscal_year_id = v_bv.fiscal_year_id
    AND is_active_baseline = TRUE
    AND id <> p_budget_version_id;

  UPDATE public.budget_versions
  SET status = 'PUBLISHED'::public.budget_status,
      is_active_baseline = TRUE,
      published_at = now(),
      row_version = row_version + 1
  WHERE company_id = p_company_id AND id = p_budget_version_id;

  PERFORM public.record_audit_event(
    p_company_id, 'BUDGET_PUBLISHED', 'budget_versions', p_budget_version_id,
    jsonb_build_object('status', v_bv.status, 'is_active_baseline', v_bv.is_active_baseline),
    jsonb_build_object('status', 'PUBLISHED', 'is_active_baseline', TRUE),
    'Published active budget baseline'
  );

  RETURN p_budget_version_id;
END;
$$;

-- 10. lock_budget
CREATE OR REPLACE FUNCTION public.lock_budget(
  p_company_id UUID,
  p_budget_version_id UUID,
  p_reason TEXT DEFAULT 'Fiscal baseline locked'
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_bv RECORD;
  v_lock_id UUID;
BEGIN
  IF NOT private.has_company_permission(p_company_id, 'budget.lock') THEN
    RAISE EXCEPTION 'Permission budget.lock denied.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_bv
  FROM public.budget_versions
  WHERE company_id = p_company_id AND id = p_budget_version_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Budget version not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_bv.status NOT IN ('APPROVED'::public.budget_status, 'PUBLISHED'::public.budget_status) THEN
    RAISE EXCEPTION 'Only APPROVED or PUBLISHED budgets can be locked.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.budget_versions
  SET status = 'LOCKED'::public.budget_status,
      is_locked = TRUE,
      row_version = row_version + 1
  WHERE company_id = p_company_id AND id = p_budget_version_id;

  INSERT INTO public.budget_locks (company_id, budget_version_id, locked_by, lock_reason)
  VALUES (p_company_id, p_budget_version_id, v_actor, p_reason)
  RETURNING id INTO v_lock_id;

  PERFORM public.record_audit_event(
    p_company_id, 'BUDGET_LOCKED', 'budget_versions', p_budget_version_id,
    jsonb_build_object('status', v_bv.status, 'is_locked', v_bv.is_locked),
    jsonb_build_object('status', 'LOCKED', 'is_locked', TRUE),
    p_reason
  );

  RETURN v_lock_id;
END;
$$;

-- 11. create_budget_revision
CREATE OR REPLACE FUNCTION public.create_budget_revision(
  p_company_id UUID,
  p_from_version_id UUID,
  p_new_version_code TEXT,
  p_new_version_name TEXT,
  p_reason TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_src RECORD;
  v_new_version_id UUID;
BEGIN
  IF NOT private.has_company_permission(p_company_id, 'budget.create') THEN
    RAISE EXCEPTION 'Permission budget.create denied.' USING ERRCODE = '42501';
  END IF;

  IF p_reason IS NULL OR length(trim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'Budget revision requires a valid reason.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_src
  FROM public.budget_versions
  WHERE company_id = p_company_id AND id = p_from_version_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Source budget version not found.' USING ERRCODE = 'P0002';
  END IF;

  v_new_version_id := public.create_budget_version(
    p_company_id,
    v_src.fiscal_year_id,
    v_src.budget_scenario_id,
    p_new_version_code,
    p_new_version_name,
    'REVISED'::public.budget_version_type,
    v_src.currency_code,
    p_from_version_id
  );

  INSERT INTO public.budget_revisions (
    company_id, from_version_id, to_version_id, net_delta_amount, reason, created_by
  )
  VALUES (
    p_company_id, p_from_version_id, v_new_version_id, 0, trim(p_reason), v_actor
  );

  PERFORM public.record_audit_event(
    p_company_id, 'BUDGET_REVISION_CREATED', 'budget_versions', v_new_version_id,
    jsonb_build_object('from_version_id', p_from_version_id),
    jsonb_build_object('to_version_id', v_new_version_id),
    trim(p_reason)
  );

  RETURN v_new_version_id;
END;
$$;

-- 12. transfer_budget (Atomic source/target line rebalance)
CREATE OR REPLACE FUNCTION public.transfer_budget(
  p_company_id UUID,
  p_budget_version_id UUID,
  p_source_line_id UUID,
  p_target_line_id UUID,
  p_transfer_amount NUMERIC(18,4),
  p_reason TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_src RECORD;
  v_tgt RECORD;
  v_transfer_id UUID;
BEGIN
  IF NOT private.has_company_permission(p_company_id, 'budget.transfer') THEN
    RAISE EXCEPTION 'Permission budget.transfer denied.' USING ERRCODE = '42501';
  END IF;

  IF p_transfer_amount <= 0 THEN
    RAISE EXCEPTION 'Transfer amount must be positive.' USING ERRCODE = '22023';
  END IF;

  IF p_source_line_id = p_target_line_id THEN
    RAISE EXCEPTION 'Source and target budget lines must be different.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_src
  FROM public.budget_lines
  WHERE company_id = p_company_id AND budget_version_id = p_budget_version_id AND id = p_source_line_id
  FOR UPDATE;

  SELECT * INTO v_tgt
  FROM public.budget_lines
  WHERE company_id = p_company_id AND budget_version_id = p_budget_version_id AND id = p_target_line_id
  FOR UPDATE;

  IF v_src.id IS NULL OR v_tgt.id IS NULL THEN
    RAISE EXCEPTION 'Source or target budget line not found in this version/company.' USING ERRCODE = 'P0002';
  END IF;

  IF v_src.amount_base < p_transfer_amount THEN
    RAISE EXCEPTION 'Insufficient source budget balance (% < %).', v_src.amount_base, p_transfer_amount USING ERRCODE = '22023';
  END IF;

  -- Mark trusted RPC context so protect_locked_budget_lines trigger permits controlled transfer
  PERFORM set_config('app.finova_rpc_context', 'BUDGET_TRANSFER', TRUE);

  UPDATE public.budget_lines
  SET amount_base = amount_base - p_transfer_amount,
      amount_txn = CASE WHEN fx_rate > 0 THEN ROUND((amount_base - p_transfer_amount) / fx_rate, 4) ELSE amount_txn END,
      row_version = row_version + 1
  WHERE id = p_source_line_id;

  UPDATE public.budget_lines
  SET amount_base = amount_base + p_transfer_amount,
      amount_txn = CASE WHEN fx_rate > 0 THEN ROUND((amount_base + p_transfer_amount) / fx_rate, 4) ELSE amount_txn END,
      row_version = row_version + 1
  WHERE id = p_target_line_id;

  INSERT INTO public.budget_transfers (
    company_id, budget_version_id, source_budget_line_id, target_budget_line_id,
    transfer_amount, currency_code, reason, status, requested_by, executed_at
  )
  VALUES (
    p_company_id, p_budget_version_id, p_source_line_id, p_target_line_id,
    p_transfer_amount, v_src.currency_code, trim(p_reason),
    'PUBLISHED_EXECUTED'::public.approval_request_status, v_actor, now()
  )
  RETURNING id INTO v_transfer_id;

  PERFORM public.record_audit_event(
    p_company_id, 'BUDGET_TRANSFERRED', 'budget_transfers', v_transfer_id,
    jsonb_build_object('source_before', v_src.amount_base, 'target_before', v_tgt.amount_base),
    jsonb_build_object('transfer_amount', p_transfer_amount, 'source_line', p_source_line_id, 'target_line', p_target_line_id),
    trim(p_reason)
  );

  RETURN v_transfer_id;
END;
$$;

-- 13. import_actual_batch
CREATE OR REPLACE FUNCTION public.import_actual_batch(
  p_company_id UUID,
  p_source_id UUID,
  p_file_name TEXT,
  p_storage_path TEXT,
  p_file_checksum_sha256 TEXT,
  p_file_size_bytes INT,
  p_declared_source_total NUMERIC(18,4),
  p_rows JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_batch_id UUID;
  v_row JSONB;
  v_idx INT := 0;
BEGIN
  IF NOT private.has_company_permission(p_company_id, 'actual.import') THEN
    RAISE EXCEPTION 'Permission actual.import denied.' USING ERRCODE = '42501';
  END IF;

  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'p_rows must be a JSON array.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.transaction_import_batches (
    company_id, source_id, file_name, storage_path, file_checksum_sha256,
    file_size_bytes, declared_source_total, total_rows, status, uploaded_by
  )
  VALUES (
    p_company_id, p_source_id, p_file_name, p_storage_path, p_file_checksum_sha256,
    p_file_size_bytes, p_declared_source_total, jsonb_array_length(p_rows),
    'STAGED'::public.import_batch_status, v_actor
  )
  RETURNING id INTO v_batch_id;

  FOR v_row IN SELECT * FROM jsonb_array_elements(p_rows)
  LOOP
    v_idx := v_idx + 1;
    INSERT INTO public.transaction_import_rows (
      company_id, batch_id, row_number, raw_payload, external_ref, validation_status
    )
    VALUES (
      p_company_id, v_batch_id, v_idx, v_row, NULLIF(trim(v_row->>'external_ref'), ''), 'PENDING'
    );
  END LOOP;

  INSERT INTO public.import_logs (company_id, batch_id, event_stage, message, details_json)
  VALUES (p_company_id, v_batch_id, 'STAGED', 'Import batch staged successfully', jsonb_build_object('row_count', v_idx));

  PERFORM public.record_audit_event(
    p_company_id, 'ACTUAL_BATCH_STAGED', 'transaction_import_batches', v_batch_id,
    NULL, jsonb_build_object('file_name', p_file_name, 'total_rows', v_idx)
  );

  RETURN v_batch_id;
END;
$$;

-- 14. validate_actual_batch
CREATE OR REPLACE FUNCTION public.validate_actual_batch(
  p_company_id UUID,
  p_batch_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_batch RECORD;
  v_row RECORD;
  v_valid_cnt INT := 0;
  v_err_cnt INT := 0;
  v_dup_cnt INT := 0;
  v_computed_total NUMERIC(18,4) := 0;
  v_account_id UUID;
  v_period_id UUID;
  v_dup_tx_id UUID;
  v_err_code TEXT;
  v_err_msg TEXT;
  v_new_status public.import_batch_status;
BEGIN
  IF NOT private.has_company_permission(p_company_id, 'actual.import') THEN
    RAISE EXCEPTION 'Permission actual.import denied.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_batch
  FROM public.transaction_import_batches
  WHERE company_id = p_company_id AND id = p_batch_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Import batch not found.' USING ERRCODE = 'P0002';
  END IF;

  FOR v_row IN
    SELECT * FROM public.transaction_import_rows
    WHERE company_id = p_company_id AND batch_id = p_batch_id
    ORDER BY row_number
  LOOP
    v_err_code := NULL;
    v_err_msg := NULL;
    v_dup_tx_id := NULL;

    -- Resolve Account Code
    SELECT coa.id INTO v_account_id
    FROM public.chart_of_accounts coa
    WHERE coa.company_id = p_company_id
      AND coa.account_code = v_row.raw_payload->>'account_code'
      AND coa.is_active = TRUE
      AND coa.is_postable = TRUE;

    IF v_account_id IS NULL THEN
      v_err_code := 'INVALID_ACCOUNT';
      v_err_msg := 'Account code missing, inactive, or non-postable.';
    END IF;

    -- Resolve Open Fiscal Period by posting_date
    IF v_err_code IS NULL THEN
      SELECT fp.id INTO v_period_id
      FROM public.fiscal_periods fp
      WHERE fp.company_id = p_company_id
        AND (v_row.raw_payload->>'posting_date')::DATE BETWEEN fp.start_date AND fp.end_date
        AND fp.status = 'OPEN'::public.fiscal_period_status
      LIMIT 1;

      IF v_period_id IS NULL THEN
        v_err_code := 'PERIOD_CLOSED_OR_MISSING';
        v_err_msg := 'Posting date does not fall into an OPEN fiscal period.';
      END IF;
    END IF;

    -- Check duplicate external_ref
    IF v_err_code IS NULL AND v_row.external_ref IS NOT NULL THEN
      SELECT t.id INTO v_dup_tx_id
      FROM public.transactions t
      WHERE t.company_id = p_company_id
        AND t.source_id = v_batch.source_id
        AND t.external_ref = v_row.external_ref
        AND t.status <> 'REVERSED'::public.actual_tx_status
      LIMIT 1;
    END IF;

    IF v_dup_tx_id IS NOT NULL THEN
      v_dup_cnt := v_dup_cnt + 1;
      UPDATE public.transaction_import_rows
      SET validation_status = 'DUPLICATE',
          error_code = 'DUPLICATE_EXTERNAL_REF',
          error_message = 'External reference already imported.',
          duplicate_of_tx_id = v_dup_tx_id
      WHERE id = v_row.id;
    ELSIF v_err_code IS NOT NULL THEN
      v_err_cnt := v_err_cnt + 1;
      UPDATE public.transaction_import_rows
      SET validation_status = 'ERROR',
          error_code = v_err_code,
          error_message = v_err_msg
      WHERE id = v_row.id;
    ELSE
      v_valid_cnt := v_valid_cnt + 1;
      v_computed_total := v_computed_total + COALESCE((v_row.raw_payload->>'amount_base')::NUMERIC(18,4), 0);
      UPDATE public.transaction_import_rows
      SET validation_status = 'VALID',
          error_code = NULL,
          error_message = NULL
      WHERE id = v_row.id;
    END IF;
  END LOOP;

  v_new_status := CASE
    WHEN v_err_cnt > 0 THEN 'VALIDATION_ERROR'::public.import_batch_status
    ELSE 'VALIDATED'::public.import_batch_status
  END;

  UPDATE public.transaction_import_batches
  SET valid_rows = v_valid_cnt,
      error_rows = v_err_cnt,
      duplicate_rows = v_dup_cnt,
      computed_total = v_computed_total,
      status = v_new_status,
      validated_by = v_actor,
      validated_at = now()
  WHERE id = p_batch_id;

  INSERT INTO public.import_logs (company_id, batch_id, event_stage, message, details_json)
  VALUES (
    p_company_id, p_batch_id, 'VALIDATED', 'Batch validation finished',
    jsonb_build_object('valid_rows', v_valid_cnt, 'error_rows', v_err_cnt, 'duplicate_rows', v_dup_cnt)
  );

  RETURN jsonb_build_object(
    'batch_id', p_batch_id,
    'status', v_new_status,
    'valid_rows', v_valid_cnt,
    'error_rows', v_err_cnt,
    'duplicate_rows', v_dup_cnt,
    'computed_total', v_computed_total
  );
END;
$$;

-- 15. reconcile_actual_batch
CREATE OR REPLACE FUNCTION public.reconcile_actual_batch(
  p_company_id UUID,
  p_fiscal_period_id UUID,
  p_external_system_name TEXT,
  p_external_control_total NUMERIC(18,4),
  p_tolerance_amount NUMERIC(18,4) DEFAULT 0.0000,
  p_notes TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_finova_total NUMERIC(18,4);
  v_variance NUMERIC(18,4);
  v_status public.reconciliation_status;
  v_recon_id UUID;
BEGIN
  IF NOT private.has_company_permission(p_company_id, 'actual.reconcile') THEN
    RAISE EXCEPTION 'Permission actual.reconcile denied.' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(SUM(tl.amount_base), 0)
  INTO v_finova_total
  FROM public.transactions t
  JOIN public.transaction_lines tl ON tl.transaction_id = t.id AND tl.company_id = t.company_id
  WHERE t.company_id = p_company_id
    AND t.fiscal_period_id = p_fiscal_period_id
    AND t.status <> 'REVERSED'::public.actual_tx_status
    AND t.status <> 'REJECTED'::public.actual_tx_status;

  v_variance := v_finova_total - p_external_control_total;
  v_status := CASE
    WHEN ABS(v_variance) <= p_tolerance_amount THEN 'RECONCILED'::public.reconciliation_status
    ELSE 'VARIANCE_NOTED'::public.reconciliation_status
  END;

  INSERT INTO public.transaction_reconciliations (
    company_id, fiscal_period_id, external_system_name,
    external_control_total, finova_computed_total, tolerance_amount,
    status, notes, reconciled_by
  )
  VALUES (
    p_company_id, p_fiscal_period_id, trim(p_external_system_name),
    p_external_control_total, v_finova_total, p_tolerance_amount,
    v_status, p_notes, v_actor
  )
  RETURNING id INTO v_recon_id;

  IF v_status = 'RECONCILED'::public.reconciliation_status THEN
    UPDATE public.transactions
    SET reconciliation_status = 'RECONCILED'::public.reconciliation_status
    WHERE company_id = p_company_id
      AND fiscal_period_id = p_fiscal_period_id
      AND status <> 'REVERSED'::public.actual_tx_status;
  END IF;

  PERFORM public.record_audit_event(
    p_company_id, 'ACTUAL_RECONCILED', 'transaction_reconciliations', v_recon_id,
    NULL, jsonb_build_object('status', v_status, 'variance', v_variance),
    p_notes
  );

  RETURN v_recon_id;
END;
$$;

-- 16. create_commitment (Enforces overbudget policy + creates header & lines)
CREATE OR REPLACE FUNCTION public.create_commitment(
  p_company_id UUID,
  p_doc_type public.commitment_doc_type,
  p_doc_number TEXT,
  p_vendor_name TEXT,
  p_commitment_date DATE,
  p_currency_code CHAR(3),
  p_fx_rate NUMERIC(18,8),
  p_lines JSONB,
  p_override_reason TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_policy RECORD;
  v_commitment_id UUID;
  v_total_base NUMERIC(18,4) := 0;
  v_line JSONB;
  v_idx INT := 0;
  v_line_amt NUMERIC(18,4);
  v_period_id UUID;
  v_account_id UUID;
  v_dept_id UUID;
  v_budget_amt NUMERIC(18,4);
  v_used_amt NUMERIC(18,4);
  v_is_override BOOLEAN := FALSE;
BEGIN
  IF NOT private.has_company_permission(p_company_id, 'commitment.create') THEN
    RAISE EXCEPTION 'Permission commitment.create denied.' USING ERRCODE = '42501';
  END IF;

  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'Commitment requires at least one line item.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_policy FROM public.company_policies WHERE company_id = p_company_id;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    v_line_amt := (v_line->>'approved_amount_base')::NUMERIC(18,4);
    v_period_id := (v_line->>'fiscal_period_id')::UUID;
    v_account_id := (v_line->>'account_id')::UUID;
    v_dept_id := NULLIF(v_line->>'department_id', '')::UUID;

    IF v_line_amt <= 0 THEN
      RAISE EXCEPTION 'Commitment line amount must be positive.' USING ERRCODE = '22023';
    END IF;

    -- Check available budget on active published baseline for this account/period/dept
    SELECT COALESCE(SUM(bl.amount_base), 0)
    INTO v_budget_amt
    FROM public.budget_lines bl
    JOIN public.budget_versions bv ON bv.id = bl.budget_version_id AND bv.company_id = bl.company_id
    WHERE bl.company_id = p_company_id
      AND bv.is_active_baseline = TRUE
      AND bl.fiscal_period_id = v_period_id
      AND bl.account_id = v_account_id
      AND (v_dept_id IS NULL OR bl.department_id = v_dept_id);

    SELECT COALESCE(SUM(cl.open_amount_base), 0)
    INTO v_used_amt
    FROM public.commitment_lines cl
    JOIN public.commitments c ON c.id = cl.commitment_id AND c.company_id = cl.company_id
    WHERE cl.company_id = p_company_id
      AND cl.fiscal_period_id = v_period_id
      AND cl.account_id = v_account_id
      AND c.status NOT IN ('CANCELLED'::public.commitment_status, 'RELEASED'::public.commitment_status);

    IF (v_used_amt + v_line_amt) > v_budget_amt THEN
      IF COALESCE(v_policy.overbudget_policy, 'SOFT_WARNING_WITH_REASON') = 'HARD_BLOCK' THEN
        RAISE EXCEPTION 'Hard overbudget block: requested % exceeds available budget %.', v_line_amt, (v_budget_amt - v_used_amt) USING ERRCODE = '22023';
      ELSIF p_override_reason IS NULL OR length(trim(p_override_reason)) < 3 THEN
        RAISE EXCEPTION 'Overbudget commitment requires an explicit override_reason.' USING ERRCODE = '22023';
      END IF;
      v_is_override := TRUE;
    END IF;

    v_total_base := v_total_base + v_line_amt;
  END LOOP;

  INSERT INTO public.commitments (
    company_id, doc_type, doc_number, vendor_name, commitment_date,
    currency_code, fx_rate, approved_amount_base, status,
    is_unbudgeted_override, override_reason, created_by
  )
  VALUES (
    p_company_id, p_doc_type, trim(p_doc_number), trim(p_vendor_name), p_commitment_date,
    upper(p_currency_code), p_fx_rate, v_total_base, 'APPROVED'::public.commitment_status,
    v_is_override, p_override_reason, v_actor
  )
  RETURNING id INTO v_commitment_id;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    v_idx := v_idx + 1;
    INSERT INTO public.commitment_lines (
      company_id, commitment_id, line_no, fiscal_period_id, account_id,
      branch_id, department_id, cost_center_id, project_id,
      approved_amount_base, description
    )
    VALUES (
      p_company_id, v_commitment_id, v_idx,
      (v_line->>'fiscal_period_id')::UUID,
      (v_line->>'account_id')::UUID,
      NULLIF(v_line->>'branch_id', '')::UUID,
      NULLIF(v_line->>'department_id', '')::UUID,
      NULLIF(v_line->>'cost_center_id', '')::UUID,
      NULLIF(v_line->>'project_id', '')::UUID,
      (v_line->>'approved_amount_base')::NUMERIC(18,4),
      v_line->>'description'
    );
  END LOOP;

  INSERT INTO public.commitment_status_history (
    company_id, commitment_id, previous_status, new_status, changed_by, reason
  )
  VALUES (
    p_company_id, v_commitment_id, NULL, 'APPROVED'::public.commitment_status, v_actor,
    COALESCE(p_override_reason, 'Commitment created')
  );

  PERFORM public.record_audit_event(
    p_company_id, 'COMMITMENT_CREATED', 'commitments', v_commitment_id,
    NULL, jsonb_build_object('doc_number', p_doc_number, 'approved_amount_base', v_total_base, 'overbudget_override', v_is_override),
    p_override_reason
  );

  RETURN v_commitment_id;
END;
$$;

-- 17. release_commitment (Row-locked anti-double-release)
CREATE OR REPLACE FUNCTION public.release_commitment(
  p_company_id UUID,
  p_commitment_id UUID,
  p_commitment_line_id UUID,
  p_release_amount NUMERIC(18,4),
  p_release_type TEXT,
  p_reason TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_hdr RECORD;
  v_line RECORD;
  v_release_id UUID;
  v_new_status public.commitment_status;
BEGIN
  IF NOT private.has_company_permission(p_company_id, 'commitment.release') THEN
    RAISE EXCEPTION 'Permission commitment.release denied.' USING ERRCODE = '42501';
  END IF;

  IF p_release_amount <= 0 THEN
    RAISE EXCEPTION 'Release amount must be greater than zero.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_hdr
  FROM public.commitments
  WHERE company_id = p_company_id AND id = p_commitment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Commitment not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_line
  FROM public.commitment_lines
  WHERE company_id = p_company_id AND commitment_id = p_commitment_id AND id = p_commitment_line_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Commitment line not found.' USING ERRCODE = 'P0002';
  END IF;

  IF p_release_amount > v_line.open_amount_base THEN
    RAISE EXCEPTION 'Cannot release %: exceeds open commitment amount %.', p_release_amount, v_line.open_amount_base USING ERRCODE = '22023';
  END IF;

  UPDATE public.commitment_lines
  SET released_amount_base = released_amount_base + p_release_amount
  WHERE id = v_line.id;

  UPDATE public.commitments
  SET released_amount_base = released_amount_base + p_release_amount,
      status = CASE
        WHEN (approved_amount_base - consumed_amount_base - (released_amount_base + p_release_amount)) = 0
          AND consumed_amount_base = 0
          THEN 'RELEASED'::public.commitment_status
        WHEN (approved_amount_base - consumed_amount_base - (released_amount_base + p_release_amount)) = 0
          THEN 'CONSUMED'::public.commitment_status
        ELSE status
      END
  WHERE id = v_hdr.id
  RETURNING status INTO v_new_status;

  INSERT INTO public.commitment_releases (
    company_id, commitment_id, commitment_line_id,
    released_amount_base, release_type, reason, released_by
  )
  VALUES (
    p_company_id, p_commitment_id, p_commitment_line_id,
    p_release_amount, p_release_type, trim(p_reason), v_actor
  )
  RETURNING id INTO v_release_id;

  INSERT INTO public.commitment_status_history (
    company_id, commitment_id, previous_status, new_status, changed_by, reason
  )
  VALUES (
    p_company_id, p_commitment_id, v_hdr.status, v_new_status, v_actor, trim(p_reason)
  );

  PERFORM public.record_audit_event(
    p_company_id, 'COMMITMENT_RELEASED', 'commitments', p_commitment_id,
    jsonb_build_object('open_before', v_hdr.open_amount_base),
    jsonb_build_object('released_amount', p_release_amount, 'new_status', v_new_status),
    trim(p_reason)
  );

  RETURN v_release_id;
END;
$$;

-- 18. create_forecast_run
CREATE OR REPLACE FUNCTION public.create_forecast_run(
  p_company_id UUID,
  p_forecast_version_id UUID,
  p_scenario_id UUID,
  p_actual_cutoff_period_id UUID,
  p_source_budget_version_id UUID DEFAULT NULL,
  p_formula_version TEXT DEFAULT 'v1.0',
  p_assumptions JSONB DEFAULT '{}'::jsonb
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_run_id UUID;
  v_cutoff_num SMALLINT;
  v_fy_id UUID;
  v_currency CHAR(3);
  v_growth_factor NUMERIC(18,6) := 1.000000;
  v_rev NUMERIC(18,4);
  v_cogs NUMERIC(18,4);
  v_opex NUMERIC(18,4);
BEGIN
  IF NOT private.has_company_permission(p_company_id, 'forecast.create') THEN
    RAISE EXCEPTION 'Permission forecast.create denied.' USING ERRCODE = '42501';
  END IF;

  SELECT fp.period_number, fp.fiscal_year_id
  INTO v_cutoff_num, v_fy_id
  FROM public.fiscal_periods fp
  WHERE fp.company_id = p_company_id AND fp.id = p_actual_cutoff_period_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid actual_cutoff_period_id.' USING ERRCODE = 'P0002';
  END IF;

  SELECT c.base_currency INTO v_currency FROM public.companies c WHERE c.id = p_company_id;

  SELECT COALESCE(1 + (sp.parameter_value / 100.0), 1.0)
  INTO v_growth_factor
  FROM public.scenario_parameters sp
  WHERE sp.company_id = p_company_id
    AND sp.scenario_id = p_scenario_id
    AND sp.parameter_key = 'revenue_growth_pct'
  LIMIT 1;

  INSERT INTO public.forecast_runs (
    company_id, forecast_version_id, scenario_id, actual_cutoff_period_id,
    source_budget_version_id, formula_version, assumptions_snapshot_json, executed_by
  )
  VALUES (
    p_company_id, p_forecast_version_id, p_scenario_id, p_actual_cutoff_period_id,
    p_source_budget_version_id, p_formula_version, COALESCE(p_assumptions, '{}'::jsonb), v_actor
  )
  RETURNING id INTO v_run_id;

  -- Layer 1: Lock Actuals <= cutoff period
  INSERT INTO public.forecast_lines (
    company_id, forecast_run_id, fiscal_period_id, account_id,
    branch_id, department_id, cost_center_id, project_id,
    source_layer, forecast_method, currency_code, amount_base
  )
  SELECT
    p_company_id, v_run_id, t.fiscal_period_id, tl.account_id,
    tl.branch_id, tl.department_id, tl.cost_center_id, tl.project_id,
    'ACTUAL_LOCKED', 'ACTUAL_LOCKED'::public.forecast_method_type, v_currency,
    SUM(tl.amount_base)
  FROM public.transactions t
  JOIN public.transaction_lines tl ON tl.transaction_id = t.id AND tl.company_id = t.company_id
  JOIN public.fiscal_periods fp ON fp.id = t.fiscal_period_id AND fp.company_id = t.company_id
  WHERE t.company_id = p_company_id
    AND fp.fiscal_year_id = v_fy_id
    AND fp.period_number <= v_cutoff_num
    AND t.status IN ('VALIDATED'::public.actual_tx_status, 'RECONCILED'::public.actual_tx_status, 'APPROVED'::public.actual_tx_status, 'POSTED_TO_REPORTING'::public.actual_tx_status)
  GROUP BY t.fiscal_period_id, tl.account_id, tl.branch_id, tl.department_id, tl.cost_center_id, tl.project_id;

  -- Layer 2: Project remaining periods > cutoff from source budget baseline adjusted by scenario parameter
  IF p_source_budget_version_id IS NOT NULL THEN
    INSERT INTO public.forecast_lines (
      company_id, forecast_run_id, fiscal_period_id, account_id,
      branch_id, department_id, cost_center_id, project_id,
      source_layer, forecast_method, currency_code, amount_base
    )
    SELECT
      p_company_id, v_run_id, bl.fiscal_period_id, bl.account_id,
      bl.branch_id, bl.department_id, bl.cost_center_id, bl.project_id,
      'FORECAST', 'DRIVER_BASED'::public.forecast_method_type, v_currency,
      CASE
        WHEN coa.account_type = 'REVENUE'::public.account_type THEN ROUND(bl.amount_base * v_growth_factor, 4)
        ELSE bl.amount_base
      END
    FROM public.budget_lines bl
    JOIN public.fiscal_periods fp ON fp.id = bl.fiscal_period_id AND fp.company_id = bl.company_id
    JOIN public.chart_of_accounts coa ON coa.id = bl.account_id AND coa.company_id = bl.company_id
    WHERE bl.company_id = p_company_id
      AND bl.budget_version_id = p_source_budget_version_id
      AND fp.fiscal_year_id = v_fy_id
      AND fp.period_number > v_cutoff_num;
  END IF;

  -- Store Scenario Summary Snapshot
  SELECT
    COALESCE(SUM(CASE WHEN coa.account_type = 'REVENUE'::public.account_type THEN fl.amount_base ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN coa.account_type = 'COGS'::public.account_type THEN fl.amount_base ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN coa.account_type = 'OPEX'::public.account_type THEN fl.amount_base ELSE 0 END), 0)
  INTO v_rev, v_cogs, v_opex
  FROM public.forecast_lines fl
  JOIN public.chart_of_accounts coa ON coa.id = fl.account_id AND coa.company_id = fl.company_id
  WHERE fl.company_id = p_company_id AND fl.forecast_run_id = v_run_id;

  INSERT INTO public.scenario_results (
    company_id, forecast_run_id, scenario_id,
    revenue_total, cogs_total, gross_profit, opex_total,
    ebitda_total, net_income_total, closing_cash_projected, currency_code
  )
  VALUES (
    p_company_id, v_run_id, p_scenario_id,
    v_rev, v_cogs, (v_rev - v_cogs), v_opex,
    (v_rev - v_cogs - v_opex), (v_rev - v_cogs - v_opex), 0, v_currency
  );

  PERFORM public.record_audit_event(
    p_company_id, 'FORECAST_RUN_CREATED', 'forecast_runs', v_run_id,
    NULL, jsonb_build_object('scenario_id', p_scenario_id, 'cutoff_period_id', p_actual_cutoff_period_id)
  );

  RETURN v_run_id;
END;
$$;

-- 19. save_scenario
CREATE OR REPLACE FUNCTION public.save_scenario(
  p_company_id UUID,
  p_scenario_code TEXT,
  p_scenario_name TEXT,
  p_scenario_type public.scenario_type,
  p_description TEXT DEFAULT NULL,
  p_parameters JSONB DEFAULT '[]'::jsonb
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_scenario_id UUID;
  v_param JSONB;
BEGIN
  IF NOT private.has_company_permission(p_company_id, 'forecast.create') THEN
    RAISE EXCEPTION 'Permission forecast.create denied.' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.scenario_definitions (
    company_id, scenario_code, scenario_name, scenario_type, description, created_by
  )
  VALUES (
    p_company_id, upper(trim(p_scenario_code)), trim(p_scenario_name),
    p_scenario_type, p_description, v_actor
  )
  ON CONFLICT (company_id, scenario_code) DO UPDATE
    SET scenario_name = EXCLUDED.scenario_name,
        scenario_type = EXCLUDED.scenario_type,
        description = EXCLUDED.description
  RETURNING id INTO v_scenario_id;

  IF p_parameters IS NOT NULL AND jsonb_typeof(p_parameters) = 'array' THEN
    FOR v_param IN SELECT * FROM jsonb_array_elements(p_parameters)
    LOOP
      INSERT INTO public.scenario_parameters (
        company_id, scenario_id, parameter_key, parameter_value, unit
      )
      VALUES (
        p_company_id, v_scenario_id,
        v_param->>'parameter_key',
        (v_param->>'parameter_value')::NUMERIC(18,6),
        COALESCE(v_param->>'unit', 'PCT')
      )
      ON CONFLICT (scenario_id, parameter_key) DO UPDATE
        SET parameter_value = EXCLUDED.parameter_value,
            unit = EXCLUDED.unit;
    END LOOP;
  END IF;

  RETURN v_scenario_id;
END;
$$;

-- 20. create_impact_assessment (Strictly marks assessment UNVERIFIED initially)
CREATE OR REPLACE FUNCTION public.create_impact_assessment(
  p_company_id UUID,
  p_assessment_title TEXT,
  p_linked_news_id UUID DEFAULT NULL,
  p_linked_scenario_id UUID DEFAULT NULL,
  p_likelihood_score SMALLINT DEFAULT 3,
  p_impact_score SMALLINT DEFAULT 3,
  p_confidence_level public.confidence_level DEFAULT 'MEDIUM',
  p_factors JSONB DEFAULT '[]'::jsonb
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_assessment_id UUID;
  v_currency CHAR(3);
  v_factor JSONB;
  v_exposure RECORD;
  v_delta_pct NUMERIC(9,4);
  v_computed_amt NUMERIC(18,4);
  v_total_impact NUMERIC(18,4) := 0;
BEGIN
  IF NOT private.has_company_permission(p_company_id, 'intelligence.manage') THEN
    RAISE EXCEPTION 'Permission intelligence.manage denied.' USING ERRCODE = '42501';
  END IF;

  SELECT c.base_currency INTO v_currency FROM public.companies c WHERE c.id = p_company_id;

  INSERT INTO public.impact_assessments (
    company_id, assessment_title, linked_news_id, linked_scenario_id,
    currency_code, likelihood_score, impact_score, confidence_level,
    verification_status, created_by
  )
  VALUES (
    p_company_id, trim(p_assessment_title), p_linked_news_id, p_linked_scenario_id,
    v_currency, p_likelihood_score, p_impact_score, p_confidence_level,
    'UNVERIFIED'::public.verification_status, v_actor
  )
  RETURNING id INTO v_assessment_id;

  IF p_factors IS NOT NULL AND jsonb_typeof(p_factors) = 'array' THEN
    FOR v_factor IN SELECT * FROM jsonb_array_elements(p_factors)
    LOOP
      SELECT * INTO v_exposure
      FROM public.financial_exposures
      WHERE company_id = p_company_id AND id = (v_factor->>'exposure_id')::UUID;

      IF FOUND THEN
        v_delta_pct := (v_factor->>'assumed_delta_pct')::NUMERIC(9,4);
        v_computed_amt := ROUND(
          v_exposure.exposure_base_amount
          * (v_delta_pct / 100.0)
          * v_exposure.sensitivity_coefficient
          * v_exposure.pass_through_factor
          * (1 - v_exposure.hedging_coverage_pct),
          4
        );
        v_total_impact := v_total_impact + v_computed_amt;

        INSERT INTO public.impact_assessment_factors (
          company_id, assessment_id, exposure_id, indicator_id,
          assumed_delta_pct, computed_impact_amount
        )
        VALUES (
          p_company_id, v_assessment_id, v_exposure.id,
          NULLIF(v_factor->>'indicator_id', '')::UUID,
          v_delta_pct, v_computed_amt
        );
      END IF;
    END LOOP;
  END IF;

  UPDATE public.impact_assessments
  SET estimated_ebitda_impact = v_total_impact
  WHERE id = v_assessment_id;

  PERFORM public.record_audit_event(
    p_company_id, 'IMPACT_ASSESSMENT_CREATED', 'impact_assessments', v_assessment_id,
    NULL, jsonb_build_object('estimated_ebitda_impact', v_total_impact, 'verification_status', 'UNVERIFIED')
  );

  RETURN v_assessment_id;
END;
$$;

-- Restrict RPC execute to authenticated/service_role only
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- SECTION 3: SAFE TRIGGERS
-- -----------------------------------------------------------------------------

-- Trigger 1: Standard updated_at maintainer
CREATE OR REPLACE FUNCTION public.fn_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_profiles_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.fn_set_updated_at();
CREATE TRIGGER trg_org_groups_updated_at BEFORE UPDATE ON public.organization_groups FOR EACH ROW EXECUTE FUNCTION public.fn_set_updated_at();
CREATE TRIGGER trg_companies_updated_at BEFORE UPDATE ON public.companies FOR EACH ROW EXECUTE FUNCTION public.fn_set_updated_at();
CREATE TRIGGER trg_company_policies_updated_at BEFORE UPDATE ON public.company_policies FOR EACH ROW EXECUTE FUNCTION public.fn_set_updated_at();
CREATE TRIGGER trg_company_members_updated_at BEFORE UPDATE ON public.company_members FOR EACH ROW EXECUTE FUNCTION public.fn_set_updated_at();
CREATE TRIGGER trg_coa_updated_at BEFORE UPDATE ON public.chart_of_accounts FOR EACH ROW EXECUTE FUNCTION public.fn_set_updated_at();
CREATE TRIGGER trg_budget_versions_updated_at BEFORE UPDATE ON public.budget_versions FOR EACH ROW EXECUTE FUNCTION public.fn_set_updated_at();
CREATE TRIGGER trg_budget_lines_updated_at BEFORE UPDATE ON public.budget_lines FOR EACH ROW EXECUTE FUNCTION public.fn_set_updated_at();
CREATE TRIGGER trg_import_batches_updated_at BEFORE UPDATE ON public.transaction_import_batches FOR EACH ROW EXECUTE FUNCTION public.fn_set_updated_at();
CREATE TRIGGER trg_transactions_updated_at BEFORE UPDATE ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.fn_set_updated_at();
CREATE TRIGGER trg_commitments_updated_at BEFORE UPDATE ON public.commitments FOR EACH ROW EXECUTE FUNCTION public.fn_set_updated_at();
CREATE TRIGGER trg_system_settings_updated_at BEFORE UPDATE ON public.system_settings FOR EACH ROW EXECUTE FUNCTION public.fn_set_updated_at();

-- Trigger 2: Append-only immutable audit & approval action protection
CREATE OR REPLACE FUNCTION public.fn_prevent_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Governance policy violation: % records are append-only and immutable.', TG_TABLE_NAME USING ERRCODE = '42501';
END;
$$;

CREATE TRIGGER trg_audit_logs_immutable BEFORE UPDATE OR DELETE ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION public.fn_prevent_audit_mutation();
CREATE TRIGGER trg_data_change_immutable BEFORE UPDATE OR DELETE ON public.data_change_history FOR EACH ROW EXECUTE FUNCTION public.fn_prevent_audit_mutation();
CREATE TRIGGER trg_approval_actions_immutable BEFORE UPDATE OR DELETE ON public.approval_actions FOR EACH ROW EXECUTE FUNCTION public.fn_prevent_audit_mutation();
CREATE TRIGGER trg_security_events_immutable BEFORE UPDATE OR DELETE ON public.security_events FOR EACH ROW EXECUTE FUNCTION public.fn_prevent_audit_mutation();

-- Trigger 3: Protect published/locked budget lines from silent direct edits
CREATE OR REPLACE FUNCTION public.fn_protect_locked_budget_lines()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_version_id UUID := COALESCE(NEW.budget_version_id, OLD.budget_version_id);
  v_status public.budget_status;
  v_is_locked BOOLEAN;
  v_rpc_ctx TEXT := current_setting('app.finova_rpc_context', TRUE);
BEGIN
  IF v_rpc_ctx = 'BUDGET_TRANSFER' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT status, is_locked
  INTO v_status, v_is_locked
  FROM public.budget_versions
  WHERE id = v_version_id;

  IF v_is_locked OR v_status IN ('APPROVED'::public.budget_status, 'PUBLISHED'::public.budget_status, 'LOCKED'::public.budget_status, 'SUPERSEDED'::public.budget_status) THEN
    RAISE EXCEPTION 'Budget version is % (locked=%). Silent line modification is forbidden; create a revision or execute a budget transfer.', v_status, v_is_locked USING ERRCODE = '42501';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER trg_protect_budget_lines
  BEFORE INSERT OR UPDATE OR DELETE ON public.budget_lines
  FOR EACH ROW EXECUTE FUNCTION public.fn_protect_locked_budget_lines();

-- Trigger 4: Budget version state transition guard
CREATE OR REPLACE FUNCTION public.fn_validate_budget_status_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF OLD.status = NEW.status THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'DRAFT' AND NEW.status IN ('SUBMITTED', 'REJECTED') THEN RETURN NEW;
  ELSIF OLD.status = 'SUBMITTED' AND NEW.status IN ('UNDER_REVIEW', 'APPROVED', 'RETURNED', 'REJECTED') THEN RETURN NEW;
  ELSIF OLD.status = 'UNDER_REVIEW' AND NEW.status IN ('APPROVED', 'RETURNED', 'REJECTED') THEN RETURN NEW;
  ELSIF OLD.status = 'RETURNED' AND NEW.status IN ('SUBMITTED', 'DRAFT', 'REJECTED') THEN RETURN NEW;
  ELSIF OLD.status = 'APPROVED' AND NEW.status IN ('PUBLISHED', 'LOCKED', 'SUPERSEDED') THEN RETURN NEW;
  ELSIF OLD.status = 'PUBLISHED' AND NEW.status IN ('LOCKED', 'SUPERSEDED') THEN RETURN NEW;
  ELSIF OLD.status = 'LOCKED' AND NEW.status IN ('SUPERSEDED') THEN RETURN NEW;
  ELSE
    RAISE EXCEPTION 'Invalid budget_versions status transition from % to %.', OLD.status, NEW.status USING ERRCODE = '22023';
  END IF;
END;
$$;

CREATE TRIGGER trg_budget_status_transition
  BEFORE UPDATE OF status ON public.budget_versions
  FOR EACH ROW EXECUTE FUNCTION public.fn_validate_budget_status_transition();

-- Trigger 5: Protect last active COMPANY_OWNER of an active company
CREATE OR REPLACE FUNCTION public.fn_protect_last_owner()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_owner_role_id UUID;
  v_remaining INT;
BEGIN
  SELECT id INTO v_owner_role_id FROM public.roles WHERE company_id IS NULL AND role_code = 'COMPANY_OWNER';
  IF OLD.role_id <> v_owner_role_id THEN
    RETURN OLD;
  END IF;

  SELECT COUNT(*)
  INTO v_remaining
  FROM public.member_role_assignments mra
  JOIN public.company_members cm ON cm.id = mra.member_id AND cm.company_id = mra.company_id
  WHERE mra.company_id = OLD.company_id
    AND mra.role_id = v_owner_role_id
    AND mra.id <> OLD.id
    AND cm.status = 'ACTIVE'::public.membership_status;

  IF v_remaining = 0 THEN
    RAISE EXCEPTION 'Cannot remove the last active COMPANY_OWNER from the company.' USING ERRCODE = '22023';
  END IF;

  RETURN OLD;
END;
$$;

CREATE TRIGGER trg_protect_last_owner
  BEFORE DELETE ON public.member_role_assignments
  FOR EACH ROW EXECUTE FUNCTION public.fn_protect_last_owner();

-- Trigger 6: Sync commitment consumption from commitment_actual_links (anti-double-counting)
CREATE OR REPLACE FUNCTION public.fn_sync_commitment_consumption()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_line_id UUID := COALESCE(NEW.commitment_line_id, OLD.commitment_line_id);
  v_commitment_id UUID;
  v_total_line_consumed NUMERIC(18,4);
  v_total_hdr_consumed NUMERIC(18,4);
BEGIN
  SELECT commitment_id INTO v_commitment_id FROM public.commitment_lines WHERE id = v_line_id;

  SELECT COALESCE(SUM(consumed_amount_base), 0)
  INTO v_total_line_consumed
  FROM public.commitment_actual_links
  WHERE commitment_line_id = v_line_id;

  UPDATE public.commitment_lines
  SET consumed_amount_base = v_total_line_consumed
  WHERE id = v_line_id;

  SELECT COALESCE(SUM(consumed_amount_base), 0)
  INTO v_total_hdr_consumed
  FROM public.commitment_lines
  WHERE commitment_id = v_commitment_id;

  UPDATE public.commitments
  SET consumed_amount_base = v_total_hdr_consumed,
      status = CASE
        WHEN (approved_amount_base - v_total_hdr_consumed - released_amount_base) = 0 THEN 'CONSUMED'::public.commitment_status
        WHEN v_total_hdr_consumed > 0 THEN 'PARTIALLY_CONSUMED'::public.commitment_status
        ELSE status
      END
  WHERE id = v_commitment_id;

  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER trg_sync_commitment_consumption
  AFTER INSERT OR UPDATE OR DELETE ON public.commitment_actual_links
  FOR EACH ROW EXECUTE FUNCTION public.fn_sync_commitment_consumption();

-- Trigger 7: Auto-create public.profiles row on new auth.users signup (guarded for privilege safety)
CREATE OR REPLACE FUNCTION public.fn_handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(COALESCE(NEW.email, 'user'), '@', 1))
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'on_auth_user_created'
  ) THEN
    CREATE TRIGGER on_auth_user_created
      AFTER INSERT ON auth.users
      FOR EACH ROW EXECUTE FUNCTION public.fn_handle_new_auth_user();
  END IF;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'Skipping auth.users trigger creation due to privilege restrictions; configure Supabase Auth webhook or run as postgres.';
END $$;
