import React, {useState} from 'react';
import {
  Area,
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
import {useToast} from '@/src/components/feedback/ToastContext';
import {Button} from '@/src/components/ui/Button';
import {Card, CardContent, CardHeader} from '@/src/components/ui/Card';
import {FormField} from '@/src/components/ui/FormField';
import {Input} from '@/src/components/ui/Input';
import {PageSkeleton} from '@/src/components/ui/Skeleton';
import {AnalyticsContextBanner} from '@/src/features/analytics/AnalyticsContextBanner';
import {useAnalyticsOverview} from '@/src/features/analytics/useAnalyticsOverview';
import {useAuth} from '@/src/features/auth/AuthContext';
import {useI18n} from '@/src/i18n/I18nContext';
import {apiRequest, ApiClientError} from '@/src/lib/api-client';
import {hasPermission} from '@/src/lib/authorization/permissions';
import {formatCurrency, formatPercent} from '@/src/lib/financial/decimal';
import type {WhatIfComparisonOutput, WhatIfParametersInput} from '@/src/types/analytics';

const DEFAULT_PARAMS: WhatIfParametersInput = {
  revenue_growth_pct: 5,
  selling_price_pct: 2,
  sales_volume_pct: 3,
  material_cost_pct: 4,
  labor_cost_pct: 2,
  fx_rate_pct: 5,
  interest_rate_bps: 50,
  inflation_pct: 3,
  capex_delta: 0,
};

interface ForecastScenarioPageProps {
  mode: 'forecasts' | 'scenarios';
}

export function ForecastScenarioPage({mode}: ForecastScenarioPageProps) {
  const {activeCompany} = useAuth();
  const {locale, t} = useI18n();
  const {pushToast} = useToast();
  const {overview, loading, error, refresh} = useAnalyticsOverview('CFO');

  const [params, setParams] = useState<WhatIfParametersInput>(DEFAULT_PARAMS);
  const [simResult, setSimResult] = useState<WhatIfComparisonOutput | null>(null);
  const [simulating, setSimulating] = useState(false);

  const canSimulate = hasPermission(activeCompany?.permissions, 'forecast.read');

  const updateParam = (key: keyof WhatIfParametersInput, raw: string) => {
    const num = Number(raw);
    setParams((prev) => ({
      ...prev,
      [key]: Number.isFinite(num) ? num : 0,
    }));
  };

  const handleRunSimulation = async (e: React.FormEvent) => {
    e.preventDefault();
    setSimulating(true);
    try {
      const result = await apiRequest<WhatIfComparisonOutput>('/api/analytics/what-if', {
        method: 'POST',
        body: JSON.stringify(params),
      });
      setSimResult(result);
    } catch (err) {
      pushToast({
        title: err instanceof ApiClientError ? err.message : t.common.errorTitle,
        variant: 'error',
      });
    } finally {
      setSimulating(false);
    }
  };

  if (loading) return <PageSkeleton />;
  if (error || !overview) {
    return (
      <ErrorState
        title={t.common.errorTitle}
        message={error || t.errors.forbidden}
        retryLabel={t.common.retry}
        onRetry={() => void refresh()}
      />
    );
  }

  const currency = overview.company.base_currency;
  const decimals = overview.company.display_decimals;
  const acc = overview.forecast_accuracy;

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          {mode === 'forecasts' ? t.analytics.forecastsTitle : t.analytics.scenariosTitle}
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          {mode === 'forecasts' ? t.analytics.forecastsSubtitle : t.analytics.scenariosSubtitle}
        </p>
      </div>

      <AnalyticsContextBanner dataOrigin={overview.data_origin} />

      {overview.data_origin === 'COMPANY_LEDGER_EMPTY' ? (
        <EmptyState title={t.analytics.emptyLedgerTitle} description={t.analytics.emptyLedgerDesc} />
      ) : (
        <>
          {/* Rolling Forecast & Accuracy Section */}
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {t.analytics.forecastsTitle}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    ACTUAL_LOCKED vs FORECAST (WMA 3-Period Horizon) · {currency}
                  </p>
                </div>
                <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                  Samples: {acc.sampleCount} · Bias: {acc.biasDirection}
                </span>
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid grid-cols-2 gap-4 border-b border-slate-200 pb-4 md:grid-cols-5 dark:border-slate-800">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">MAE</p>
                  <p className="mt-1 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                    {acc.mae ? formatCurrency(acc.mae, currency, locale, decimals) : '—'}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">RMSE</p>
                  <p className="mt-1 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                    {acc.rmse ? formatCurrency(acc.rmse, currency, locale, decimals) : '—'}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">WAPE %</p>
                  <p className="mt-1 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                    {acc.wapePct ? formatPercent(acc.wapePct, locale, 2) : '—'}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">MAPE %</p>
                  <p className="mt-1 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                    {acc.mapePct ? formatPercent(acc.mapePct, locale, 2) : '—'}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Mean Forecast Bias</p>
                  <p className="mt-1 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                    {acc.biasAmount ? formatCurrency(acc.biasAmount, currency, locale, decimals) : '—'}
                  </p>
                </div>
              </div>

              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={overview.monthly_trend} margin={{top: 8, right: 16, left: 8, bottom: 0}}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" opacity={0.4} />
                    <XAxis dataKey="period" tick={{fontSize: 12}} />
                    <YAxis tick={{fontSize: 11}} />
                    <Tooltip />
                    <Legend />
                    <Area
                      type="monotone"
                      dataKey="upperBoundRevenue"
                      name={locale === 'id' ? 'Batas Atas Forecast' : 'Upper Forecast Bound'}
                      fill="#bae6fd"
                      stroke="none"
                      fillOpacity={0.35}
                    />
                    <Line
                      type="monotone"
                      dataKey="budgetRevenue"
                      name={locale === 'id' ? 'Anggaran Pendapatan' : 'Budget Revenue'}
                      stroke="#0F2942"
                      strokeDasharray="4 4"
                      strokeWidth={2}
                    />
                    <Line
                      type="monotone"
                      dataKey="actualOrForecastRevenue"
                      name={locale === 'id' ? 'Aktual & Rolling Forecast' : 'Actual & Rolling Forecast'}
                      stroke="#0284C7"
                      strokeWidth={2.5}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">{acc.note}</p>
            </CardContent>
          </Card>

          {/* What-If Sensitivity Engine */}
          <Card>
            <CardHeader>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t.analytics.scenariosTitle}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {t.analytics.scenariosSubtitle}
              </p>
            </CardHeader>
            <CardContent className="space-y-6">
              <form onSubmit={(e) => void handleRunSimulation(e)} className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 lg:grid-cols-5">
                  <FormField id="wi-rev" label="Revenue Growth (%)">
                    <Input
                      id="wi-rev"
                      type="number"
                      step="0.5"
                      className="font-mono tabular-nums"
                      value={params.revenue_growth_pct}
                      onChange={(e) => updateParam('revenue_growth_pct', e.target.value)}
                    />
                  </FormField>
                  <FormField id="wi-price" label="Selling Price (%)">
                    <Input
                      id="wi-price"
                      type="number"
                      step="0.5"
                      className="font-mono tabular-nums"
                      value={params.selling_price_pct}
                      onChange={(e) => updateParam('selling_price_pct', e.target.value)}
                    />
                  </FormField>
                  <FormField id="wi-vol" label="Sales Volume (%)">
                    <Input
                      id="wi-vol"
                      type="number"
                      step="0.5"
                      className="font-mono tabular-nums"
                      value={params.sales_volume_pct}
                      onChange={(e) => updateParam('sales_volume_pct', e.target.value)}
                    />
                  </FormField>
                  <FormField id="wi-mat" label="Material Cost (%)">
                    <Input
                      id="wi-mat"
                      type="number"
                      step="0.5"
                      className="font-mono tabular-nums"
                      value={params.material_cost_pct}
                      onChange={(e) => updateParam('material_cost_pct', e.target.value)}
                    />
                  </FormField>
                  <FormField id="wi-lab" label="Labor Cost (%)">
                    <Input
                      id="wi-lab"
                      type="number"
                      step="0.5"
                      className="font-mono tabular-nums"
                      value={params.labor_cost_pct}
                      onChange={(e) => updateParam('labor_cost_pct', e.target.value)}
                    />
                  </FormField>
                  <FormField id="wi-fx" label="FX Rate Shock (%)">
                    <Input
                      id="wi-fx"
                      type="number"
                      step="0.5"
                      className="font-mono tabular-nums"
                      value={params.fx_rate_pct}
                      onChange={(e) => updateParam('fx_rate_pct', e.target.value)}
                    />
                  </FormField>
                  <FormField id="wi-ir" label="Interest Rate (bps)">
                    <Input
                      id="wi-ir"
                      type="number"
                      step="25"
                      className="font-mono tabular-nums"
                      value={params.interest_rate_bps}
                      onChange={(e) => updateParam('interest_rate_bps', e.target.value)}
                    />
                  </FormField>
                  <FormField id="wi-inf" label="Inflation (%)">
                    <Input
                      id="wi-inf"
                      type="number"
                      step="0.5"
                      className="font-mono tabular-nums"
                      value={params.inflation_pct}
                      onChange={(e) => updateParam('inflation_pct', e.target.value)}
                    />
                  </FormField>
                  <FormField id="wi-capex" label={`CapEx Delta (${currency})`}>
                    <Input
                      id="wi-capex"
                      type="number"
                      step="1000000"
                      className="font-mono tabular-nums"
                      value={params.capex_delta}
                      onChange={(e) => updateParam('capex_delta', e.target.value)}
                    />
                  </FormField>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <Button type="submit" loading={simulating} disabled={!canSimulate}>
                    {t.analytics.runSimulationButton}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setParams(DEFAULT_PARAMS);
                      setSimResult(null);
                    }}
                  >
                    {t.analytics.resetSimulationButton}
                  </Button>
                </div>
              </form>

              {simResult ? (
                <div className="space-y-4 border-t border-slate-200 pt-4 dark:border-slate-800">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                        <tr>
                          <th className="py-2 pr-4 font-semibold">Metric</th>
                          <th className="py-2 px-4 text-right font-semibold">Baseline</th>
                          <th className="py-2 px-4 text-right font-semibold">Projected</th>
                          <th className="py-2 pl-4 text-right font-semibold">Delta</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono tabular-nums dark:divide-slate-800">
                        <tr>
                          <td className="py-2 pr-4 font-sans font-medium">Revenue</td>
                          <td className="py-2 px-4 text-right">
                            {formatCurrency(simResult.baseline.revenue, currency, locale, decimals)}
                          </td>
                          <td className="py-2 px-4 text-right font-semibold">
                            {formatCurrency(simResult.projected.revenue, currency, locale, decimals)}
                          </td>
                          <td className="py-2 pl-4 text-right">
                            {formatCurrency(simResult.deltas.revenueDelta, currency, locale, decimals)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2 pr-4 font-sans font-medium">EBITDA</td>
                          <td className="py-2 px-4 text-right">
                            {formatCurrency(simResult.baseline.ebitda, currency, locale, decimals)}
                          </td>
                          <td className="py-2 px-4 text-right font-semibold">
                            {formatCurrency(simResult.projected.ebitda, currency, locale, decimals)}
                          </td>
                          <td className="py-2 pl-4 text-right">
                            {formatCurrency(simResult.deltas.ebitdaDelta, currency, locale, decimals)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2 pr-4 font-sans font-medium">Net Income</td>
                          <td className="py-2 px-4 text-right">
                            {formatCurrency(simResult.baseline.netIncome, currency, locale, decimals)}
                          </td>
                          <td className="py-2 px-4 text-right font-semibold">
                            {formatCurrency(simResult.projected.netIncome, currency, locale, decimals)}
                          </td>
                          <td className="py-2 pl-4 text-right">
                            {formatCurrency(simResult.deltas.netIncomeDelta, currency, locale, decimals)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2 pr-4 font-sans font-medium">Operating Cash Flow (incl. CapEx Delta)</td>
                          <td className="py-2 px-4 text-right">
                            {formatCurrency(simResult.baseline.operatingCashFlow, currency, locale, decimals)}
                          </td>
                          <td className="py-2 px-4 text-right font-semibold">
                            {formatCurrency(simResult.projected.operatingCashFlow, currency, locale, decimals)}
                          </td>
                          <td className="py-2 pl-4 text-right">
                            {formatCurrency(simResult.deltas.cashFlowDelta, currency, locale, decimals)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{simResult.methodologyNote}</p>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
