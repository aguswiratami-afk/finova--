import type {RouteKey} from '@/src/types/domain';

export type NavGroupKey = 'core' | 'planning' | 'intelligence' | 'governance';

export interface NavigationItem {
  key: RouteKey;
  group: NavGroupKey;
  phase: string;
  implementedInPhase81: boolean;
  requiredPermission: string | null;
  tables: string[];
}

export const NAVIGATION_ITEMS: NavigationItem[] = [
  {
    key: 'dashboard',
    group: 'core',
    phase: '8.1 + 9',
    implementedInPhase81: true,
    requiredPermission: 'company.read',
    tables: ['companies', 'company_policies', 'v_budget_vs_actual_commitment', 'kpi_snapshots'],
  },
  {
    key: 'companies',
    group: 'core',
    phase: '8.2',
    implementedInPhase81: false,
    requiredPermission: 'company.read',
    tables: ['companies', 'organization_groups', 'company_members', 'company_invitations'],
  },
  {
    key: 'organization',
    group: 'core',
    phase: '8.2',
    implementedInPhase81: false,
    requiredPermission: 'company.read',
    tables: ['legal_entities', 'branches', 'departments', 'cost_centers', 'projects'],
  },
  {
    key: 'financial-master',
    group: 'core',
    phase: '8.4',
    implementedInPhase81: false,
    requiredPermission: 'company.read',
    tables: ['chart_of_accounts', 'fiscal_years', 'fiscal_periods', 'exchange_rates'],
  },
  {
    key: 'budgets',
    group: 'planning',
    phase: '8.5',
    implementedInPhase81: false,
    requiredPermission: 'budget.read',
    tables: ['budget_versions', 'budget_lines', 'budget_revisions', 'budget_transfers'],
  },
  {
    key: 'actuals',
    group: 'planning',
    phase: '8.6',
    implementedInPhase81: false,
    requiredPermission: 'actual.read',
    tables: ['transactions', 'transaction_lines', 'transaction_import_batches'],
  },
  {
    key: 'commitments',
    group: 'planning',
    phase: '8.7',
    implementedInPhase81: false,
    requiredPermission: 'commitment.read',
    tables: ['commitments', 'commitment_lines', 'commitment_actual_links'],
  },
  {
    key: 'forecasts',
    group: 'planning',
    phase: '9',
    implementedInPhase81: true,
    requiredPermission: 'forecast.read',
    tables: ['forecast_versions', 'forecast_runs', 'forecast_lines', 'v_rolling_forecast'],
  },
  {
    key: 'scenarios',
    group: 'planning',
    phase: '9',
    implementedInPhase81: true,
    requiredPermission: 'forecast.read',
    tables: ['scenario_definitions', 'scenario_parameters', 'scenario_results'],
  },
  {
    key: 'reports',
    group: 'intelligence',
    phase: '9',
    implementedInPhase81: true,
    requiredPermission: 'report.read',
    tables: ['v_budget_vs_actual_commitment', 'v_management_pnl', 'root_cause_analyses', 'data_quality_issues'],
  },
  {
    key: 'industry',
    group: 'intelligence',
    phase: '9',
    implementedInPhase81: true,
    requiredPermission: 'report.read',
    tables: ['industry_templates', 'industry_kpis', 'company_industry_templates'],
  },
  {
    key: 'intelligence',
    group: 'intelligence',
    phase: '9',
    implementedInPhase81: true,
    requiredPermission: 'intelligence.read',
    tables: [
      'external_news',
      'economic_indicators',
      'financial_exposures',
      'impact_assessments',
      'financial_risk_alerts',
      'management_insights',
      'management_action_plans',
      'ai_interaction_logs',
    ],
  },
  {
    key: 'audit',
    group: 'governance',
    phase: '8.14',
    implementedInPhase81: false,
    requiredPermission: 'audit.read',
    tables: ['audit_logs', 'data_change_history', 'security_events', 'approval_actions'],
  },
  {
    key: 'settings',
    group: 'governance',
    phase: '8.3',
    implementedInPhase81: false,
    requiredPermission: 'company.update',
    tables: ['roles', 'permissions', 'approval_workflows', 'company_policies'],
  },
  {
    key: 'profile',
    group: 'governance',
    phase: '8.1',
    implementedInPhase81: true,
    requiredPermission: null,
    tables: ['profiles', 'company_members'],
  },
];

export function isValidRouteKey(value: string): value is RouteKey {
  return NAVIGATION_ITEMS.some((item) => item.key === value);
}
