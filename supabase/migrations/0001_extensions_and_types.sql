-- =============================================================================
-- Migration: 0001_extensions_and_types.sql
-- Purpose  : Initialize extensions, private security schema, and domain enums.
-- Rollback : DROP TYPE ...; DROP SCHEMA IF EXISTS private CASCADE;
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Private schema for RLS security-definer helpers; NOT exposed via PostgREST API
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated, service_role;

-- Harden default public privileges (least privilege)
REVOKE ALL ON SCHEMA public FROM anon;
GRANT USAGE ON SCHEMA public TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Domain ENUM Types
-- -----------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE public.company_status AS ENUM ('PROVISIONING', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.membership_status AS ENUM ('INVITED', 'PENDING', 'ACTIVE', 'SUSPENDED', 'REVOKED', 'EXPIRED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.scope_type AS ENUM ('PLATFORM', 'GROUP', 'COMPANY', 'LEGAL_ENTITY', 'BRANCH', 'DIVISION', 'DEPARTMENT', 'COST_CENTER', 'PROJECT', 'SELF_OWNED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.fiscal_period_status AS ENUM ('OPEN', 'SOFT_CLOSED', 'LOCKED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.account_type AS ENUM ('REVENUE', 'COGS', 'OPEX', 'DA', 'FINANCE', 'TAX', 'CAPEX', 'ASSET_IND', 'LIAB_IND', 'EQUITY_IND');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.normal_balance_type AS ENUM ('DEBIT', 'CREDIT');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.financial_nature_type AS ENUM ('OPERATING', 'INVESTING', 'FINANCING', 'NON_CASH');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.cost_behavior_type AS ENUM ('FIXED', 'VARIABLE', 'SEMI_VARIABLE', 'NON_APPLICABLE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.exchange_rate_type AS ENUM ('HISTORICAL', 'AVERAGE', 'CLOSING', 'BUDGET_RATE', 'FORECAST_RATE', 'MANUAL_OVERRIDE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.budget_version_type AS ENUM ('INITIAL', 'WORKING', 'ANNUAL', 'REVISED', 'REFORECAST');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.budget_status AS ENUM ('DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'RETURNED', 'APPROVED', 'PUBLISHED', 'LOCKED', 'REJECTED', 'SUPERSEDED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.budget_category_type AS ENUM ('REVENUE', 'COGS', 'OPEX', 'CAPEX', 'CASH', 'HEADCOUNT', 'DRIVER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.allocation_method_type AS ENUM ('MANUAL', 'EQUAL', 'HISTORICAL_PROP', 'REVENUE_PROP', 'HEADCOUNT_PROP', 'DRIVER_BASED', 'SEASONAL', 'WEIGHTED', 'FORMULA');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.actual_tx_status AS ENUM ('IMPORTED', 'VALIDATED', 'RECONCILED', 'APPROVED', 'POSTED_TO_REPORTING', 'REJECTED', 'REVERSED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.import_batch_status AS ENUM ('UPLOADING', 'STAGED', 'VALIDATION_ERROR', 'READY_FOR_REVIEW', 'VALIDATED', 'POSTED', 'REJECTED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.reconciliation_status AS ENUM ('UNRECONCILED', 'MATCHED', 'VARIANCE_NOTED', 'RECONCILED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.commitment_doc_type AS ENUM ('PR', 'PO', 'CONTRACT', 'PROJECT', 'MANUAL');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.commitment_status AS ENUM ('REQUESTED', 'APPROVED', 'CONTRACTED', 'PARTIALLY_CONSUMED', 'CONSUMED', 'RELEASED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.scenario_type AS ENUM ('BASE', 'OPTIMISTIC', 'PESSIMISTIC', 'CUSTOM');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.forecast_method_type AS ENUM ('ACTUAL_LOCKED', 'DRIVER_BASED', 'TREND_BASED', 'RUN_RATE', 'SEASONALITY', 'CONTRACT_BASED', 'HEADCOUNT_BASED', 'MILESTONE_BASED', 'MANUAL_OVERRIDE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.approval_request_status AS ENUM ('DRAFT', 'SUBMITTED', 'IN_REVIEW', 'RETURNED_FOR_REVISION', 'APPROVED', 'REJECTED', 'CANCELLED', 'PUBLISHED_EXECUTED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.approval_decision_type AS ENUM ('APPROVE', 'RETURN', 'REJECT', 'OVERRIDE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.verification_status AS ENUM ('UNVERIFIED', 'UNDER_REVIEW', 'VERIFIED', 'DISMISSED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.confidence_level AS ENUM ('LOW', 'MEDIUM', 'HIGH');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
