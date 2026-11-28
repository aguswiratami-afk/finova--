-- =============================================================================
-- Seed 0003: Development & QA Sample Dataset (Fictional Multi-Company Group)
-- Security  : NEVER hardcodes assumed auth.users UUIDs. Resolves test user IDs
--             dynamically by email from auth.users (create via Supabase Auth).
-- Idempotent: Safe to execute multiple times without duplicating records.
-- =============================================================================

DO $$
DECLARE
  v_group_id UUID;
  v_consol_id UUID;
  v_comp1_id UUID;
  v_comp2_id UUID;
  v_tpl_mfg UUID;
  v_ver_mfg UUID;
  v_tpl_ret UUID;
  v_ver_ret UUID;

  -- Org IDs Comp 1
  v_le1_id UUID;
  v_loc1_id UUID;
  v_br1_id UUID;
  v_br2_id UUID;
  v_bu1_id UUID;
  v_div1_id UUID;
  v_dept_ops UUID;
  v_dept_fin UUID;
  v_dept_it UUID;
  v_cc_prod UUID;
  v_cc_it UUID;
  v_proj_erp UUID;

  -- Org IDs Comp 2
  v_br_ret1 UUID;
  v_dept_store UUID;
  v_cc_store UUID;

  -- Fiscal & CoA IDs Comp 1
  v_fy1_id UUID;
  v_p01_id UUID;
  v_p06_id UUID;
  v_p07_id UUID;
  v_coa_rev UUID;
  v_coa_cogs UUID;
  v_coa_opex_hr UUID;
  v_coa_opex_it UUID;
  v_coa_capex UUID;

  -- Fiscal & CoA IDs Comp 2
  v_fy2_id UUID;
  v_c2_p01_id UUID;
  v_c2_coa_rev UUID;

  -- Auth users resolved dynamically (NULL if Supabase Auth users not yet created)
  v_user_cfo UUID;
  v_user_ctrl UUID;
  v_user_dept UUID;
  v_user_ro UUID;

  -- Role IDs
  v_role_owner UUID;
  v_role_cfo UUID;
  v_role_ctrl UUID;
  v_role_dept UUID;
  v_role_ro UUID;

  -- Transactional sample IDs
  v_m_id UUID;
  v_scen_base_b UUID;
  v_bv1_id UUID;
  v_bv2_id UUID;
  v_src_manual UUID;
  v_tx1_id UUID;
  v_tx1_line_id UUID;
  v_cmt1_id UUID;
  v_cmt1_line_id UUID;
  v_fv_id UUID;
  v_scen_base UUID;
  v_scen_pess UUID;
  v_fr_base UUID;
  v_fr_pess UUID;
  v_i INT;
BEGIN
  -- 1. Organization & Consolidation Group
  INSERT INTO public.organization_groups (group_code, group_name, reporting_currency)
  VALUES ('GRP-NUSANTARA', 'PT Nusantara Holding Grup (DEMO)', 'IDR')
  ON CONFLICT (group_code) DO UPDATE SET group_name = EXCLUDED.group_name
  RETURNING id INTO v_group_id;

  INSERT INTO public.consolidation_groups (organization_group_id, group_code, group_name, reporting_currency)
  VALUES (v_group_id, 'CONSOL-NUSANTARA', 'Konsolidasi Nusantara Grup (DEMO)', 'IDR')
  ON CONFLICT (group_code) DO UPDATE SET group_name = EXCLUDED.group_name
  RETURNING id INTO v_consol_id;

  -- 2. Two Fictional Companies
  INSERT INTO public.companies (group_id, company_code, company_name, legal_name, base_currency, default_locale, fiscal_start_month, brand_color_tag, status)
  VALUES (v_group_id, 'COMP-DEMO-01', 'PT Nusantara Karya Finansia (DEMO)', 'PT Nusantara Karya Finansia Tbk (Fiktif)', 'IDR', 'id', 1, '#0F2942', 'ACTIVE')
  ON CONFLICT (company_code) DO UPDATE SET company_name = EXCLUDED.company_name
  RETURNING id INTO v_comp1_id;

  INSERT INTO public.companies (group_id, company_code, company_name, legal_name, base_currency, default_locale, fiscal_start_month, brand_color_tag, status)
  VALUES (v_group_id, 'COMP-DEMO-02', 'PT Nusantara Niaga Ritel (DEMO)', 'PT Nusantara Niaga Ritel (Fiktif)', 'IDR', 'id', 1, '#1E5B70', 'ACTIVE')
  ON CONFLICT (company_code) DO UPDATE SET company_name = EXCLUDED.company_name
  RETURNING id INTO v_comp2_id;

  INSERT INTO public.company_policies (company_id) VALUES (v_comp1_id) ON CONFLICT DO NOTHING;
  INSERT INTO public.company_policies (company_id) VALUES (v_comp2_id) ON CONFLICT DO NOTHING;

  INSERT INTO public.consolidation_group_members (consolidation_group_id, company_id, ownership_pct, consolidation_method)
  VALUES
    (v_consol_id, v_comp1_id, 100.0000, 'FULL'),
    (v_consol_id, v_comp2_id, 80.0000, 'FULL')
  ON CONFLICT DO NOTHING;

  -- Pin Industry Templates
  SELECT id INTO v_tpl_mfg FROM public.industry_templates WHERE industry_code = 'IND-MFG';
  SELECT id INTO v_ver_mfg FROM public.industry_template_versions WHERE template_id = v_tpl_mfg AND is_latest = TRUE LIMIT 1;
  IF v_tpl_mfg IS NOT NULL AND v_ver_mfg IS NOT NULL THEN
    INSERT INTO public.company_industry_templates (company_id, template_id, pinned_version_id, is_primary)
    VALUES (v_comp1_id, v_tpl_mfg, v_ver_mfg, TRUE) ON CONFLICT DO NOTHING;
  END IF;

  SELECT id INTO v_tpl_ret FROM public.industry_templates WHERE industry_code = 'IND-RET';
  SELECT id INTO v_ver_ret FROM public.industry_template_versions WHERE template_id = v_tpl_ret AND is_latest = TRUE LIMIT 1;
  IF v_tpl_ret IS NOT NULL AND v_ver_ret IS NOT NULL THEN
    INSERT INTO public.company_industry_templates (company_id, template_id, pinned_version_id, is_primary)
    VALUES (v_comp2_id, v_tpl_ret, v_ver_ret, TRUE) ON CONFLICT DO NOTHING;
  END IF;

  -- 3. Org Structure for Company 1 (Manufacturing)
  INSERT INTO public.legal_entities (company_id, entity_code, entity_name) VALUES (v_comp1_id, 'LE-NKF-01', 'Entitas Induk Manufaktur') ON CONFLICT DO NOTHING;
  SELECT id INTO v_le1_id FROM public.legal_entities WHERE company_id = v_comp1_id AND entity_code = 'LE-NKF-01';

  INSERT INTO public.locations (company_id, location_code, location_name, country_code, city) VALUES (v_comp1_id, 'LOC-JKT', 'Jakarta Pusat', 'ID', 'Jakarta') ON CONFLICT DO NOTHING;
  SELECT id INTO v_loc1_id FROM public.locations WHERE company_id = v_comp1_id AND location_code = 'LOC-JKT';

  INSERT INTO public.branches (company_id, legal_entity_id, location_id, branch_code, branch_name) VALUES
    (v_comp1_id, v_le1_id, v_loc1_id, 'BR-HO', 'Kantor Pusat Jakarta'),
    (v_comp1_id, v_le1_id, v_loc1_id, 'BR-CKR', 'Pabrik Cikarang')
  ON CONFLICT DO NOTHING;
  SELECT id INTO v_br1_id FROM public.branches WHERE company_id = v_comp1_id AND branch_code = 'BR-HO';
  SELECT id INTO v_br2_id FROM public.branches WHERE company_id = v_comp1_id AND branch_code = 'BR-CKR';

  INSERT INTO public.business_units (company_id, bu_code, bu_name) VALUES (v_comp1_id, 'BU-MFG', 'Manufaktur Industri') ON CONFLICT DO NOTHING;
  SELECT id INTO v_bu1_id FROM public.business_units WHERE company_id = v_comp1_id AND bu_code = 'BU-MFG';

  INSERT INTO public.divisions (company_id, business_unit_id, division_code, division_name) VALUES (v_comp1_id, v_bu1_id, 'DIV-OPS', 'Operasi & Produksi') ON CONFLICT DO NOTHING;
  SELECT id INTO v_div1_id FROM public.divisions WHERE company_id = v_comp1_id AND division_code = 'DIV-OPS';

  INSERT INTO public.departments (company_id, division_id, dept_code, dept_name) VALUES
    (v_comp1_id, v_div1_id, 'DEPT-OPS', 'Produksi & Pabrik'),
    (v_comp1_id, v_div1_id, 'DEPT-FIN', 'Keuangan & Akuntansi'),
    (v_comp1_id, v_div1_id, 'DEPT-IT', 'Teknologi Informasi')
  ON CONFLICT DO NOTHING;
  SELECT id INTO v_dept_ops FROM public.departments WHERE company_id = v_comp1_id AND dept_code = 'DEPT-OPS';
  SELECT id INTO v_dept_fin FROM public.departments WHERE company_id = v_comp1_id AND dept_code = 'DEPT-FIN';
  SELECT id INTO v_dept_it FROM public.departments WHERE company_id = v_comp1_id AND dept_code = 'DEPT-IT';

  INSERT INTO public.cost_centers (company_id, department_id, cc_code, cc_name) VALUES
    (v_comp1_id, v_dept_ops, 'CC-PROD-01', 'Lini Produksi Utama'),
    (v_comp1_id, v_dept_it, 'CC-IT-01', 'Infrastruktur & Cloud')
  ON CONFLICT DO NOTHING;
  SELECT id INTO v_cc_prod FROM public.cost_centers WHERE company_id = v_comp1_id AND cc_code = 'CC-PROD-01';
  SELECT id INTO v_cc_it FROM public.cost_centers WHERE company_id = v_comp1_id AND cc_code = 'CC-IT-01';

  INSERT INTO public.profit_centers (company_id, branch_id, business_unit_id, pc_code, pc_name)
  VALUES (v_comp1_id, v_br2_id, v_bu1_id, 'PC-MFG-01', 'Profit Center Pabrik Cikarang')
  ON CONFLICT DO NOTHING;

  INSERT INTO public.projects (company_id, project_code, project_name, project_type, status)
  VALUES (v_comp1_id, 'PRJ-AUTO-26', 'Otomasi Lini Produksi 2026', 'CAPEX', 'ACTIVE')
  ON CONFLICT DO NOTHING;
  SELECT id INTO v_proj_erp FROM public.projects WHERE company_id = v_comp1_id AND project_code = 'PRJ-AUTO-26';

  -- Org Structure for Company 2 (Retail - isolated tenant)
  INSERT INTO public.branches (company_id, branch_code, branch_name) VALUES (v_comp2_id, 'BR-RET-01', 'Gerai Flagship Surabaya') ON CONFLICT DO NOTHING;
  SELECT id INTO v_br_ret1 FROM public.branches WHERE company_id = v_comp2_id AND branch_code = 'BR-RET-01';
  INSERT INTO public.departments (company_id, dept_code, dept_name) VALUES (v_comp2_id, 'DEPT-STORE', 'Operasional Gerai Ritel') ON CONFLICT DO NOTHING;
  SELECT id INTO v_dept_store FROM public.departments WHERE company_id = v_comp2_id AND dept_code = 'DEPT-STORE';
  INSERT INTO public.cost_centers (company_id, department_id, cc_code, cc_name) VALUES (v_comp2_id, v_dept_store, 'CC-RET-SBY', 'Gerai Surabaya Tunjungan') ON CONFLICT DO NOTHING;
  SELECT id INTO v_cc_store FROM public.cost_centers WHERE company_id = v_comp2_id AND cc_code = 'CC-RET-SBY';

  -- 4. Fiscal Year & 12 Periods (FY 2026) for both companies
  INSERT INTO public.fiscal_years (company_id, year_code, year_name, start_date, end_date)
  VALUES (v_comp1_id, 'FY2026', 'Tahun Fiskal 2026', '2026-01-01', '2026-12-31')
  ON CONFLICT DO NOTHING;
  SELECT id INTO v_fy1_id FROM public.fiscal_years WHERE company_id = v_comp1_id AND year_code = 'FY2026';

  INSERT INTO public.fiscal_years (company_id, year_code, year_name, start_date, end_date)
  VALUES (v_comp2_id, 'FY2026', 'Tahun Fiskal 2026', '2026-01-01', '2026-12-31')
  ON CONFLICT DO NOTHING;
  SELECT id INTO v_fy2_id FROM public.fiscal_years WHERE company_id = v_comp2_id AND year_code = 'FY2026';

  FOR v_i IN 1..12 LOOP
    INSERT INTO public.fiscal_periods (company_id, fiscal_year_id, period_number, period_code, period_name, quarter_number, start_date, end_date, status)
    VALUES (
      v_comp1_id, v_fy1_id, v_i,
      '2026-P' || lpad(v_i::TEXT, 2, '0'),
      to_char(make_date(2026, v_i, 1), 'Mon YYYY'),
      ((v_i - 1) / 3) + 1,
      make_date(2026, v_i, 1),
      (make_date(2026, v_i, 1) + INTERVAL '1 month - 1 day')::DATE,
      CASE WHEN v_i <= 6 THEN 'SOFT_CLOSED'::public.fiscal_period_status ELSE 'OPEN'::public.fiscal_period_status END
    )
    ON CONFLICT DO NOTHING;

    INSERT INTO public.fiscal_periods (company_id, fiscal_year_id, period_number, period_code, period_name, quarter_number, start_date, end_date, status)
    VALUES (
      v_comp2_id, v_fy2_id, v_i,
      '2026-P' || lpad(v_i::TEXT, 2, '0'),
      to_char(make_date(2026, v_i, 1), 'Mon YYYY'),
      ((v_i - 1) / 3) + 1,
      make_date(2026, v_i, 1),
      (make_date(2026, v_i, 1) + INTERVAL '1 month - 1 day')::DATE,
      'OPEN'::public.fiscal_period_status
    )
    ON CONFLICT DO NOTHING;
  END LOOP;

  SELECT id INTO v_p01_id FROM public.fiscal_periods WHERE company_id = v_comp1_id AND fiscal_year_id = v_fy1_id AND period_number = 1;
  SELECT id INTO v_p06_id FROM public.fiscal_periods WHERE company_id = v_comp1_id AND fiscal_year_id = v_fy1_id AND period_number = 6;
  SELECT id INTO v_p07_id FROM public.fiscal_periods WHERE company_id = v_comp1_id AND fiscal_year_id = v_fy1_id AND period_number = 7;
  SELECT id INTO v_c2_p01_id FROM public.fiscal_periods WHERE company_id = v_comp2_id AND fiscal_year_id = v_fy2_id AND period_number = 1;

  -- Exchange Rates
  INSERT INTO public.exchange_rates (company_id, from_currency, to_currency, rate_type, rate_date, fiscal_period_id, rate_value, source_name)
  VALUES (v_comp1_id, 'USD', 'IDR', 'BUDGET_RATE', '2026-01-01', v_p01_id, 15800.00000000, 'BI JISDOR')
  ON CONFLICT DO NOTHING;

  -- 5. Management Chart of Accounts & Canonical Mappings (Comp 1 + Comp 2)
  INSERT INTO public.chart_of_accounts (company_id, account_code, account_name, account_type, normal_balance, financial_nature, cost_behavior, is_payroll_sensitive) VALUES
    (v_comp1_id, '4100', 'Pendapatan Penjualan Produk Manufaktur', 'REVENUE', 'CREDIT', 'OPERATING', 'VARIABLE', FALSE),
    (v_comp1_id, '5100', 'Beban Pokok Produksi (COGS)', 'COGS', 'DEBIT', 'OPERATING', 'VARIABLE', FALSE),
    (v_comp1_id, '6100', 'Beban Gaji & Tunjangan Operasional', 'OPEX', 'DEBIT', 'OPERATING', 'FIXED', TRUE),
    (v_comp1_id, '6200', 'Beban Sistem IT & Lisensi Cloud', 'OPEX', 'DEBIT', 'OPERATING', 'SEMI_VARIABLE', FALSE),
    (v_comp1_id, '1500', 'Belanja Modal Mesin & Otomasi (CAPEX)', 'CAPEX', 'DEBIT', 'INVESTING', 'NON_APPLICABLE', FALSE)
  ON CONFLICT DO NOTHING;

  SELECT id INTO v_coa_rev FROM public.chart_of_accounts WHERE company_id = v_comp1_id AND account_code = '4100';
  SELECT id INTO v_coa_cogs FROM public.chart_of_accounts WHERE company_id = v_comp1_id AND account_code = '5100';
  SELECT id INTO v_coa_opex_hr FROM public.chart_of_accounts WHERE company_id = v_comp1_id AND account_code = '6100';
  SELECT id INTO v_coa_opex_it FROM public.chart_of_accounts WHERE company_id = v_comp1_id AND account_code = '6200';
  SELECT id INTO v_coa_capex FROM public.chart_of_accounts WHERE company_id = v_comp1_id AND account_code = '1500';

  INSERT INTO public.financial_mapping_rules (company_id, company_account_id, canonical_line_code, source_system) VALUES
    (v_comp1_id, v_coa_rev, 'REV_OPERATING', NULL),
    (v_comp1_id, v_coa_cogs, 'COGS_MATERIAL', NULL),
    (v_comp1_id, v_coa_opex_hr, 'OPEX_PERSONNEL', NULL),
    (v_comp1_id, v_coa_opex_it, 'OPEX_IT_TECH', NULL),
    (v_comp1_id, v_coa_capex, 'CAPEX_ASSET', NULL)
  ON CONFLICT DO NOTHING;

  INSERT INTO public.chart_of_accounts (company_id, account_code, account_name, account_type, normal_balance)
  VALUES (v_comp2_id, '4100', 'Pendapatan Penjualan Ritel', 'REVENUE', 'CREDIT')
  ON CONFLICT DO NOTHING;
  SELECT id INTO v_c2_coa_rev FROM public.chart_of_accounts WHERE company_id = v_comp2_id AND account_code = '4100';

  -- Default Scenarios & Sources
  INSERT INTO public.budget_scenarios (company_id, scenario_code, scenario_name, scenario_type, is_default)
  VALUES (v_comp1_id, 'BASE', 'Base Budget', 'BASE', TRUE) ON CONFLICT DO NOTHING;
  SELECT id INTO v_scen_base_b FROM public.budget_scenarios WHERE company_id = v_comp1_id AND scenario_code = 'BASE';

  INSERT INTO public.transaction_sources (company_id, source_code, source_name, source_type)
  VALUES (v_comp1_id, 'MANUAL', 'Manual Entry', 'MANUAL') ON CONFLICT DO NOTHING;
  SELECT id INTO v_src_manual FROM public.transaction_sources WHERE company_id = v_comp1_id AND source_code = 'MANUAL';

  INSERT INTO public.commitment_sources (company_id, source_code, source_name)
  VALUES (v_comp1_id, 'PROCUREMENT', 'Procurement PO/PR') ON CONFLICT DO NOTHING;

  INSERT INTO public.scenario_definitions (company_id, scenario_code, scenario_name, scenario_type) VALUES
    (v_comp1_id, 'BASE', 'Base Case 2026', 'BASE'),
    (v_comp1_id, 'PESSIMISTIC', 'Pessimistic Stress Case', 'PESSIMISTIC')
  ON CONFLICT DO NOTHING;
  SELECT id INTO v_scen_base FROM public.scenario_definitions WHERE company_id = v_comp1_id AND scenario_code = 'BASE';
  SELECT id INTO v_scen_pess FROM public.scenario_definitions WHERE company_id = v_comp1_id AND scenario_code = 'PESSIMISTIC';

  INSERT INTO public.forecast_drivers (company_id, driver_code, driver_name, unit_label, default_method)
  VALUES (v_comp1_id, 'UNITS_PRODUCED', 'Volume Produksi Pabrik', 'UNIT', 'DRIVER_BASED')
  ON CONFLICT DO NOTHING;

  -- 6. Resolve Test Users Dynamically from auth.users (NEVER assume hardcoded UUIDs!)
  SELECT id INTO v_user_cfo FROM auth.users WHERE email = 'cfo.demo@finova.local' LIMIT 1;
  SELECT id INTO v_user_ctrl FROM auth.users WHERE email = 'controller.demo@finova.local' LIMIT 1;
  SELECT id INTO v_user_dept FROM auth.users WHERE email = 'depthead.demo@finova.local' LIMIT 1;
  SELECT id INTO v_user_ro FROM auth.users WHERE email = 'readonly.demo@finova.local' LIMIT 1;

  -- Fallback if developer created only 1 initial auth user in Supabase Studio
  IF v_user_cfo IS NULL THEN
    SELECT id INTO v_user_cfo FROM auth.users ORDER BY created_at ASC LIMIT 1;
  END IF;

  IF v_user_cfo IS NULL THEN
    RAISE NOTICE 'No users found in auth.users. Structural sample data seeded; create test users via Supabase Auth (e.g., cfo.demo@finova.local) and re-run 0003_development_sample.sql to seed transactional budgets/actuals/commitments.';
    RETURN;
  END IF;

  v_user_ctrl := COALESCE(v_user_ctrl, v_user_cfo);
  v_user_dept := COALESCE(v_user_dept, v_user_cfo);
  v_user_ro   := COALESCE(v_user_ro, v_user_cfo);

  -- Ensure profiles exist
  INSERT INTO public.profiles (id, email, full_name)
  SELECT u.id, COALESCE(u.email, 'demo@finova.local'), COALESCE(u.raw_user_meta_data->>'full_name', split_part(COALESCE(u.email, 'demo'), '@', 1))
  FROM auth.users u
  WHERE u.id IN (v_user_cfo, v_user_ctrl, v_user_dept, v_user_ro)
  ON CONFLICT (id) DO NOTHING;

  SELECT id INTO v_role_owner FROM public.roles WHERE company_id IS NULL AND role_code = 'COMPANY_OWNER';
  SELECT id INTO v_role_cfo FROM public.roles WHERE company_id IS NULL AND role_code = 'CFO';
  SELECT id INTO v_role_ctrl FROM public.roles WHERE company_id IS NULL AND role_code = 'FINANCIAL_CONTROLLER';
  SELECT id INTO v_role_dept FROM public.roles WHERE company_id IS NULL AND role_code = 'DEPARTMENT_HEAD';
  SELECT id INTO v_role_ro FROM public.roles WHERE company_id IS NULL AND role_code = 'READ_ONLY';

  -- Assign Company 1 Memberships & Scopes
  INSERT INTO public.company_members (company_id, user_id, status, invited_by, joined_at)
  VALUES (v_comp1_id, v_user_cfo, 'ACTIVE', v_user_cfo, now())
  ON CONFLICT (company_id, user_id) DO NOTHING;
  SELECT id INTO v_m_id FROM public.company_members WHERE company_id = v_comp1_id AND user_id = v_user_cfo;

  INSERT INTO public.member_role_assignments (company_id, member_id, role_id, assigned_by)
  VALUES (v_comp1_id, v_m_id, v_role_owner, v_user_cfo), (v_comp1_id, v_m_id, v_role_cfo, v_user_cfo)
  ON CONFLICT DO NOTHING;
  INSERT INTO public.member_scopes (company_id, member_id, scope_type, scope_entity_id)
  SELECT v_comp1_id, v_m_id, 'COMPANY'::public.scope_type, NULL
  WHERE NOT EXISTS (SELECT 1 FROM public.member_scopes WHERE company_id = v_comp1_id AND member_id = v_m_id);

  -- 7. Sample Budget Version & Lines (Golden Dataset Numbers: in IDR)
  INSERT INTO public.budget_versions (
    company_id, fiscal_year_id, budget_scenario_id, version_code, version_name,
    version_number, version_type, status, is_active_baseline, currency_code,
    submitted_by, submitted_at, approved_by, approved_at, published_at, created_by
  )
  VALUES (
    v_comp1_id, v_fy1_id, v_scen_base_b, 'BV-2026-V1', 'Annual Budget FY 2026 (Baseline)',
    1, 'ANNUAL', 'PUBLISHED', TRUE, 'IDR',
    v_user_ctrl, now(), v_user_cfo, now(), now(), v_user_ctrl
  )
  ON CONFLICT DO NOTHING;
  SELECT id INTO v_bv1_id FROM public.budget_versions WHERE company_id = v_comp1_id AND fiscal_year_id = v_fy1_id AND version_code = 'BV-2026-V1';

  -- Seed sample lines for P01 & P07 (only if not yet populated)
  IF v_bv1_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.budget_lines WHERE budget_version_id = v_bv1_id) THEN
    -- Bypass lock trigger safely for initial baseline seed via transaction local setting
    PERFORM set_config('app.finova_rpc_context', 'BUDGET_TRANSFER', TRUE);
    INSERT INTO public.budget_lines (
      company_id, budget_version_id, fiscal_period_id, account_id, budget_category,
      branch_id, department_id, cost_center_id, currency_code, fx_rate,
      amount_txn, amount_base, assumption_note, created_by
    ) VALUES
      (v_comp1_id, v_bv1_id, v_p01_id, v_coa_rev, 'REVENUE', v_br2_id, v_dept_ops, v_cc_prod, 'IDR', 1, 2000000000, 2000000000, 'P01 Target Penjualan Manufaktur', v_user_ctrl),
      (v_comp1_id, v_bv1_id, v_p01_id, v_coa_cogs, 'COGS', v_br2_id, v_dept_ops, v_cc_prod, 'IDR', 1, 1200000000, 1200000000, 'P01 Target COGS 60%', v_user_ctrl),
      (v_comp1_id, v_bv1_id, v_p01_id, v_coa_opex_it, 'OPEX', v_br1_id, v_dept_it, v_cc_it, 'IDR', 1, 150000000, 150000000, 'P01 Anggaran Cloud & IT', v_user_ctrl),
      (v_comp1_id, v_bv1_id, v_p07_id, v_coa_opex_it, 'OPEX', v_br1_id, v_dept_it, v_cc_it, 'IDR', 1, 200000000, 200000000, 'P07 Renewal Lisensi & Infrastruktur', v_user_ctrl);
    PERFORM set_config('app.finova_rpc_context', '', TRUE);
  END IF;

  -- Working Draft V2
  INSERT INTO public.budget_versions (
    company_id, fiscal_year_id, budget_scenario_id, parent_version_id,
    version_code, version_name, version_number, version_type, status,
    is_active_baseline, currency_code, created_by
  )
  VALUES (
    v_comp1_id, v_fy1_id, v_scen_base_b, v_bv1_id,
    'BV-2026-V2-DRAFT', 'Working Reforecast Draft Q3', 2, 'REFORECAST', 'DRAFT',
    FALSE, 'IDR', v_user_ctrl
  )
  ON CONFLICT DO NOTHING;

  -- 8. Sample Actual Transaction (P01) + Commitment & Partial Consumption Link (CMT-001)
  IF NOT EXISTS (SELECT 1 FROM public.transactions WHERE company_id = v_comp1_id AND document_number = 'ACT-2026-0001') THEN
    INSERT INTO public.transactions (
      company_id, source_id, fiscal_period_id, document_number, external_ref,
      transaction_date, posting_date, currency_code, fx_rate, description,
      status, reconciliation_status, created_by
    )
    VALUES (
      v_comp1_id, v_src_manual, v_p01_id, 'ACT-2026-0001', 'ERP-INV-202601-01',
      '2026-01-20', '2026-01-20', 'IDR', 1, 'Realisasi Invoice Cloud Termin 1 (CMT-001)',
      'RECONCILED', 'RECONCILED', v_user_ctrl
    )
    RETURNING id INTO v_tx1_id;

    INSERT INTO public.transaction_lines (
      company_id, transaction_id, line_no, account_id, branch_id,
      department_id, cost_center_id, amount_txn, amount_base, line_description
    )
    VALUES (
      v_comp1_id, v_tx1_id, 1, v_coa_opex_it, v_br1_id,
      v_dept_it, v_cc_it, 40000000, 40000000, 'Tagihan Cloud Januari 2026'
    )
    RETURNING id INTO v_tx1_line_id;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.commitments WHERE company_id = v_comp1_id AND doc_number = 'PO-2026-001') THEN
    INSERT INTO public.commitments (
      company_id, doc_type, doc_number, vendor_name, commitment_date,
      currency_code, fx_rate, approved_amount_base, status, created_by
    )
    VALUES (
      v_comp1_id, 'PO', 'PO-2026-001', 'PT Cloud Nusantara Prima', '2026-01-05',
      'IDR', 1, 100000000, 'APPROVED', v_user_dept
    )
    RETURNING id INTO v_cmt1_id;

    INSERT INTO public.commitment_lines (
      company_id, commitment_id, line_no, fiscal_period_id, account_id,
      branch_id, department_id, cost_center_id, approved_amount_base, description
    )
    VALUES (
      v_comp1_id, v_cmt1_id, 1, v_p01_id, v_coa_opex_it,
      v_br1_id, v_dept_it, v_cc_it, 100000000, 'Kontrak Tahunan Layanan Cloud Tier-1'
    )
    RETURNING id INTO v_cmt1_line_id;

    IF v_tx1_line_id IS NOT NULL THEN
      INSERT INTO public.commitment_actual_links (company_id, commitment_line_id, transaction_line_id, consumed_amount_base, linked_by)
      VALUES (v_comp1_id, v_cmt1_line_id, v_tx1_line_id, 40000000, v_user_ctrl)
      ON CONFLICT DO NOTHING;
    END IF;
  END IF;

  -- 9. Sample Forecast Version & Scenario Runs (Base vs Pessimistic)
  INSERT INTO public.forecast_versions (company_id, fiscal_year_id, version_code, version_name, horizon_months, status, created_by)
  VALUES (v_comp1_id, v_fy1_id, 'RF-2026-M06', 'Rolling Forecast Cutoff Juni 2026', 12, 'PUBLISHED', v_user_cfo)
  ON CONFLICT DO NOTHING;
  SELECT id INTO v_fv_id FROM public.forecast_versions WHERE company_id = v_comp1_id AND version_code = 'RF-2026-M06';

  IF v_fv_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.forecast_runs WHERE company_id = v_comp1_id AND forecast_version_id = v_fv_id) THEN
    INSERT INTO public.forecast_runs (company_id, forecast_version_id, scenario_id, actual_cutoff_period_id, source_budget_version_id, formula_version, is_locked_snapshot, executed_by)
    VALUES (v_comp1_id, v_fv_id, v_scen_base, v_p06_id, v_bv1_id, 'v1.0', TRUE, v_user_cfo)
    RETURNING id INTO v_fr_base;

    INSERT INTO public.scenario_results (company_id, forecast_run_id, scenario_id, revenue_total, cogs_total, gross_profit, opex_total, ebitda_total, net_income_total, closing_cash_projected, currency_code)
    VALUES (v_comp1_id, v_fr_base, v_scen_base, 24000000000, 14400000000, 9600000000, 7200000000, 2400000000, 1450000000, 5200000000, 'IDR');

    INSERT INTO public.forecast_runs (company_id, forecast_version_id, scenario_id, actual_cutoff_period_id, source_budget_version_id, formula_version, is_locked_snapshot, executed_by)
    VALUES (v_comp1_id, v_fv_id, v_scen_pess, v_p06_id, v_bv1_id, 'v1.0', TRUE, v_user_cfo)
    RETURNING id INTO v_fr_pess;

    INSERT INTO public.scenario_results (company_id, forecast_run_id, scenario_id, revenue_total, cogs_total, gross_profit, opex_total, ebitda_total, net_income_total, closing_cash_projected, currency_code)
    VALUES (v_comp1_id, v_fr_pess, v_scen_pess, 21985000000, 13416000000, 8569000000, 7200000000, 1369000000, 680000000, 3950000000, 'IDR');
  END IF;
END $$;
