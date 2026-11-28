-- =============================================================================
-- Migration: 0002_identity_and_organization.sql
-- Purpose  : Identity profiles, multi-company tenants, RBAC, membership scopes,
--            and non-destructive organization hierarchy with composite tenant keys.
-- =============================================================================

-- 1. User Profiles (1:1 with auth.users, user-owned)
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  full_name TEXT NOT NULL,
  preferred_locale CHAR(2) NOT NULL DEFAULT 'id' CHECK (preferred_locale IN ('id', 'en')),
  preferred_theme TEXT NOT NULL DEFAULT 'light' CHECK (preferred_theme IN ('light', 'dark')),
  table_density TEXT NOT NULL DEFAULT 'compact' CHECK (table_density IN ('compact', 'comfortable')),
  last_active_company_id UUID,
  is_platform_admin BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.profiles IS 'Application user profile linked to Supabase auth.users; stores UX prefs only, never passwords or authz claims.';

-- 2. Organization Groups (Holding / Consolidation Container)
CREATE TABLE public.organization_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_code TEXT NOT NULL UNIQUE,
  group_name TEXT NOT NULL,
  reporting_currency CHAR(3) NOT NULL DEFAULT 'IDR',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Companies (Primary Tenant Isolation Boundary)
CREATE TABLE public.companies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID REFERENCES public.organization_groups(id) ON DELETE SET NULL,
  company_code TEXT NOT NULL UNIQUE,
  company_name TEXT NOT NULL,
  legal_name TEXT,
  tax_id TEXT,
  base_currency CHAR(3) NOT NULL DEFAULT 'IDR',
  default_locale CHAR(2) NOT NULL DEFAULT 'id' CHECK (default_locale IN ('id', 'en')),
  fiscal_start_month SMALLINT NOT NULL DEFAULT 1 CHECK (fiscal_start_month BETWEEN 1 AND 12),
  brand_color_tag TEXT NOT NULL DEFAULT '#0F2942',
  status public.company_status NOT NULL DEFAULT 'ACTIVE',
  created_by UUID REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deactivated_at TIMESTAMPTZ
);
COMMENT ON TABLE public.companies IS 'Root tenant entity; every tenant-owned record isolates via company_id.';

-- 4. Bootstrap Idempotency Registry
CREATE TABLE public.company_bootstrap_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  company_id UUID REFERENCES public.companies(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)
);

-- 5. Company Policies & Settings (Tenant-Scoped Configuration)
CREATE TABLE public.company_policies (
  company_id UUID PRIMARY KEY REFERENCES public.companies(id) ON DELETE RESTRICT,
  overbudget_policy TEXT NOT NULL DEFAULT 'SOFT_WARNING_WITH_REASON' CHECK (overbudget_policy IN ('SOFT_WARNING_WITH_REASON', 'HARD_BLOCK')),
  overbudget_warning_threshold_pct NUMERIC(7,4) NOT NULL DEFAULT 85.0000 CHECK (overbudget_warning_threshold_pct > 0),
  variance_explanation_threshold_pct NUMERIC(7,4) NOT NULL DEFAULT 5.0000,
  variance_explanation_threshold_amt NUMERIC(18,4) NOT NULL DEFAULT 25000000.0000,
  include_pr_in_commitment BOOLEAN NOT NULL DEFAULT FALSE,
  enable_branch_accounting BOOLEAN NOT NULL DEFAULT TRUE,
  allow_unbudgeted_commitment BOOLEAN NOT NULL DEFAULT FALSE,
  payroll_detail_restricted BOOLEAN NOT NULL DEFAULT TRUE,
  require_mfa_for_approvers BOOLEAN NOT NULL DEFAULT FALSE,
  rounding_method TEXT NOT NULL DEFAULT 'HALF_UP' CHECK (rounding_method IN ('HALF_UP', 'HALF_EVEN')),
  display_currency_decimals SMALLINT NOT NULL DEFAULT 0 CHECK (display_currency_decimals BETWEEN 0 AND 4),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 6. Global Permission Catalog & RBAC Roles
CREATE TABLE public.permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  permission_key TEXT NOT NULL UNIQUE,
  resource TEXT NOT NULL,
  action TEXT NOT NULL,
  description TEXT NOT NULL,
  is_platform_only BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE public.roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID REFERENCES public.companies(id) ON DELETE CASCADE,
  role_code TEXT NOT NULL,
  role_name TEXT NOT NULL,
  is_system_role BOOLEAN NOT NULL DEFAULT FALSE,
  is_platform_role BOOLEAN NOT NULL DEFAULT FALSE,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, role_code)
);
CREATE UNIQUE INDEX uq_system_role_code ON public.roles (role_code) WHERE company_id IS NULL;

CREATE TABLE public.role_permissions (
  role_id UUID NOT NULL REFERENCES public.roles(id) ON DELETE CASCADE,
  permission_id UUID NOT NULL REFERENCES public.permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

-- 7. Company Memberships & Multi-Scope Assignments
CREATE TABLE public.company_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  status public.membership_status NOT NULL DEFAULT 'ACTIVE',
  invited_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  joined_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  revoked_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, user_id),
  UNIQUE (company_id, id)
);

CREATE TABLE public.company_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  email TEXT NOT NULL,
  role_id UUID NOT NULL REFERENCES public.roles(id) ON DELETE RESTRICT,
  scope_type public.scope_type NOT NULL DEFAULT 'COMPANY',
  scope_entity_id UUID,
  token_hash TEXT NOT NULL UNIQUE,
  status public.membership_status NOT NULL DEFAULT 'INVITED',
  invited_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.member_role_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL,
  member_id UUID NOT NULL,
  role_id UUID NOT NULL REFERENCES public.roles(id) ON DELETE RESTRICT,
  assigned_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, member_id) REFERENCES public.company_members(company_id, id) ON DELETE CASCADE,
  UNIQUE (member_id, role_id)
);

CREATE TABLE public.member_scopes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL,
  member_id UUID NOT NULL,
  scope_type public.scope_type NOT NULL,
  scope_entity_id UUID, -- NULL when scope_type = 'COMPANY' or 'SELF_OWNED'
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, member_id) REFERENCES public.company_members(company_id, id) ON DELETE CASCADE
);

CREATE TABLE public.permission_overrides (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL,
  member_id UUID NOT NULL,
  permission_id UUID NOT NULL REFERENCES public.permissions(id) ON DELETE CASCADE,
  effect TEXT NOT NULL CHECK (effect IN ('ALLOW', 'DENY')),
  reason TEXT NOT NULL,
  granted_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, member_id) REFERENCES public.company_members(company_id, id) ON DELETE CASCADE
);

-- 8. Organization Structure Tables (Composite Unique (company_id, id) prevents cross-tenant FKs)
CREATE TABLE public.legal_entities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  entity_code TEXT NOT NULL,
  entity_name TEXT NOT NULL,
  tax_id TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  effective_to DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, entity_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  location_code TEXT NOT NULL,
  location_name TEXT NOT NULL,
  country_code CHAR(2) NOT NULL DEFAULT 'ID',
  city TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (company_id, location_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.branches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  legal_entity_id UUID,
  location_id UUID,
  branch_code TEXT NOT NULL,
  branch_name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  effective_to DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, legal_entity_id) REFERENCES public.legal_entities(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, location_id) REFERENCES public.locations(company_id, id) ON DELETE RESTRICT,
  UNIQUE (company_id, branch_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.business_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  bu_code TEXT NOT NULL,
  bu_name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  effective_to DATE,
  UNIQUE (company_id, bu_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.divisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  business_unit_id UUID,
  division_code TEXT NOT NULL,
  division_name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  effective_to DATE,
  FOREIGN KEY (company_id, business_unit_id) REFERENCES public.business_units(company_id, id) ON DELETE RESTRICT,
  UNIQUE (company_id, division_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  division_id UUID,
  head_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  dept_code TEXT NOT NULL,
  dept_name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  effective_to DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, division_id) REFERENCES public.divisions(company_id, id) ON DELETE RESTRICT,
  UNIQUE (company_id, dept_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.cost_centers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  department_id UUID,
  owner_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  cc_code TEXT NOT NULL,
  cc_name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  effective_to DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, department_id) REFERENCES public.departments(company_id, id) ON DELETE RESTRICT,
  UNIQUE (company_id, cc_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.profit_centers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  branch_id UUID,
  business_unit_id UUID,
  pc_code TEXT NOT NULL,
  pc_name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  FOREIGN KEY (company_id, branch_id) REFERENCES public.branches(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, business_unit_id) REFERENCES public.business_units(company_id, id) ON DELETE RESTRICT,
  UNIQUE (company_id, pc_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  manager_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  project_code TEXT NOT NULL,
  project_name TEXT NOT NULL,
  project_type TEXT NOT NULL DEFAULT 'OPEX' CHECK (project_type IN ('CAPEX', 'OPEX', 'HYBRID', 'EPC')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('PLANNED', 'ACTIVE', 'ON_HOLD', 'CLOSED', 'ARCHIVED')),
  start_date DATE,
  end_date DATE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, project_code),
  UNIQUE (company_id, id)
);

CREATE TABLE public.project_cost_centers (
  company_id UUID NOT NULL,
  project_id UUID NOT NULL,
  cost_center_id UUID NOT NULL,
  allocation_pct NUMERIC(7,4) NOT NULL DEFAULT 100.0000 CHECK (allocation_pct > 0 AND allocation_pct <= 100),
  PRIMARY KEY (project_id, cost_center_id),
  FOREIGN KEY (company_id, project_id) REFERENCES public.projects(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, cost_center_id) REFERENCES public.cost_centers(company_id, id) ON DELETE RESTRICT
);

-- Historical Organization Snapshots (Non-destructive effective dating)
CREATE TABLE public.organization_hierarchies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  node_type TEXT NOT NULL CHECK (node_type IN ('BRANCH', 'BU', 'DIVISION', 'DEPARTMENT', 'COST_CENTER', 'PROFIT_CENTER')),
  node_id UUID NOT NULL,
  parent_node_type TEXT,
  parent_node_id UUID,
  node_name_snapshot TEXT NOT NULL,
  effective_from DATE NOT NULL,
  effective_to DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
