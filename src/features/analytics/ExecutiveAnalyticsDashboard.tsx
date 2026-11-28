import React, {useMemo} from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {EmptyState, ErrorState} from '@/src/components/feedback/StatePanels';
import {Card, CardContent, CardHeader} from '@/src/components/ui/Card';
import {FormField} from '@/src/components/ui/FormField';
import {Select} from '@/src/components/ui/Select';
import {PageSkeleton} from '@/src/components/ui/Skeleton';
import {AnalyticsContextBanner} from '@/src/features/analytics/AnalyticsContextBanner';
import {useAnalyticsOverview} from '@/src/features/analytics/useAnalyticsOverview';
import {FoundationDashboardPage} from '@/src/features/dashboard/FoundationDashboardPage';
import {useI18n} from '@/src/i18n/I18nContext';
import {formatCurrency, formatNumber, formatPercent} from '@/src/lib/financial/decimal';
import type {ComputedKpiValue, DashboardPersona} from '@/src/types/analytics';

function formatKpiDisplay(
  kpi: ComputedKpiValue,
  currency: string,
  locale: 'id' | 'en',
  decimals: number,
): string {
  if (kpi.value === null) {
    return '—';
  }
  switch (kpi.unit) {
    case 'CURRENCY':
      return formatCurrency(kpi.value, currency, locale, decimals);
    case 'PCT':
      return formatPercent(kpi.value, locale, 2);
    case 'RATIO':
      return `${formatNumber(kpi.value, locale, 2)}x`;
    case 'DAYS':
      return `${formatNumber(kpi.value, locale, 1)} ${locale === 'id' ? 'hari' : 'days'}`;
    case 'MONTHS':
      return `${formatNumber(kpi.value, locale, 1)} ${locale === 'id' ? 'bln' : 'mos'}`;
    default:
      return kpi.value;
  }
}

export function ExecutiveAnalyticsDashboard() {
  const {locale, t} = useI18n();
  const {
    persona,
    setPersona,
    fiscalPeriod,
    setFiscalPeriod,
    departmentId,
    setDepartmentId,
    overview,
    loading,
    error,
    refresh,
  } = useAnalyticsOverview('EXECUTIVE');

  const visibleKpis = useMemo(() => {
    if (!overview) return [];
    if (persona === 'DEPARTMENT_HEAD') {
      return overview.kpis.filter((k) =>
        ['KPI-REV-01', 'KPI-CST-01', 'KPI-BDG-01', 'KPI-BDG-02'].includes(k.kpiId),
      );
    }
    if (persona === 'EXECUTIVE') {
      return overview.kpis.filter((k) =>
        [
          'KPI-REV-01',
          'KPI-PRF-01',
          'KPI-PRF-02',
          'KPI-PRF-03',
          'KPI-LIQ-01',
          'KPI-BDG-01',
        ].includes(k.kpiId),
      );
    }
    return overview.kpis;
  }, [overview, persona]);

  const chartData = useMemo(() => {
    if (!overview) return [];
    return overview.monthly_trend.map((pt) => ({
      period: pt.period,
      layer: pt.sourceLayer,
      budgetRevenue: pt.budgetRevenue,
      actualOrForecastRevenue: pt.actualOrForecastRevenue,
      budgetCost: pt.budgetCost,
      actualOrForecastCost: pt.actualOrForecastCost,
    }));
  }, [overview]);

  if (loading) {
    return <PageSkeleton />;
  }

  if (error || !overview) {
    return (
      <div className="space-y-6">
        <ErrorState
          title={t.common.errorTitle}
          message={error || t.errors.forbidden}
          retryLabel={t.common.retry}
          onRetry={() => void refresh()}
        />
        <FoundationDashboardPage />
      </div>
    );
  }

  const currency = overview.company.base_currency;
  const decimals = overview.company.display_decimals;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t.nav.dashboard}
          </h1>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            {overview.company.company_name} · <span className="font-mono">{overview.company.company_code}</span> ·{' '}
            <span className="font-mono">{currency}</span> · {overview.company.rounding_method}
          </p>
        </div>

        <div className="grid w-full grid-cols-1 gap-3 sm:w-auto sm:grid-cols-3">
          <FormField id="dash-persona" label={t.analytics.personaLabel}>
            <Select
              id="dash-persona"
              value={persona}
              onChange={(e) => setPersona(e.target.value as DashboardPersona)}
            >
              <option value="EXECUTIVE">{t.analytics.personaExecutive}</option>
              <option value="CFO">{t.analytics.personaCfo}</option>
              <option value="DEPARTMENT_HEAD">{t.analytics.personaDept}</option>
            </Select>
          </FormField>

          <FormField id="dash-period" label={t.analytics.periodFilterLabel}>
            <Select
              id="dash-period"
              value={fiscalPeriod}
              onChange={(e) => setFiscalPeriod(e.target.value)}
            >
              <option value="ALL">{t.analytics.allPeriods}</option>
              {overview.filters.available_periods.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </Select>
          </FormField>

          <FormField id="dash-dept" label={t.analytics.departmentFilterLabel}>
            <Select
              id="dash-dept"
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
            >
              <option value="ALL">{t.analytics.allDepartments}</option>
              {overview.filters.available_departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          </FormField>
        </div>
      </div>

      <AnalyticsContextBanner dataOrigin={overview.data_origin} />

      {/* Reconciliation Summary Strip */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              {t.analytics.reconciliationTitle}
            </h2>
            <div className="font-mono text-xs text-slate-500 dark:text-slate-400">
              {overview.freshness ? (
                <span>
                  v{overview.freshness.data_version} ·{' '}
                </span>
              ) : null}
              {t.analytics.reconciledFacts}:{' '}
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {overview.reconciliation_proof.reconciled_fact_count}
              </span>{' '}
              · {t.analytics.unreconciledFacts}:{' '}
              <span className="font-semibold text-amber-700 dark:text-amber-400">
                {overview.reconciliation_proof.unreconciled_fact_count}
              </span>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.analytics.reconciliationExpenseBudget}
              </p>
              <p className="mt-1 font-mono text-base font-bold tabular-nums text-slate-900 dark:text-white">
                {formatCurrency(overview.reconciliation_proof.total_budget, currency, locale, decimals)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.analytics.reconciliationExpenseActual}
              </p>
              <p className="mt-1 font-mono text-base font-bold tabular-nums text-slate-900 dark:text-white">
                {formatCurrency(overview.reconciliation_proof.total_actual, currency, locale, decimals)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.analytics.reconciliationCommitment}
              </p>
              <p className="mt-1 font-mono text-base font-bold tabular-nums text-amber-700 dark:text-amber-400">
                {formatCurrency(overview.reconciliation_proof.total_open_commitment, currency, locale, decimals)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.analytics.reconciliationAvailable}
              </p>
              <p className="mt-1 font-mono text-base font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatCurrency(overview.reconciliation_proof.total_available_budget, currency, locale, decimals)}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Official KPI Grid */}
      {overview.data_origin === 'COMPANY_LEDGER_EMPTY' ? (
        <EmptyState title={t.analytics.emptyLedgerTitle} description={t.analytics.emptyLedgerDesc} />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {visibleKpis.map((kpi) => (
              <Card key={kpi.kpiId}>
                <CardContent className="space-y-2 pt-5">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-mono font-medium">{kpi.kpiId}</span>
                    <span>
                      {kpi.dataCompleteness === 'COMPLETE'
                        ? 'COMPLETE'
                        : kpi.dataCompleteness === 'PARTIAL'
                          ? 'PARTIAL'
                          : 'MISSING'}
                    </span>
                  </div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {locale === 'id' ? kpi.nameId : kpi.nameEn}
                  </h3>
                  <p className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                    {formatKpiDisplay(kpi, currency, locale, decimals)}
                  </p>
                  <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{kpi.formula}</p>
                  {kpi.caveat ? (
                    <p className="text-[11px] text-amber-700 dark:text-amber-400">{kpi.caveat}</p>
                  ) : null}
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Revenue & Cost Trajectory (Budget vs Actual + Rolling Forecast) */}
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {t.dashboard.chartTitle}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    ACTUAL_LOCKED vs FORECAST · {currency}
                  </p>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {chartData.length === 0 ? (
                <EmptyState
                  title={t.dashboard.chartEmptyTitle}
                  description={t.dashboard.chartEmptyDesc}
                />
              ) : (
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={chartData} margin={{top: 8, right: 16, left: 8, bottom: 0}}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" opacity={0.4} />
                      <XAxis dataKey="period" tick={{fontSize: 12}} />
                      <YAxis tick={{fontSize: 11}} />
                      <Tooltip />
                      <Legend />
                      <Bar
                        dataKey="budgetRevenue"
                        name={locale === 'id' ? 'Anggaran Pendapatan' : 'Budget Revenue'}
                        fill="#0F2942"
                        radius={[3, 3, 0, 0]}
                      />
                      <Bar
                        dataKey="actualOrForecastRevenue"
                        name={locale === 'id' ? 'Aktual / Forecast Pendapatan' : 'Actual / Forecast Revenue'}
                        fill="#0284C7"
                        radius={[3, 3, 0, 0]}
                      />
                      <Line
                        type="monotone"
                        dataKey="actualOrForecastCost"
                        name={locale === 'id' ? 'Beban Aktual / Proyeksi' : 'Actual / Projected Cost'}
                        stroke="#D97706"
                        strokeWidth={2}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}

      {/* Keep Phase 8.1 Decimal Engine Verifier & RBAC Permission Matrix accessible below */}
      <FoundationDashboardPage />
    </div>
  );
}
