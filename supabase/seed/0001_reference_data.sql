-- =============================================================================
-- Seed 0001: Global Reference Data, RBAC Roles & Permissions, Formulas & Macro
-- Idempotency: Safe to re-run repeatedly via ON CONFLICT DO UPDATE / DO NOTHING.
-- =============================================================================

-- 1. Currencies (Honors varying decimal_digits; e.g., IDR=0, JPY=0, USD=2)
INSERT INTO public.currencies (currency_code, currency_name, symbol, decimal_digits, is_active) VALUES
  ('IDR', 'Indonesian Rupiah', 'Rp', 0, TRUE),
  ('USD', 'US Dollar', '$', 2, TRUE),
  ('SGD', 'Singapore Dollar', 'S$', 2, TRUE),
  ('EUR', 'Euro', '€', 2, TRUE),
  ('JPY', 'Japanese Yen', '¥', 0, TRUE),
  ('MYR', 'Malaysian Ringgit', 'RM', 2, TRUE),
  ('AUD', 'Australian Dollar', 'A$', 2, TRUE),
  ('GBP', 'British Pound', '£', 2, TRUE),
  ('CNY', 'Chinese Yuan', '¥', 2, TRUE)
ON CONFLICT (currency_code) DO UPDATE
  SET currency_name = EXCLUDED.currency_name,
      symbol = EXCLUDED.symbol,
      decimal_digits = EXCLUDED.decimal_digits;

-- 2. Countries
INSERT INTO public.countries (country_code, country_name_id, country_name_en, default_currency) VALUES
  ('ID', 'Indonesia', 'Indonesia', 'IDR'),
  ('SG', 'Singapura', 'Singapore', 'SGD'),
  ('US', 'Amerika Serikat', 'United States', 'USD'),
  ('MY', 'Malaysia', 'Malaysia', 'MYR'),
  ('JP', 'Jepang', 'Japan', 'JPY'),
  ('AU', 'Australia', 'Australia', 'AUD'),
  ('GB', 'Inggris', 'United Kingdom', 'GBP'),
  ('DE', 'Jerman', 'Germany', 'EUR'),
  ('CN', 'Tiongkok', 'China', 'CNY')
ON CONFLICT (country_code) DO NOTHING;

-- 3. Canonical FINOVA Standard Reporting Lines
INSERT INTO public.canonical_reporting_lines (line_code, line_name_id, line_name_en, statement_type, account_type, display_order, is_subtotal) VALUES
  ('REV_OPERATING', 'Pendapatan Operasional', 'Operating Revenue', 'PNL', 'REVENUE', 10, FALSE),
  ('REV_OTHER', 'Pendapatan Lain-lain', 'Other Revenue', 'PNL', 'REVENUE', 20, FALSE),
  ('COGS_MATERIAL', 'Beban Pokok - Bahan Baku & Barang', 'COGS - Materials & Goods', 'PNL', 'COGS', 30, FALSE),
  ('COGS_LABOR', 'Beban Pokok - Tenaga Kerja Langsung', 'COGS - Direct Labor', 'PNL', 'COGS', 40, FALSE),
  ('COGS_OVERHEAD', 'Beban Pokok - Overhead Produksi/Proyek', 'COGS - Production/Project Overhead', 'PNL', 'COGS', 50, FALSE),
  ('OPEX_PERSONNEL', 'Beban Operasional - SDM & Gaji', 'OPEX - Personnel & Payroll', 'PNL', 'OPEX', 60, FALSE),
  ('OPEX_SALES_MKT', 'Beban Penjualan & Pemasaran', 'OPEX - Sales & Marketing', 'PNL', 'OPEX', 70, FALSE),
  ('OPEX_GA', 'Beban Umum & Administrasi', 'OPEX - General & Administrative', 'PNL', 'OPEX', 80, FALSE),
  ('OPEX_IT_TECH', 'Beban Teknologi & Sistem', 'OPEX - IT & Technology', 'PNL', 'OPEX', 90, FALSE),
  ('DA_DEPRECIATION', 'Depresiasi & Amortisasi', 'Depreciation & Amortization', 'PNL', 'DA', 100, FALSE),
  ('FIN_INCOME', 'Pendapatan Keuangan / Bunga', 'Finance Income', 'PNL', 'FINANCE', 110, FALSE),
  ('FIN_EXPENSE', 'Beban Bunga & Keuangan', 'Finance Expense', 'PNL', 'FINANCE', 120, FALSE),
  ('TAX_INCOME', 'Beban Pajak Penghasilan', 'Income Tax Expense', 'PNL', 'TAX', 130, FALSE),
  ('CAPEX_ASSET', 'Belanja Modal (CAPEX)', 'Capital Expenditure', 'CAPEX', 'CAPEX', 200, FALSE),
  ('CF_OPERATING', 'Arus Kas Operasional', 'Operating Cash Flow', 'CASH_FLOW', 'ASSET_IND', 300, FALSE),
  ('CF_INVESTING', 'Arus Kas Investasi', 'Investing Cash Flow', 'CASH_FLOW', 'ASSET_IND', 310, FALSE),
  ('CF_FINANCING', 'Arus Kas Pendanaan', 'Financing Cash Flow', 'CASH_FLOW', 'LIAB_IND', 320, FALSE),
  ('BS_AR', 'Indikator Piutang Usaha', 'Accounts Receivable Indicator', 'BS_INDICATOR', 'ASSET_IND', 400, FALSE),
  ('BS_AP', 'Indikator Utang Usaha', 'Accounts Payable Indicator', 'BS_INDICATOR', 'LIAB_IND', 410, FALSE),
  ('BS_INVENTORY', 'Indikator Persediaan', 'Inventory Indicator', 'BS_INDICATOR', 'ASSET_IND', 420, FALSE)
ON CONFLICT (line_code) DO NOTHING;

-- 4. Global Permission Catalog
INSERT INTO public.permissions (permission_key, resource, action, description, is_platform_only) VALUES
  ('company.read', 'company', 'read', 'Read company profile and organization units', FALSE),
  ('company.update', 'company', 'update', 'Update company settings, org units, CoA, fiscal periods, workflows', FALSE),
  ('member.invite', 'member', 'invite', 'Invite new members to company', FALSE),
  ('member.manage', 'member', 'manage', 'Manage roles, scopes, and membership status', FALSE),
  ('budget.read', 'budget', 'read', 'Read budget versions and scoped budget lines', FALSE),
  ('budget.create', 'budget', 'create', 'Create new budget versions and revisions', FALSE),
  ('budget.update', 'budget', 'update', 'Edit draft/returned budget lines and allocations', FALSE),
  ('budget.submit', 'budget', 'submit', 'Submit budget versions for approval', FALSE),
  ('budget.approve', 'budget', 'approve', 'Approve, return, or reject budget versions', FALSE),
  ('budget.publish', 'budget', 'publish', 'Publish approved budget as active baseline', FALSE),
  ('budget.lock', 'budget', 'lock', 'Lock published budget baseline', FALSE),
  ('budget.transfer', 'budget', 'transfer', 'Execute intra-version budget transfers', FALSE),
  ('actual.read', 'actual', 'read', 'Read actual transactions and reconciliations', FALSE),
  ('actual.import', 'actual', 'import', 'Upload and validate actual transaction batches', FALSE),
  ('actual.adjust', 'actual', 'adjust', 'Create management adjustments or transaction reversals', FALSE),
  ('actual.reconcile', 'actual', 'reconcile', 'Reconcile actual totals and link commitments', FALSE),
  ('commitment.read', 'commitment', 'read', 'Read commitments and open balances', FALSE),
  ('commitment.create', 'commitment', 'create', 'Create PO/PR/Contract commitments', FALSE),
  ('commitment.release', 'commitment', 'release', 'Release or cancel open commitments', FALSE),
  ('forecast.read', 'forecast', 'read', 'Read rolling forecasts and scenario comparisons', FALSE),
  ('forecast.create', 'forecast', 'create', 'Run rolling forecasts and save scenarios', FALSE),
  ('report.read', 'report', 'read', 'View management P&L and BvA reports', FALSE),
  ('report.export', 'report', 'export', 'Export management reports to Excel/PDF', FALSE),
  ('intelligence.read', 'intelligence', 'read', 'Read macroeconomic news, indicators, and risk assessments', FALSE),
  ('intelligence.manage', 'intelligence', 'manage', 'Create and verify exposures, impact assessments, and mitigations', FALSE),
  ('audit.read', 'audit', 'read', 'Read immutable audit logs and security events', FALSE),
  ('payroll.detail.read', 'payroll', 'read', 'View restricted payroll-sensitive transaction lines', FALSE),
  ('platform.manage', 'platform', 'manage', 'Manage platform-level templates, settings, and admin operations', TRUE)
ON CONFLICT (permission_key) DO NOTHING;

-- 5. System Roles (17 Standard Enterprise Roles)
INSERT INTO public.roles (company_id, role_code, role_name, is_system_role, is_platform_role, description) VALUES
  (NULL, 'PLATFORM_SUPER_ADMIN', 'Platform Super Admin', TRUE, TRUE, 'Platform-level infrastructure and template administrator'),
  (NULL, 'COMPANY_OWNER', 'Company Owner', TRUE, FALSE, 'Full tenant authority including company governance and baseline publishing'),
  (NULL, 'COMPANY_ADMIN', 'Company Admin', TRUE, FALSE, 'Tenant administrator for users, org structure, and CoA configuration'),
  (NULL, 'EXECUTIVE', 'Executive / CEO', TRUE, FALSE, 'Executive read-all, scenario comparison, and final escalation approval'),
  (NULL, 'CFO', 'Chief Financial Officer', TRUE, FALSE, 'Full financial governance, approvals, publish, lock, and payroll oversight'),
  (NULL, 'FINANCE_MANAGER', 'Finance Manager', TRUE, FALSE, 'Operational finance supervision, budget review, actual reconciliation'),
  (NULL, 'FINANCIAL_CONTROLLER', 'Financial Controller', TRUE, FALSE, 'Strict financial control, adjustments, reconciliation, period close, budget lock'),
  (NULL, 'BUDGET_MANAGER', 'Budget Manager', TRUE, FALSE, 'Budget compilation, versioning, allocation, and transfers'),
  (NULL, 'DEPARTMENT_HEAD', 'Department Head', TRUE, FALSE, 'Scoped departmental budget ownership, submission, and commitment approval'),
  (NULL, 'BUDGET_OWNER', 'Budget Owner / Cost Center Owner', TRUE, FALSE, 'Scoped cost-center budgeting and commitment tracking'),
  (NULL, 'PROJECT_MANAGER', 'Project Manager', TRUE, FALSE, 'Scoped project budget planning, commitment creation, and actual tracking'),
  (NULL, 'FINANCE_STAFF', 'Finance Staff', TRUE, FALSE, 'Import actuals, prepare draft budgets, and create commitments'),
  (NULL, 'DATA_ENTRY_OPERATOR', 'Data Entry Operator', TRUE, FALSE, 'Upload/stage actual batches and draft entries without approval/publish rights'),
  (NULL, 'REVIEWER', 'Reviewer', TRUE, FALSE, 'Review budgets, macro assessments, and reconciliations'),
  (NULL, 'APPROVER', 'Approver', TRUE, FALSE, 'Dedicated workflow approver without self-entry/publish conflict'),
  (NULL, 'AUDITOR', 'Internal / External Auditor', TRUE, FALSE, 'Read-only access across financial data and full audit logs'),
  (NULL, 'READ_ONLY', 'Read Only Viewer', TRUE, FALSE, 'Read-only viewer for dashboards and management reports')
ON CONFLICT DO NOTHING;

-- 6. Role-Permission Matrix Mappings
WITH role_perm_pairs (role_code, perm_key) AS (
  VALUES
    -- Platform Super Admin
    ('PLATFORM_SUPER_ADMIN', 'platform.manage'),
    ('PLATFORM_SUPER_ADMIN', 'audit.read'),
    -- Company Owner (all tenant permissions)
    ('COMPANY_OWNER', 'company.read'), ('COMPANY_OWNER', 'company.update'),
    ('COMPANY_OWNER', 'member.invite'), ('COMPANY_OWNER', 'member.manage'),
    ('COMPANY_OWNER', 'budget.read'), ('COMPANY_OWNER', 'budget.create'), ('COMPANY_OWNER', 'budget.update'),
    ('COMPANY_OWNER', 'budget.submit'), ('COMPANY_OWNER', 'budget.approve'), ('COMPANY_OWNER', 'budget.publish'),
    ('COMPANY_OWNER', 'budget.lock'), ('COMPANY_OWNER', 'budget.transfer'),
    ('COMPANY_OWNER', 'actual.read'), ('COMPANY_OWNER', 'actual.import'), ('COMPANY_OWNER', 'actual.adjust'), ('COMPANY_OWNER', 'actual.reconcile'),
    ('COMPANY_OWNER', 'commitment.read'), ('COMPANY_OWNER', 'commitment.create'), ('COMPANY_OWNER', 'commitment.release'),
    ('COMPANY_OWNER', 'forecast.read'), ('COMPANY_OWNER', 'forecast.create'),
    ('COMPANY_OWNER', 'report.read'), ('COMPANY_OWNER', 'report.export'),
    ('COMPANY_OWNER', 'intelligence.read'), ('COMPANY_OWNER', 'intelligence.manage'),
    ('COMPANY_OWNER', 'audit.read'), ('COMPANY_OWNER', 'payroll.detail.read'),
    -- Company Admin
    ('COMPANY_ADMIN', 'company.read'), ('COMPANY_ADMIN', 'company.update'),
    ('COMPANY_ADMIN', 'member.invite'), ('COMPANY_ADMIN', 'member.manage'), ('COMPANY_ADMIN', 'audit.read'),
    -- Executive
    ('EXECUTIVE', 'company.read'), ('EXECUTIVE', 'budget.read'), ('EXECUTIVE', 'budget.approve'),
    ('EXECUTIVE', 'actual.read'), ('EXECUTIVE', 'commitment.read'), ('EXECUTIVE', 'forecast.read'),
    ('EXECUTIVE', 'report.read'), ('EXECUTIVE', 'report.export'), ('EXECUTIVE', 'intelligence.read'),
    -- CFO
    ('CFO', 'company.read'), ('CFO', 'company.update'),
    ('CFO', 'budget.read'), ('CFO', 'budget.approve'), ('CFO', 'budget.publish'), ('CFO', 'budget.lock'), ('CFO', 'budget.transfer'),
    ('CFO', 'actual.read'), ('CFO', 'actual.reconcile'), ('CFO', 'commitment.read'), ('CFO', 'commitment.release'),
    ('CFO', 'forecast.read'), ('CFO', 'forecast.create'),
    ('CFO', 'report.read'), ('CFO', 'report.export'),
    ('CFO', 'intelligence.read'), ('CFO', 'intelligence.manage'), ('CFO', 'audit.read'), ('CFO', 'payroll.detail.read'),
    -- Financial Controller
    ('FINANCIAL_CONTROLLER', 'company.read'), ('FINANCIAL_CONTROLLER', 'company.update'),
    ('FINANCIAL_CONTROLLER', 'budget.read'), ('FINANCIAL_CONTROLLER', 'budget.approve'), ('FINANCIAL_CONTROLLER', 'budget.lock'), ('FINANCIAL_CONTROLLER', 'budget.transfer'),
    ('FINANCIAL_CONTROLLER', 'actual.read'), ('FINANCIAL_CONTROLLER', 'actual.import'), ('FINANCIAL_CONTROLLER', 'actual.adjust'), ('FINANCIAL_CONTROLLER', 'actual.reconcile'),
    ('FINANCIAL_CONTROLLER', 'commitment.read'), ('FINANCIAL_CONTROLLER', 'commitment.release'),
    ('FINANCIAL_CONTROLLER', 'forecast.read'), ('FINANCIAL_CONTROLLER', 'forecast.create'),
    ('FINANCIAL_CONTROLLER', 'report.read'), ('FINANCIAL_CONTROLLER', 'report.export'),
    ('FINANCIAL_CONTROLLER', 'intelligence.read'), ('FINANCIAL_CONTROLLER', 'audit.read'), ('FINANCIAL_CONTROLLER', 'payroll.detail.read'),
    -- Finance Manager
    ('FINANCE_MANAGER', 'company.read'),
    ('FINANCE_MANAGER', 'budget.read'), ('FINANCE_MANAGER', 'budget.create'), ('FINANCE_MANAGER', 'budget.update'), ('FINANCE_MANAGER', 'budget.submit'), ('FINANCE_MANAGER', 'budget.transfer'),
    ('FINANCE_MANAGER', 'actual.read'), ('FINANCE_MANAGER', 'actual.import'), ('FINANCE_MANAGER', 'actual.reconcile'),
    ('FINANCE_MANAGER', 'commitment.read'), ('FINANCE_MANAGER', 'commitment.create'), ('FINANCE_MANAGER', 'commitment.release'),
    ('FINANCE_MANAGER', 'forecast.read'), ('FINANCE_MANAGER', 'forecast.create'),
    ('FINANCE_MANAGER', 'report.read'), ('FINANCE_MANAGER', 'report.export'), ('FINANCE_MANAGER', 'intelligence.read'),
    -- Budget Manager
    ('BUDGET_MANAGER', 'company.read'),
    ('BUDGET_MANAGER', 'budget.read'), ('BUDGET_MANAGER', 'budget.create'), ('BUDGET_MANAGER', 'budget.update'), ('BUDGET_MANAGER', 'budget.submit'), ('BUDGET_MANAGER', 'budget.transfer'),
    ('BUDGET_MANAGER', 'actual.read'), ('BUDGET_MANAGER', 'commitment.read'),
    ('BUDGET_MANAGER', 'forecast.read'), ('BUDGET_MANAGER', 'forecast.create'),
    ('BUDGET_MANAGER', 'report.read'), ('BUDGET_MANAGER', 'report.export'),
    -- Department Head / Budget Owner / Project Manager (Scoped by member_scopes)
    ('DEPARTMENT_HEAD', 'company.read'), ('DEPARTMENT_HEAD', 'budget.read'), ('DEPARTMENT_HEAD', 'budget.update'), ('DEPARTMENT_HEAD', 'budget.submit'), ('DEPARTMENT_HEAD', 'budget.approve'),
    ('DEPARTMENT_HEAD', 'actual.read'), ('DEPARTMENT_HEAD', 'commitment.read'), ('DEPARTMENT_HEAD', 'commitment.create'), ('DEPARTMENT_HEAD', 'forecast.read'), ('DEPARTMENT_HEAD', 'report.read'),
    ('BUDGET_OWNER', 'company.read'), ('BUDGET_OWNER', 'budget.read'), ('BUDGET_OWNER', 'budget.update'), ('BUDGET_OWNER', 'budget.submit'),
    ('BUDGET_OWNER', 'actual.read'), ('BUDGET_OWNER', 'commitment.read'), ('BUDGET_OWNER', 'commitment.create'), ('BUDGET_OWNER', 'report.read'),
    ('PROJECT_MANAGER', 'company.read'), ('PROJECT_MANAGER', 'budget.read'), ('PROJECT_MANAGER', 'budget.update'), ('PROJECT_MANAGER', 'budget.submit'),
    ('PROJECT_MANAGER', 'actual.read'), ('PROJECT_MANAGER', 'commitment.read'), ('PROJECT_MANAGER', 'commitment.create'), ('PROJECT_MANAGER', 'report.read'),
    -- Finance Staff & Data Entry
    ('FINANCE_STAFF', 'company.read'), ('FINANCE_STAFF', 'budget.read'), ('FINANCE_STAFF', 'budget.update'),
    ('FINANCE_STAFF', 'actual.read'), ('FINANCE_STAFF', 'actual.import'), ('FINANCE_STAFF', 'commitment.read'), ('FINANCE_STAFF', 'commitment.create'), ('FINANCE_STAFF', 'report.read'),
    ('DATA_ENTRY_OPERATOR', 'company.read'), ('DATA_ENTRY_OPERATOR', 'actual.read'), ('DATA_ENTRY_OPERATOR', 'actual.import'), ('DATA_ENTRY_OPERATOR', 'budget.read'),
    -- Reviewer & Approver
    ('REVIEWER', 'company.read'), ('REVIEWER', 'budget.read'), ('REVIEWER', 'actual.read'), ('REVIEWER', 'commitment.read'), ('REVIEWER', 'forecast.read'), ('REVIEWER', 'intelligence.read'), ('REVIEWER', 'report.read'),
    ('APPROVER', 'company.read'), ('APPROVER', 'budget.read'), ('APPROVER', 'budget.approve'), ('APPROVER', 'commitment.read'), ('APPROVER', 'report.read'),
    -- Auditor & Read Only
    ('AUDITOR', 'company.read'), ('AUDITOR', 'budget.read'), ('AUDITOR', 'actual.read'), ('AUDITOR', 'commitment.read'), ('AUDITOR', 'forecast.read'), ('AUDITOR', 'report.read'), ('AUDITOR', 'report.export'), ('AUDITOR', 'intelligence.read'), ('AUDITOR', 'audit.read'),
    ('READ_ONLY', 'company.read'), ('READ_ONLY', 'budget.read'), ('READ_ONLY', 'actual.read'), ('READ_ONLY', 'commitment.read'), ('READ_ONLY', 'forecast.read'), ('READ_ONLY', 'report.read'), ('READ_ONLY', 'intelligence.read')
)
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM role_perm_pairs rpp
JOIN public.roles r ON r.role_code = rpp.role_code AND r.company_id IS NULL
JOIN public.permissions p ON p.permission_key = rpp.perm_key
ON CONFLICT DO NOTHING;

-- 7. Standard Financial Formulas Catalog (FML-001..FML-022)
INSERT INTO public.formula_definitions (company_id, formula_code, formula_version, formula_name, business_definition, math_expression, unit) VALUES
  (NULL, 'FML-001', 'v1.0', 'Gross Profit', 'Revenue minus COGS', 'REVENUE - COGS', 'CURRENCY'),
  (NULL, 'FML-002', 'v1.0', 'Gross Margin %', 'Gross Profit divided by Revenue', '(GROSS_PROFIT / REVENUE) * 100', 'PCT'),
  (NULL, 'FML-003', 'v1.0', 'EBITDA', 'Gross Profit minus Operating Expenses (excl. D&A)', 'GROSS_PROFIT - OPEX', 'CURRENCY'),
  (NULL, 'FML-004', 'v1.0', 'EBITDA Margin %', 'EBITDA divided by Revenue', '(EBITDA / REVENUE) * 100', 'PCT'),
  (NULL, 'FML-005', 'v1.0', 'EBIT / Operating Profit', 'EBITDA minus Depreciation & Amortization', 'EBITDA - DA', 'CURRENCY'),
  (NULL, 'FML-006', 'v1.0', 'EBT', 'EBIT plus/minus net finance income/expense', 'EBIT + FIN_INCOME - FIN_EXPENSE', 'CURRENCY'),
  (NULL, 'FML-007', 'v1.0', 'Net Income', 'EBT minus income tax expense', 'EBT - TAX_INCOME', 'CURRENCY'),
  (NULL, 'FML-008', 'v1.0', 'Net Profit Margin %', 'Net Income divided by Revenue', '(NET_INCOME / REVENUE) * 100', 'PCT'),
  (NULL, 'FML-009', 'v1.0', 'Budget Variance (Expense)', 'Budget minus Actual (positive = favorable under-spend)', 'BUDGET - ACTUAL', 'CURRENCY'),
  (NULL, 'FML-010', 'v1.0', 'Budget Variance (Revenue)', 'Actual minus Budget (positive = favorable beat)', 'ACTUAL - BUDGET', 'CURRENCY'),
  (NULL, 'FML-011', 'v1.0', 'Available Budget', 'Approved Budget minus Actual minus Open Commitment', 'BUDGET - ACTUAL - OPEN_COMMITMENT', 'CURRENCY'),
  (NULL, 'FML-012', 'v1.0', 'Budget Absorption %', 'Actual + Open Commitment over Budget', '((ACTUAL + OPEN_COMMITMENT) / BUDGET) * 100', 'PCT'),
  (NULL, 'FML-013', 'v1.0', 'Open Commitment', 'Approved Commitment minus Consumed minus Released', 'GREATEST(0, APPROVED - CONSUMED - RELEASED)', 'CURRENCY'),
  (NULL, 'FML-014', 'v1.0', 'Burn Rate Monthly', 'Average monthly actual OPEX outflow over trailing N months', 'SUM(ACTUAL_OPEX_TRAILING_N) / N', 'CURRENCY'),
  (NULL, 'FML-015', 'v1.0', 'Cash Runway Months', 'Closing cash divided by monthly net cash burn', 'CLOSING_CASH / MONTHLY_NET_BURN', 'MONTHS'),
  (NULL, 'FML-016', 'v1.0', 'Forecast Accuracy MAPE %', 'Mean Absolute Percentage Error vs actuals', 'AVG(ABS((FORECAST - ACTUAL) / ACTUAL)) * 100', 'PCT'),
  (NULL, 'FML-017', 'v1.0', 'Operating Cash Flow', 'EBITDA +/- working capital delta - tax paid', 'EBITDA - DELTA_NWC - TAX_PAID', 'CURRENCY'),
  (NULL, 'FML-018', 'v1.0', 'Free Cash Flow', 'Operating Cash Flow minus CAPEX', 'OCF - CAPEX', 'CURRENCY'),
  (NULL, 'FML-019', 'v1.0', 'DSO (Days Sales Outstanding)', 'Accounts Receivable / Revenue * Period Days', '(AR / REVENUE) * PERIOD_DAYS', 'DAYS'),
  (NULL, 'FML-020', 'v1.0', 'DPO (Days Payable Outstanding)', 'Accounts Payable / COGS * Period Days', '(AP / COGS) * PERIOD_DAYS', 'DAYS'),
  (NULL, 'FML-021', 'v1.0', 'DIO (Days Inventory Outstanding)', 'Inventory / COGS * Period Days', '(INVENTORY / COGS) * PERIOD_DAYS', 'DAYS'),
  (NULL, 'FML-022', 'v1.0', 'Cash Conversion Cycle', 'DSO + DIO - DPO', 'DSO + DIO - DPO', 'DAYS')
ON CONFLICT (company_id, formula_code, formula_version) DO NOTHING;

-- 8. Global Macro News Sources & Baseline Indicators
INSERT INTO public.news_sources (company_id, source_name, source_domain, credibility_tier) VALUES
  (NULL, 'Bank Indonesia', 'bi.go.id', 'OFFICIAL'),
  (NULL, 'Badan Pusat Statistik (BPS)', 'bps.go.id', 'OFFICIAL'),
  (NULL, 'Kementerian Keuangan RI', 'kemenkeu.go.id', 'OFFICIAL'),
  (NULL, 'World Bank Data', 'worldbank.org', 'INSTITUTIONAL'),
  (NULL, 'International Monetary Fund', 'imf.org', 'INSTITUTIONAL'),
  (NULL, 'Reuters Macroeconomics', 'reuters.com', 'MEDIA')
ON CONFLICT DO NOTHING;

INSERT INTO public.economic_indicators (company_id, indicator_code, indicator_name, category, unit, country_code, frequency, official_source_name) VALUES
  (NULL, 'ID_BI_RATE', 'BI-Rate (Suku Bunga Acuan)', 'INTEREST_RATE', 'PCT', 'ID', 'MONTHLY', 'Bank Indonesia'),
  (NULL, 'ID_CPI_YOY', 'Inflasi IHK Tahunan (YoY)', 'INFLATION', 'PCT', 'ID', 'MONTHLY', 'BPS'),
  (NULL, 'FX_USD_IDR', 'Kurs Referensi JISDOR USD/IDR', 'EXCHANGE_RATE', 'IDR', 'ID', 'DAILY', 'Bank Indonesia'),
  (NULL, 'ID_GDP_YOY', 'Pertumbuhan PDB Riil (YoY)', 'GDP', 'PCT', 'ID', 'QUARTERLY', 'BPS'),
  (NULL, 'COM_BRENT', 'Minyak Mentah Brent', 'COMMODITY', 'USD/BBL', 'US', 'DAILY', 'Reuters Macroeconomics')
ON CONFLICT (company_id, indicator_code) DO NOTHING;
