import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {FinancialChartCard} from '@/src/components/charts/FinancialChartCard';
import {DataTable, type DataTableColumn} from '@/src/components/data-display/DataTable';
import {ErrorState} from '@/src/components/feedback/StatePanels';
import {Card, CardContent, CardHeader} from '@/src/components/ui/Card';
import {FormField} from '@/src/components/ui/FormField';
import {Input} from '@/src/components/ui/Input';
import {Select} from '@/src/components/ui/Select';
import {PageSkeleton} from '@/src/components/ui/Skeleton';
import {useAuth} from '@/src/features/auth/AuthContext';
import {useI18n} from '@/src/i18n/I18nContext';
import {apiRequest, ApiClientError} from '@/src/lib/api-client';
import {FINOVA_PERMISSIONS, hasPermission} from '@/src/lib/authorization/permissions';
import {
  computeAvailableBudget,
  computeUtilizationPct,
  computeVariance,
  formatCurrency,
  formatPercent,
} from '@/src/lib/financial/decimal';
import type {RoundingMethod, WorkspaceSummaryPayload} from '@/src/types/domain';

interface PermissionRow {
  key: string;
  resource: string;
  action: string;
  granted: boolean;
}

export function FoundationDashboardPage() {
  const {user, activeCompany, workspaceEpoch} = useAuth();
  const {locale, t} = useI18n();

  const [summary, setSummary] = useState<WorkspaceSummaryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Interactive decimal.js verification inputs (strictly labeled as calculation verifier)
  const [budgetInput, setBudgetInput] = useState('1250000000');
  const [actualInput, setActualInput] = useState('780500000');
  const [commitmentInput, setCommitmentInput] = useState('145250000');
  const [roundingInput, setRoundingInput] = useState<RoundingMethod>('HALF_UP');

  const fetchSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<WorkspaceSummaryPayload>('/api/protected/workspace-summary');
      setSummary(data);
      setRoundingInput(data.policy.rounding_method);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : t.errors.forbidden);
      setSummary(null);
    } finally {
      setLoading(false);
    }
  }, [t.errors.forbidden]);

  useEffect(() => {
    void fetchSummary();
  }, [fetchSummary, workspaceEpoch]);

  const calcResult = useMemo(() => {
    try {
      const available = computeAvailableBudget(
        budgetInput || '0',
        actualInput || '0',
        commitmentInput || '0',
        summary?.policy.display_currency_decimals ?? 0,
        roundingInput,
      );
      const utilizationPct = computeUtilizationPct(
        budgetInput || '0',
        actualInput || '0',
        commitmentInput || '0',
        2,
        roundingInput,
      );
      const variance = computeVariance(
        budgetInput || '0',
        actualInput || '0',
        'EXPENSE',
        summary?.policy.display_currency_decimals ?? 0,
        roundingInput,
      );
      return {available, utilizationPct, variance, invalid: false};
    } catch {
      return {
        available: '0',
        utilizationPct: null,
        variance: {varianceAmount: '0', variancePct: null, isFavorable: null},
        invalid: true,
      };
    }
  }, [budgetInput, actualInput, commitmentInput, roundingInput, summary?.policy.display_currency_decimals]);

  const permissionRows: PermissionRow[] = useMemo(() => {
    const grantedList = summary?.effective_permissions || activeCompany?.permissions || [];
    return FINOVA_PERMISSIONS.map((perm) => {
      const parts = perm.split('.');
      return {
        key: perm,
        resource: parts[0] || perm,
        action: parts.slice(1).join('.') || 'access',
        granted: hasPermission(grantedList, perm),
      };
    });
  }, [summary?.effective_permissions, activeCompany?.permissions]);

  const permissionColumns: Array<DataTableColumn<PermissionRow>> = useMemo(
    () => [
      {
        key: 'key',
        header: t.dashboard.colPermission,
        sortable: true,
        sortValue: (row) => row.key,
        searchValue: (row) => row.key,
        render: (row) => <span className="font-mono text-xs font-medium">{row.key}</span>,
      },
      {
        key: 'resource',
        header: t.dashboard.colResource,
        sortable: true,
        sortValue: (row) => row.resource,
        searchValue: (row) => row.resource,
        render: (row) => <span className="capitalize">{row.resource}</span>,
      },
      {
        key: 'action',
        header: t.dashboard.colAction,
        sortable: true,
        sortValue: (row) => row.action,
        searchValue: (row) => row.action,
        render: (row) => <span className="font-mono text-xs">{row.action}</span>,
      },
      {
        key: 'granted',
        header: t.dashboard.colAccess,
        align: 'right',
        sortable: true,
        sortValue: (row) => (row.granted ? 1 : 0),
        render: (row) => (
          <span
            className={
              row.granted
                ? 'font-medium text-emerald-700 dark:text-emerald-400'
                : 'text-slate-400 dark:text-slate-500'
            }
          >
            {row.granted ? t.dashboard.granted : t.dashboard.denied}
          </span>
        ),
      },
    ],
    [t],
  );

  if (loading) {
    return <PageSkeleton />;
  }

  if (error || !summary) {
    return (
      <ErrorState
        title={t.common.errorTitle}
        message={error || t.errors.forbidden}
        retryLabel={t.common.retry}
        onRetry={() => void fetchSummary()}
      />
    );
  }

  const currency = summary.company.base_currency;
  const decimals = summary.policy.display_currency_decimals;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t.dashboard.title}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{t.dashboard.subtitle}</p>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
            {summary.fiscal_year_label}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono">{currency}</span>
          <span aria-hidden="true">·</span>
          <span>{summary.auth_mode === 'supabase' ? 'Supabase RLS' : 'Local Sandbox Auth'}</span>
        </div>
      </div>

      {/* 3 Foundation Context Cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              {t.dashboard.activeCompanyCard}
            </h2>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p className="text-base font-bold text-slate-900 dark:text-white">
              {summary.company.company_name}
            </p>
            <div className="space-y-1 text-xs text-slate-600 dark:text-slate-400">
              <p>
                Kode: <span className="font-mono text-slate-900 dark:text-slate-200">{summary.company.company_code}</span>
              </p>
              <p>
                {t.common.currency}:{' '}
                <span className="font-mono text-slate-900 dark:text-slate-200">{currency}</span> · Fiscal Start Month:{' '}
                <span className="font-mono">{summary.company.fiscal_start_month}</span>
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              {t.dashboard.policyCard}
            </h2>
          </CardHeader>
          <CardContent className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              {summary.policy.overbudget_policy}
            </p>
            <p>
              Rounding:{' '}
              <span className="font-mono text-slate-900 dark:text-slate-200">
                {summary.policy.rounding_method}
              </span>{' '}
              · Decimals: <span className="font-mono">{summary.policy.display_currency_decimals}</span>
            </p>
            <p>
              Warning Threshold:{' '}
              <span className="font-mono tabular-nums text-slate-900 dark:text-slate-200">
                {summary.policy.overbudget_warning_threshold_pct}%
              </span>
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              {t.dashboard.sessionCard}
            </h2>
          </CardHeader>
          <CardContent className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              {summary.active_roles.map((r) => r.role_name).join(', ') || 'Member'}
            </p>
            <p>
              Granted Permissions:{' '}
              <span className="font-mono tabular-nums text-slate-900 dark:text-slate-200">
                {summary.effective_permissions.length} / {FINOVA_PERMISSIONS.length}
              </span>
            </p>
            <p>
              Density:{' '}
              <span className="font-mono text-slate-900 dark:text-slate-200">
                {user?.table_density || 'compact'}
              </span>
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Honest Empty Chart + Decimal Engine Verifier */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="xl:col-span-6">
          <FinancialChartCard
            title={t.dashboard.chartTitle}
            currency={currency}
            periodLabel={summary.fiscal_year_label}
            data={[]}
            emptyTitle={t.dashboard.chartEmptyTitle}
            emptyDescription={t.dashboard.chartEmptyDesc}
          />
        </div>

        <Card className="xl:col-span-6">
          <CardHeader>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t.dashboard.decimalVerifierTitle}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {t.dashboard.decimalVerifierSubtitle}
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FormField id="calc-budget" label={t.dashboard.approvedBudgetInput}>
                <Input
                  id="calc-budget"
                  inputMode="decimal"
                  className="font-mono tabular-nums"
                  value={budgetInput}
                  onChange={(e) => setBudgetInput(e.target.value)}
                />
              </FormField>

              <FormField id="calc-actual" label={t.dashboard.actualAmountInput}>
                <Input
                  id="calc-actual"
                  inputMode="decimal"
                  className="font-mono tabular-nums"
                  value={actualInput}
                  onChange={(e) => setActualInput(e.target.value)}
                />
              </FormField>

              <FormField id="calc-commitment" label={t.dashboard.openCommitmentInput}>
                <Input
                  id="calc-commitment"
                  inputMode="decimal"
                  className="font-mono tabular-nums"
                  value={commitmentInput}
                  onChange={(e) => setCommitmentInput(e.target.value)}
                />
              </FormField>

              <FormField id="calc-rounding" label={t.dashboard.roundingMethodInput}>
                <Select
                  id="calc-rounding"
                  value={roundingInput}
                  onChange={(e) => setRoundingInput(e.target.value as RoundingMethod)}
                >
                  <option value="HALF_UP">HALF_UP</option>
                  <option value="HALF_EVEN">HALF_EVEN</option>
                </Select>
              </FormField>
            </div>

            <div className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-4 sm:grid-cols-3 dark:border-slate-800">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t.dashboard.availableBudgetOutput}
                </p>
                <p className="mt-1 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                  {calcResult.invalid
                    ? '—'
                    : formatCurrency(calcResult.available, currency, locale, decimals)}
                </p>
              </div>

              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t.dashboard.utilizationOutput}
                </p>
                <p className="mt-1 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                  {calcResult.utilizationPct === null
                    ? t.dashboard.zeroDenominatorLabel
                    : formatPercent(calcResult.utilizationPct, locale, 2)}
                </p>
              </div>

              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t.dashboard.varianceOutput}
                </p>
                <p className="mt-1 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                  {calcResult.invalid
                    ? '—'
                    : formatCurrency(calcResult.variance.varianceAmount, currency, locale, decimals)}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {calcResult.variance.isFavorable === null
                    ? t.dashboard.neutralLabel
                    : calcResult.variance.isFavorable
                      ? t.dashboard.favorableLabel
                      : t.dashboard.unfavorableLabel}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* RBAC Permissions Table */}
      <Card>
        <CardHeader>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {t.dashboard.permissionsTableTitle}
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {t.dashboard.permissionsTableDesc}
          </p>
        </CardHeader>
        <CardContent>
          <DataTable
            data={permissionRows}
            columns={permissionColumns}
            getRowKey={(row) => row.key}
            density={user?.table_density || 'compact'}
            searchPlaceholder={t.common.search}
            pageSize={10}
          />
        </CardContent>
      </Card>
    </div>
  );
}
