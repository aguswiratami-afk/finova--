import React, {useMemo, useState} from 'react';
import {Download} from 'lucide-react';
import {DataTable, type DataTableColumn} from '@/src/components/data-display/DataTable';
import {EmptyState, ErrorState} from '@/src/components/feedback/StatePanels';
import {useToast} from '@/src/components/feedback/ToastContext';
import {Button} from '@/src/components/ui/Button';
import {Card, CardContent, CardHeader} from '@/src/components/ui/Card';
import {FormField} from '@/src/components/ui/FormField';
import {Select} from '@/src/components/ui/Select';
import {PageSkeleton} from '@/src/components/ui/Skeleton';
import {AnalyticsContextBanner} from '@/src/features/analytics/AnalyticsContextBanner';
import {useAnalyticsOverview} from '@/src/features/analytics/useAnalyticsOverview';
import {useAuth} from '@/src/features/auth/AuthContext';
import {useI18n} from '@/src/i18n/I18nContext';
import {hasPermission} from '@/src/lib/authorization/permissions';
import {formatCurrency, formatPercent} from '@/src/lib/financial/decimal';
import type {
  DataQualityIssueItem,
  DepartmentPerformanceRow,
  ManagementPnlRow,
  RootCauseItem,
} from '@/src/types/analytics';

export function ReportsVariancePage() {
  const {activeCompany, user} = useAuth();
  const {locale, t} = useI18n();
  const {pushToast} = useToast();
  const {
    fiscalPeriod,
    setFiscalPeriod,
    departmentId,
    setDepartmentId,
    overview,
    loading,
    error,
    refresh,
  } = useAnalyticsOverview('CFO');

  const [exporting, setExporting] = useState(false);
  const canExport = hasPermission(activeCompany?.permissions, 'report.export');

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const qs = new URLSearchParams({
        fiscal_period: fiscalPeriod,
        department_id: departmentId,
      });
      const response = await fetch(`/api/analytics/export?${qs.toString()}`, {
        credentials: 'include',
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {error?: {message?: string}} | null;
        throw new Error(body?.error?.message || t.errors.forbidden);
      }
      const csvText = await response.text();
      const blob = new Blob([csvText], {type: 'text/csv;charset=utf-8;'});
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `finova-${(activeCompany?.company_code || 'report').toLowerCase()}-management-report.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      pushToast({
        title: locale === 'id' ? 'Laporan CSV berhasil diekspor.' : 'CSV report exported.',
        variant: 'success',
      });
    } catch (err) {
      pushToast({
        title: err instanceof Error ? err.message : t.errors.forbidden,
        variant: 'error',
      });
    } finally {
      setExporting(false);
    }
  };

  const currency = overview?.company.base_currency || activeCompany?.base_currency || 'IDR';
  const decimals = overview?.company.display_decimals ?? activeCompany?.policy.display_currency_decimals ?? 0;

  const pnlColumns: Array<DataTableColumn<ManagementPnlRow>> = useMemo(
    () => [
      {
        key: 'lineCode',
        header: 'Kode',
        sortable: true,
        sortValue: (r) => r.lineCode,
        searchValue: (r) => `${r.lineCode} ${r.lineNameId} ${r.lineNameEn}`,
        render: (r) => (
          <div>
            <p className={r.nature === 'SUBTOTAL' ? 'font-bold text-slate-900 dark:text-white' : 'font-medium'}>
              {locale === 'id' ? r.lineNameId : r.lineNameEn}
            </p>
            <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{r.lineCode}</p>
          </div>
        ),
      },
      {
        key: 'budget',
        header: 'Budget',
        align: 'right',
        sortable: true,
        sortValue: (r) => Number(r.budgetAmount),
        render: (r) => <span className="font-mono tabular-nums">{formatCurrency(r.budgetAmount, currency, locale, decimals)}</span>,
      },
      {
        key: 'actual',
        header: 'Actual',
        align: 'right',
        sortable: true,
        sortValue: (r) => Number(r.actualAmount),
        render: (r) => <span className="font-mono tabular-nums">{formatCurrency(r.actualAmount, currency, locale, decimals)}</span>,
      },
      {
        key: 'commitment',
        header: 'Commitment',
        align: 'right',
        render: (r) => (
          <span className="font-mono tabular-nums">{formatCurrency(r.openCommitmentAmount, currency, locale, decimals)}</span>
        ),
      },
      {
        key: 'variance',
        header: 'Variance',
        align: 'right',
        render: (r) => (
          <div className="font-mono tabular-nums">
            <span
              className={
                r.isFavorable === true
                  ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                  : r.isFavorable === false
                    ? 'font-semibold text-rose-700 dark:text-rose-400'
                    : ''
              }
            >
              {formatCurrency(r.varianceAmount, currency, locale, decimals)}
            </span>
            {r.variancePct ? (
              <span className="ml-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                ({formatPercent(r.variancePct, locale, 2)})
              </span>
            ) : null}
          </div>
        ),
      },
    ],
    [currency, decimals, locale],
  );

  const deptColumns: Array<DataTableColumn<DepartmentPerformanceRow>> = useMemo(
    () => [
      {
        key: 'departmentName',
        header: t.analytics.departmentFilterLabel,
        sortable: true,
        sortValue: (r) => r.departmentName,
        searchValue: (r) => `${r.departmentName} ${r.departmentId}`,
        render: (r) => <span className="font-medium">{r.departmentName}</span>,
      },
      {
        key: 'budgetAmount',
        header: 'Budget',
        align: 'right',
        render: (r) => <span className="font-mono tabular-nums">{formatCurrency(r.budgetAmount, currency, locale, decimals)}</span>,
      },
      {
        key: 'actualAmount',
        header: 'Actual',
        align: 'right',
        render: (r) => <span className="font-mono tabular-nums">{formatCurrency(r.actualAmount, currency, locale, decimals)}</span>,
      },
      {
        key: 'availableBudgetAmount',
        header: 'Available',
        align: 'right',
        render: (r) => (
          <span className="font-mono tabular-nums">{formatCurrency(r.availableBudgetAmount, currency, locale, decimals)}</span>
        ),
      },
      {
        key: 'utilizationPct',
        header: 'Utilisasi %',
        align: 'right',
        render: (r) => <span className="font-mono tabular-nums">{r.utilizationPct ? formatPercent(r.utilizationPct, locale, 2) : '—'}</span>,
      },
    ],
    [currency, decimals, locale, t.analytics.departmentFilterLabel],
  );

  const rootCauseColumns: Array<DataTableColumn<RootCauseItem>> = useMemo(
    () => [
      {
        key: 'dept',
        header: 'Unit / Akun',
        searchValue: (r) => `${r.departmentName} ${r.accountName} ${r.causeCategory}`,
        render: (r) => (
          <div>
            <p className="font-medium">{r.accountName}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {r.departmentName} · <span className="font-mono">{r.causeCategory}</span>
            </p>
          </div>
        ),
      },
      {
        key: 'epistemic',
        header: 'Status Epistemik',
        render: (r) => <span className="font-mono text-xs">{r.epistemicLabel}</span>,
      },
      {
        key: 'impact',
        header: 'Dampak Varians',
        align: 'right',
        render: (r) => (
          <span className="font-mono font-semibold tabular-nums">
            {formatCurrency(r.varianceImpactAmount, currency, locale, decimals)}
          </span>
        ),
      },
      {
        key: 'summary',
        header: 'Ringkasan Bukti',
        render: (r) => <span className="text-xs text-slate-600 dark:text-slate-300">{r.evidenceSummary}</span>,
      },
    ],
    [currency, decimals, locale],
  );

  const dqColumns: Array<DataTableColumn<DataQualityIssueItem>> = useMemo(
    () => [
      {
        key: 'category',
        header: 'Kategori',
        searchValue: (r) => `${r.category} ${r.affectedMetric}`,
        render: (r) => (
          <div>
            <p className="font-mono text-xs font-semibold">{r.category}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">{r.affectedMetric}</p>
          </div>
        ),
      },
      {
        key: 'severity',
        header: 'Severity',
        render: (r) => (
          <span className="font-mono text-xs font-semibold text-amber-700 dark:text-amber-400">
            {r.severity}
          </span>
        ),
      },
      {
        key: 'resolution',
        header: 'Rekomendasi Perbaikan',
        render: (r) => <span className="text-xs">{r.suggestedResolution}</span>,
      },
    ],
    [],
  );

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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t.analytics.reportsTitle}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{t.analytics.reportsSubtitle}</p>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <FormField id="rep-period" label={t.analytics.periodFilterLabel}>
            <Select id="rep-period" value={fiscalPeriod} onChange={(e) => setFiscalPeriod(e.target.value)}>
              <option value="ALL">{t.analytics.allPeriods}</option>
              {overview.filters.available_periods.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </Select>
          </FormField>

          <FormField id="rep-dept" label={t.analytics.departmentFilterLabel}>
            <Select id="rep-dept" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
              <option value="ALL">{t.analytics.allDepartments}</option>
              {overview.filters.available_departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          </FormField>

          <Button
            type="button"
            variant="secondary"
            disabled={!canExport || exporting}
            onClick={() => void handleExportCsv()}
          >
            <Download className="h-4 w-4" />
            {t.analytics.exportCsvButton}
          </Button>
        </div>
      </div>

      {!canExport ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">{t.analytics.exportForbiddenHint}</p>
      ) : null}

      <AnalyticsContextBanner dataOrigin={overview.data_origin} />

      {overview.data_origin === 'COMPANY_LEDGER_EMPTY' ? (
        <EmptyState title={t.analytics.emptyLedgerTitle} description={t.analytics.emptyLedgerDesc} />
      ) : (
        <>
          <Card>
            <CardHeader>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t.analytics.pnlTableTitle}
              </h2>
            </CardHeader>
            <CardContent>
              <DataTable
                data={overview.pnl_rows}
                columns={pnlColumns}
                getRowKey={(r) => r.lineCode}
                density={user?.table_density || 'compact'}
                pageSize={15}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t.analytics.deptTableTitle}
              </h2>
            </CardHeader>
            <CardContent>
              <DataTable
                data={overview.department_rows}
                columns={deptColumns}
                getRowKey={(r) => r.departmentId}
                density={user?.table_density || 'compact'}
                pageSize={10}
              />
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <Card>
              <CardHeader>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {t.analytics.rootCauseTitle}
                </h2>
              </CardHeader>
              <CardContent>
                <DataTable
                  data={overview.root_causes}
                  columns={rootCauseColumns}
                  getRowKey={(r) => r.id}
                  density={user?.table_density || 'compact'}
                  pageSize={6}
                />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {t.analytics.dataQualityTitle}
                </h2>
              </CardHeader>
              <CardContent>
                <DataTable
                  data={overview.data_quality_issues}
                  columns={dqColumns}
                  getRowKey={(r) => r.id}
                  density={user?.table_density || 'compact'}
                  pageSize={6}
                />
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
