-- =============================================================================
-- Test Suite: 0001_database_and_rls_tests.sql
-- Purpose   : Automated PostgreSQL verification for Schema, Financial Integrity,
--             Cross-Company FK Prevention, SoD, OCC, and End-to-End RLS Isolation.
-- Execution : psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/0001_database_and_rls_tests.sql
-- Note      : Wrapped in BEGIN ... ROLLBACK so test fixtures leave zero residue.
-- =============================================================================

BEGIN;

-- Create temporary test users in auth.users ONLY within rolled-back transaction
INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
VALUES
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test.owner.a@finova.test', 'x', now(), now(), now()),
  ('22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test.ctrl.a@finova.test', 'x', now(), now(), now()),
  ('33333333-3333-3333-3333-333333333333', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test.ro.b@finova.test', 'x', now(), now(), now()),
  ('44444444-4444-4444-4444-444444444444', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test.dept.a@finova.test', 'x', now(), now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, email, full_name)
VALUES
  ('11111111-1111-1111-1111-111111111111', 'test.owner.a@finova.test', 'Owner A'),
  ('22222222-2222-2222-2222-222222222222', 'test.ctrl.a@finova.test', 'Controller A'),
  ('33333333-3333-3333-3333-333333333333', 'test.ro.b@finova.test', 'ReadOnly B'),
  ('44444444-4444-4444-4444-444444444444', 'test.dept.a@finova.test', 'DeptHead A')
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- TEST 1: Schema & Precision Assertions
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_scale INT;
  v_rls_count INT;
BEGIN
  SELECT numeric_scale INTO v_scale
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'budget_lines' AND column_name = 'amount_base';

  IF v_scale <> 4 THEN
    RAISE EXCEPTION 'TEST 1 FAILED: budget_lines.amount_base scale expected 4, got %', v_scale;
  END IF;

  SELECT COUNT(*) INTO v_rls_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity = FALSE;

  IF v_rls_count > 0 THEN
    RAISE EXCEPTION 'TEST 1 FAILED: Found % public tables without RLS enabled!', v_rls_count;
  END IF;
  RAISE NOTICE 'TEST 1 PASSED: Monetary precision (18,4) and 100%% RLS coverage verified.';
END $$;

-- -----------------------------------------------------------------------------
-- SETUP: Bootstrap Company A & Company B via RPC
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_comp_a UUID;
  v_comp_b UUID;
  v_fy_a UUID;
  v_p1_a UUID;
  v_p1_b UUID;
  v_fy_b UUID;
  v_coa_a UUID;
  v_coa_b UUID;
  v_dept_x UUID;
  v_dept_y UUID;
  v_scen_a UUID;
  v_bv_a UUID;
  v_bl_a UUID;
  v_m_ctrl UUID;
  v_m_dept UUID;
  v_role_ctrl UUID;
  v_role_dept UUID;
  v_role_ro UUID;
  v_m_b UUID;
  v_count INT;
BEGIN
  -- Impersonate Owner A to bootstrap Company A
  PERFORM set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', TRUE);
  PERFORM set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', TRUE);

  v_comp_a := public.create_company_with_owner('TEST-CO-A', 'Test Company A', NULL, 'IDR', 1, 'id', NULL, 'idem-test-a');

  -- Impersonate ReadOnly B temporarily as Owner of B, then switch role to READ_ONLY
  INSERT INTO public.companies (id, company_code, company_name, base_currency)
  VALUES ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'TEST-CO-B', 'Test Company B', 'IDR');
  v_comp_b := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  INSERT INTO public.company_policies (company_id) VALUES (v_comp_b);

  SELECT id INTO v_role_ctrl FROM public.roles WHERE company_id IS NULL AND role_code = 'FINANCIAL_CONTROLLER';
  SELECT id INTO v_role_dept FROM public.roles WHERE company_id IS NULL AND role_code = 'DEPARTMENT_HEAD';
  SELECT id INTO v_role_ro FROM public.roles WHERE company_id IS NULL AND role_code = 'READ_ONLY';

  -- Add Controller A & DeptHead A to Company A
  INSERT INTO public.company_members (company_id, user_id, status, joined_at)
  VALUES (v_comp_a, '22222222-2222-2222-2222-222222222222', 'ACTIVE', now()) RETURNING id INTO v_m_ctrl;
  INSERT INTO public.member_role_assignments (company_id, member_id, role_id) VALUES (v_comp_a, v_m_ctrl, v_role_ctrl);
  INSERT INTO public.member_scopes (company_id, member_id, scope_type) VALUES (v_comp_a, v_m_ctrl, 'COMPANY');

  INSERT INTO public.departments (company_id, dept_code, dept_name) VALUES (v_comp_a, 'DEPT-X', 'Dept X') RETURNING id INTO v_dept_x;
  INSERT INTO public.departments (company_id, dept_code, dept_name) VALUES (v_comp_a, 'DEPT-Y', 'Dept Y') RETURNING id INTO v_dept_y;

  INSERT INTO public.company_members (company_id, user_id, status, joined_at)
  VALUES (v_comp_a, '44444444-4444-4444-4444-444444444444', 'ACTIVE', now()) RETURNING id INTO v_m_dept;
  INSERT INTO public.member_role_assignments (company_id, member_id, role_id) VALUES (v_comp_a, v_m_dept, v_role_dept);
  INSERT INTO public.member_scopes (company_id, member_id, scope_type, scope_entity_id) VALUES (v_comp_a, v_m_dept, 'DEPARTMENT', v_dept_x);

  -- Add ReadOnly B to Company B
  INSERT INTO public.company_members (company_id, user_id, status, joined_at)
  VALUES (v_comp_b, '33333333-3333-3333-3333-333333333333', 'ACTIVE', now()) RETURNING id INTO v_m_b;
  INSERT INTO public.member_role_assignments (company_id, member_id, role_id) VALUES (v_comp_b, v_m_b, v_role_ro);
  INSERT INTO public.member_scopes (company_id, member_id, scope_type) VALUES (v_comp_b, v_m_b, 'COMPANY');

  -- Fiscal Years, Periods & CoA for A and B
  INSERT INTO public.fiscal_years (company_id, year_code, year_name, start_date, end_date)
  VALUES (v_comp_a, 'FY26', 'FY 2026', '2026-01-01', '2026-12-31') RETURNING id INTO v_fy_a;
  INSERT INTO public.fiscal_periods (company_id, fiscal_year_id, period_number, period_code, period_name, quarter_number, start_date, end_date)
  VALUES (v_comp_a, v_fy_a, 1, '2026-P01', 'Jan 2026', 1, '2026-01-01', '2026-01-31') RETURNING id INTO v_p1_a;
  INSERT INTO public.chart_of_accounts (company_id, account_code, account_name, account_type, normal_balance)
  VALUES (v_comp_a, '6100', 'OPEX A', 'OPEX', 'DEBIT') RETURNING id INTO v_coa_a;

  INSERT INTO public.fiscal_years (company_id, year_code, year_name, start_date, end_date)
  VALUES (v_comp_b, 'FY26', 'FY 2026', '2026-01-01', '2026-12-31') RETURNING id INTO v_fy_b;
  INSERT INTO public.fiscal_periods (company_id, fiscal_year_id, period_number, period_code, period_name, quarter_number, start_date, end_date)
  VALUES (v_comp_b, v_fy_b, 1, '2026-P01', 'Jan 2026', 1, '2026-01-01', '2026-01-31') RETURNING id INTO v_p1_b;
  INSERT INTO public.chart_of_accounts (company_id, account_code, account_name, account_type, normal_balance)
  VALUES (v_comp_b, '6100', 'OPEX B', 'OPEX', 'DEBIT') RETURNING id INTO v_coa_b;

  -- Create Budget Version & 2 Dept Lines in Company A
  SELECT id INTO v_scen_a FROM public.budget_scenarios WHERE company_id = v_comp_a AND scenario_code = 'BASE';
  v_bv_a := public.create_budget_version(v_comp_a, v_fy_a, v_scen_a, 'BV-TEST-1', 'Test Budget 1', 'ANNUAL', 'IDR', NULL);

  INSERT INTO public.budget_lines (company_id, budget_version_id, fiscal_period_id, account_id, department_id, currency_code, fx_rate, amount_txn, amount_base, created_by)
  VALUES
    (v_comp_a, v_bv_a, v_p1_a, v_coa_a, v_dept_x, 'IDR', 1, 500000000, 500000000, '11111111-1111-1111-1111-111111111111'),
    (v_comp_a, v_bv_a, v_p1_a, v_coa_a, v_dept_y, 'IDR', 1, 300000000, 300000000, '11111111-1111-1111-1111-111111111111');

  -- ---------------------------------------------------------------------------
  -- TEST 2: Cross-Company Foreign Key Prevention
  -- ---------------------------------------------------------------------------
  BEGIN
    INSERT INTO public.budget_lines (company_id, budget_version_id, fiscal_period_id, account_id, currency_code, fx_rate, amount_txn, amount_base, created_by)
    VALUES (v_comp_a, v_bv_a, v_p1_a, v_coa_b, 'IDR', 1, 1000, 1000, '11111111-1111-1111-1111-111111111111');
    RAISE EXCEPTION 'TEST 2 FAILED: Cross-company FK insert should have failed!';
  EXCEPTION WHEN foreign_key_violation THEN
    RAISE NOTICE 'TEST 2 PASSED: Cross-company FK rejected via composite key.';
  END;

  -- ---------------------------------------------------------------------------
  -- TEST 3: SoD Violation & Optimistic Concurrency Control (OCC)
  -- ---------------------------------------------------------------------------
  PERFORM public.submit_budget(v_comp_a, v_bv_a, 1);

  -- Owner A was submitter -> self-approval must fail SoD!
  BEGIN
    PERFORM public.approve_budget(v_comp_a, v_bv_a, 2, 'Self approve attempt');
    RAISE EXCEPTION 'TEST 3a FAILED: Submitter self-approval should have been blocked!';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'TEST 3a PASSED: SoD blocked submitter from approving own budget.';
  END;

  -- Switch to Controller A (different user), test stale row_version (OCC)
  PERFORM set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', TRUE);
  PERFORM set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', TRUE);

  BEGIN
    PERFORM public.approve_budget(v_comp_a, v_bv_a, 999, 'Stale version');
    RAISE EXCEPTION 'TEST 3b FAILED: Stale row_version should have raised serialization failure!';
  EXCEPTION WHEN serialization_failure THEN
    RAISE NOTICE 'TEST 3b PASSED: OCC blocked concurrent stale approval.';
  END;

  -- Valid approval with matching row_version = 2
  PERFORM public.approve_budget(v_comp_a, v_bv_a, 2, 'Controller approved');

  -- Switch back to Owner A to Publish -> Published lines must become immutable!
  PERFORM set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', TRUE);
  PERFORM set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', TRUE);
  PERFORM public.publish_budget(v_comp_a, v_bv_a, 3);

  BEGIN
    UPDATE public.budget_lines SET amount_base = 999999999 WHERE budget_version_id = v_bv_a;
    RAISE EXCEPTION 'TEST 4 FAILED: Direct update on PUBLISHED budget_lines should be blocked!';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'TEST 4 PASSED: Published budget_lines protected against silent mutation.';
  END;

  -- ---------------------------------------------------------------------------
  -- TEST 5: Audit Log Immutability
  -- ---------------------------------------------------------------------------
  BEGIN
    DELETE FROM public.audit_logs WHERE company_id = v_comp_a;
    RAISE EXCEPTION 'TEST 5 FAILED: audit_logs DELETE should be blocked!';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'TEST 5 PASSED: audit_logs DELETE blocked.';
  END;

  -- ---------------------------------------------------------------------------
  -- TEST 6: End-to-End RLS Isolation under `authenticated` Role
  -- ---------------------------------------------------------------------------
  SET LOCAL ROLE authenticated;

  -- 6a. DeptHead A (scoped strictly to Dept X) sees ONLY 1 budget line (Dept X), NOT Dept Y
  PERFORM set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-4444-444444444444","role":"authenticated"}', TRUE);
  PERFORM set_config('request.jwt.claim.sub', '44444444-4444-4444-4444-444444444444', TRUE);
  SELECT COUNT(*) INTO v_count FROM public.budget_lines WHERE company_id = v_comp_a;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'TEST 6a FAILED: DeptHead A expected 1 scoped budget line, saw %', v_count;
  END IF;

  -- 6b. ReadOnly B (Company B) sees 0 rows in Company A
  PERFORM set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}', TRUE);
  PERFORM set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', TRUE);
  SELECT COUNT(*) INTO v_count FROM public.budget_lines WHERE company_id = v_comp_a;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'TEST 6b FAILED: Cross-tenant leak! ReadOnly B saw % rows of Company A', v_count;
  END IF;

  -- 6c. ReadOnly B cannot insert into Company B
  BEGIN
    INSERT INTO public.budget_scenarios (company_id, scenario_code, scenario_name, scenario_type)
    VALUES ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'HACK', 'Unauthorized', 'CUSTOM');
    RAISE EXCEPTION 'TEST 6c FAILED: READ_ONLY role was able to insert budget_scenarios!';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'TEST 6 PASSED: Tenant isolation, department scope filtering, and READ_ONLY write denial verified.';
  END;

  RESET ROLE;

  -- ---------------------------------------------------------------------------
  -- TEST 7: Revoked Membership Immediate Lockout
  -- ---------------------------------------------------------------------------
  UPDATE public.company_members
  SET status = 'REVOKED'::public.membership_status, revoked_at = now()
  WHERE id = v_m_dept;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-4444-444444444444","role":"authenticated"}', TRUE);
  PERFORM set_config('request.jwt.claim.sub', '44444444-4444-4444-4444-444444444444', TRUE);
  SELECT COUNT(*) INTO v_count FROM public.budget_lines WHERE company_id = v_comp_a;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'TEST 7 FAILED: Revoked user still sees % budget lines!', v_count;
  END IF;
  RESET ROLE;

  RAISE NOTICE 'TEST 7 PASSED: Revoked member loses all company access immediately.';

  -- ---------------------------------------------------------------------------
  -- TEST 8: Consolidation Elimination RLS & Duplicate Elimination Prevention
  -- ---------------------------------------------------------------------------
  INSERT INTO public.consolidation_groups (id, group_code, group_name, reporting_currency)
  VALUES ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'GRP-TEST-01', 'Test Group 01', 'IDR');
  INSERT INTO public.consolidation_group_members (consolidation_group_id, company_id, ownership_pct, consolidation_method)
  VALUES
    ('cccccccc-cccc-cccc-cccc-cccccccccccc', v_comp_a, 100.0000, 'FULL'),
    ('cccccccc-cccc-cccc-cccc-cccccccccccc', v_comp_b, 100.0000, 'FULL');

  PERFORM set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', TRUE);
  PERFORM set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', TRUE);

  INSERT INTO public.consolidation_elimination_entries (
    consolidation_group_id, reporting_period, seller_company_id, buyer_company_id,
    intercompany_account_code, reference_tx_id, category, transaction_currency,
    transaction_amount, reporting_currency, exchange_rate_used, reporting_amount,
    status, created_by
  ) VALUES (
    'cccccccc-cccc-cccc-cccc-cccccccccccc', '2026-01', v_comp_a, v_comp_b,
    '4900-IC', 'IC-REF-001', 'REVENUE_COGS', 'IDR',
    100000000, 'IDR', 1, 100000000,
    'IDENTIFIED', '11111111-1111-1111-1111-111111111111'
  );

  BEGIN
    INSERT INTO public.consolidation_elimination_entries (
      consolidation_group_id, reporting_period, seller_company_id, buyer_company_id,
      intercompany_account_code, reference_tx_id, category, transaction_currency,
      transaction_amount, reporting_currency, exchange_rate_used, reporting_amount,
      status, created_by
    ) VALUES (
      'cccccccc-cccc-cccc-cccc-cccccccccccc', '2026-01', v_comp_a, v_comp_b,
      '4900-IC', 'IC-REF-001', 'REVENUE_COGS', 'IDR',
      100000000, 'IDR', 1, 100000000,
      'IDENTIFIED', '11111111-1111-1111-1111-111111111111'
    );
    RAISE EXCEPTION 'TEST 8a FAILED: Duplicate active elimination entry should be blocked!';
  EXCEPTION WHEN unique_violation THEN
    RAISE NOTICE 'TEST 8a PASSED: Duplicate active elimination rejected.';
  END;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}', TRUE);
  PERFORM set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', TRUE);
  BEGIN
    INSERT INTO public.consolidation_elimination_entries (
      consolidation_group_id, reporting_period, seller_company_id, buyer_company_id,
      intercompany_account_code, reference_tx_id, category, transaction_currency,
      transaction_amount, reporting_currency, exchange_rate_used, reporting_amount,
      status, created_by
    ) VALUES (
      'cccccccc-cccc-cccc-cccc-cccccccccccc', '2026-01', v_comp_a, v_comp_b,
      '4900-IC', 'IC-REF-UNAUTH', 'REVENUE_COGS', 'IDR',
      50000000, 'IDR', 1, 50000000,
      'IDENTIFIED', '33333333-3333-3333-3333-333333333333'
    );
    RAISE EXCEPTION 'TEST 8b FAILED: READ_ONLY member should not write consolidation eliminations!';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'TEST 8b PASSED: READ_ONLY member blocked from writing consolidation eliminations.';
  END;
  RESET ROLE;
END $$;

ROLLBACK;
