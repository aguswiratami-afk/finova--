import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Calculator, Download, FileSpreadsheet, FileText, GitMerge, Plus} from 'lucide-react';
import {DataTable, type DataTableColumn} from '@/src/components/data-display/DataTable';
import {ModalDialog} from '@/src/components/dialogs/ModalDialog';
import {EmptyState, ErrorState} from '@/src/components/feedback/StatePanels';
import {useToast} from '@/src/components/feedback/ToastContext';
import {Button} from '@/src/components/ui/Button';
import {Card, CardContent, CardHeader} from '@/src/components/ui/Card';
import {FormField} from '@/src/components/ui/FormField';
import {Input} from '@/src/components/ui/Input';
import {Select} from '@/src/components/ui/Select';
import {PageSkeleton} from '@/src/components/ui/Skeleton';
import {AnalyticsContextBanner} from '@/src/features/analytics/AnalyticsContextBanner';
import {useAnalyticsOverview} from '@/src/features/analytics/useAnalyticsOverview';
import {useAuth} from '@/src/features/auth/AuthContext';
import {useI18n} from '@/src/i18n/I18nContext';
import {apiRequest} from '@/src/lib/api-client';
import {hasPermission} from '@/src/lib/authorization/permissions';
import {formatCurrency, formatPercent} from '@/src/lib/financial/decimal';
import type {
  DataQualityIssueItem,
  DepartmentPerformanceRow,
  ManagementPnlRow,
  RootCauseItem,
} from '@/src/types/analytics';
import type {
  ConsolidatedReportResult,
  ConsolidationGroupRecord,
  EliminationEntryRecord,
} from '@/src/types/operations';

const ELIM_NEXT_ACTION: Record<string, string[]> = {
  IDENTIFIED: ['MATCH'],
  MATCHED: ['REVIEW'],
  REVIEWED: ['ELIMINATE'],
  ELIMINATED: ['RECONCILE', 'REVERSE'],
  RECONCILED: ['PUBLISH', 'REVERSE'],
  PUBLISHED: ['REVERSE'],
  REVERSED: [],
};

export function ReportsVariancePage() {
  const {activeCompany, user, workspaceEpoch} = useAuth();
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

  const [activeTab, setActiveTab] = useState<'pnl' | 'consolidation' | 'formulas'>('pnl');
  const [exporting, setExporting] = useState<'csv' | 'xlsx' | 'pdf' | null>(null);

  // Consolidation state
  const [groups, setGroups] = useState<ConsolidationGroupRecord[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [consReport, setConsReport] = useState<ConsolidatedReportResult | null>(null);
  const [consLoading, setConsLoading] = useState(false);
  const [elimOpen, setElimOpen] = useState(false);
  const [elimForm, setElimForm] = useState({
    reporting_period: '2026-06',
    seller_company_id: '',
    buyer_company_id: '',
    intercompany_account_code: '4900-IC',
    reference_tx_id: '',
    category: 'MANAGEMENT_FEE' as EliminationEntryRecord['category'],
    transaction_currency: 'IDR',
    transaction_amount: '50000000',
    exchange_rate_used: '1',
  });

  // Formula calculator state
  const [formulaType, setFormulaType] = useState<'QUICK_RATIO' | 'BREAK_EVEN' | 'ROI'>('QUICK_RATIO');
  const [qrInput, setQrInput] = useState({
    cashAndEquivalents: '6420000000',
    marketableSecurities: '0',
    accountsReceivable: '4650000000',
    currentAssets: '15190000000',
    inventory: '4120000000',
    prepaidExpenses: '0',
    currentLiabilities: '8450000000',
  });
  const [bepInput, setBepInput] = useState({
    mode: 'SINGLE_UNIT' as 'SINGLE_UNIT' | 'REVENUE_RATIO' | 'MULTI_PRODUCT',
    fixedCosts: '970000000',
    sellingPricePerUnit: '150000',
    variableCostPerUnit: '90000',
    totalRevenue: '4500000000',
    totalVariableCosts: '2700000000',
  });
  const [roiInput, setRoiInput] = useState({
    mode: 'ANNUALIZED' as 'SIMPLE' | 'ANNUALIZED' | 'PROJECT' | 'OPERATIONAL',
    initialInvestment: '2000000000',
    netGain: '680000000',
    years: '1.5',
    netOperatingProfit: '680000000',
    investedCapital: '2000000000',
  });
  const [formulaResult, setFormulaResult] = useState<Record<string, unknown> | null>(null);
  const [evaluatingFormula, setEvaluatingFormula] = useState(false);

  const canExport = hasPermission(activeCompany?.permissions, 'report.export');
  const canApproveElim = hasPermission(activeCompany?.permissions, 'budget.approve');

  const loadConsolidation = useCallback(async () => {
    setConsLoading(true);
    try {
      const grpRes = await apiRequest<{groups: ConsolidationGroupRecord[]}>(
        '/api/analytics/consolidation/groups',
      );
      setGroups(grpRes.groups);
      const gid = selectedGroupId || grpRes.groups[0]?.id || '';
      if (gid) {
        setSelectedGroupId(gid);
        const rep = await apiRequest<ConsolidatedReportResult>(
          `/api/analytics/consolidation/report?group_id=${encodeURIComponent(gid)}&reporting_period=${encodeURIComponent(fiscalPeriod === 'ALL' ? '2026-06' : fiscalPeriod)}`,
        );
        setConsReport(rep);
        if (grpRes.groups[0]?.member_company_ids.length >= 2) {
          setElimForm((f) => ({
            ...f,
            seller_company_id: f.seller_company_id || grpRes.groups[0].member_company_ids[0],
            buyer_company_id: f.buyer_company_id || grpRes.groups[0].member_company_ids[1],
          }));
        }
      } else {
        setConsReport(null);
      }
    } catch {
      setConsReport(null);
    } finally {
      setConsLoading(false);
    }
  }, [fiscalPeriod, selectedGroupId]);

  useEffect(() => {
    if (activeTab === 'consolidation') {
      void loadConsolidation();
    }
  }, [activeTab, loadConsolidation, workspaceEpoch]);

  const downloadFile = async (
    format: 'csv' | 'xlsx' | 'pdf',
    reportType: 'MANAGEMENT_PNL' | 'CONSOLIDATED' = 'MANAGEMENT_PNL',
  ) => {
    setExporting(format);
    try {
      const qs = new URLSearchParams({
        fiscal_period: fiscalPeriod,
        department_id: departmentId,
      });
      if (format === 'pdf') {
        qs.set('report_type', reportType);
      }
      if (selectedGroupId && reportType === 'CONSOLIDATED') {
        qs.set('group_id', selectedGroupId);
      }
      const endpoint =
        format === 'csv'
          ? `/api/analytics/export?${qs.toString()}`
          : format === 'xlsx'
            ? `/api/analytics/export/xlsx?${qs.toString()}`
            : `/api/analytics/export/pdf?${qs.toString()}`;

      const response = await fetch(endpoint, {credentials: 'include'});
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {error?: {message?: string}} | null;
        throw new Error(body?.error?.message || t.errors.forbidden);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `finova-${(activeCompany?.company_code || 'report').toLowerCase()}-${reportType.toLowerCase()}.${format}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      pushToast({
        title: `${format.toUpperCase()} report exported.`,
        variant: 'success',
      });
    } catch (err) {
      pushToast({
        title: err instanceof Error ? err.message : t.errors.forbidden,
        variant: 'error',
      });
    } finally {
      setExporting(null);
    }
  };

  const handleCreateElimination = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGroupId) return;
    try {
      await apiRequest('/api/analytics/consolidation/eliminations', {
        method: 'POST',
        body: JSON.stringify({
          group_id: selectedGroupId,
          ...elimForm,
        }),
      });
      setElimOpen(false);
      await loadConsolidation();
      pushToast({title: 'Intercompany elimination identified.', variant: 'success'});
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    }
  };

  const handleElimTransition = async (entryId: string, action: string) => {
    try {
      await apiRequest(`/api/analytics/consolidation/eliminations/${entryId}/transition`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          reason: action === 'REVERSE' ? 'Adjustment reversal during consolidation close' : '',
        }),
      });
      await loadConsolidation();
      pushToast({title: `Elimination -> ${action}`, variant: 'success'});
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    }
  };

  const handleEvaluateFormula = async () => {
    setEvaluatingFormula(true);
    try {
      const payload =
        formulaType === 'QUICK_RATIO'
          ? qrInput
          : formulaType === 'BREAK_EVEN'
            ? bepInput
            : roiInput;
      const result = await apiRequest<Record<string, unknown>>('/api/analytics/formulas/evaluate', {
        method: 'POST',
        body: JSON.stringify({formula: formulaType, payload}),
      });
      setFormulaResult(result);
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Formula error', variant: 'error'});
    } finally {
      setEvaluatingFormula(false);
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

        <div className="flex flex-wrap items-end gap-2">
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
            disabled={!canExport || exporting !== null}
            onClick={() => void downloadFile('csv')}
          >
            <Download className="h-4 w-4" />
            {t.analytics.exportCsvButton}
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={!canExport || exporting !== null}
            onClick={() =>
              void downloadFile('xlsx', activeTab === 'consolidation' ? 'CONSOLIDATED' : 'MANAGEMENT_PNL')
            }
          >
            <FileSpreadsheet className="h-4 w-4" />
            XLSX
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={!canExport || exporting !== null}
            onClick={() =>
              void downloadFile('pdf', activeTab === 'consolidation' ? 'CONSOLIDATED' : 'MANAGEMENT_PNL')
            }
          >
            <FileText className="h-4 w-4" />
            PDF
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
        <Button
          size="sm"
          variant={activeTab === 'pnl' ? 'primary' : 'outline'}
          onClick={() => setActiveTab('pnl')}
        >
          Management P&L & Variance
        </Button>
        <Button
          size="sm"
          variant={activeTab === 'consolidation' ? 'primary' : 'outline'}
          onClick={() => setActiveTab('consolidation')}
        >
          <GitMerge className="h-3.5 w-3.5" />
          Consolidation & Eliminations
        </Button>
        <Button
          size="sm"
          variant={activeTab === 'formulas' ? 'primary' : 'outline'}
          onClick={() => setActiveTab('formulas')}
        >
          <Calculator className="h-3.5 w-3.5" />
          Financial Formula Engine (QR / BEP / ROI)
        </Button>
      </div>

      {!canExport ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">{t.analytics.exportForbiddenHint}</p>
      ) : null}

      {activeTab === 'pnl' ? (
        <>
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
        </>
      ) : activeTab === 'consolidation' ? (
        <div className="space-y-6">
          {consLoading ? (
            <PageSkeleton />
          ) : !consReport ? (
            <EmptyState
              title="No Accessible Consolidation Group"
              description="Multi-company consolidation requires active membership in every member company of the group."
            />
          ) : (
            <>
              <Card>
                <CardHeader className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold">
                      {consReport.group.group_code} — {consReport.group.group_name}
                    </h2>
                    <p className="font-mono text-xs text-slate-500">
                      Reporting: {consReport.reporting_currency} · Reconciled: {String(consReport.reconciled)} (Diff {consReport.reconciliation_difference})
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Select
                      value={selectedGroupId}
                      onChange={(e) => setSelectedGroupId(e.target.value)}
                    >
                      {groups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.group_code} — {g.group_name}
                        </option>
                      ))}
                    </Select>
                    {canApproveElim ? (
                      <Button size="sm" variant="primary" onClick={() => setElimOpen(true)}>
                        <Plus className="h-3.5 w-3.5" />
                        Identify IC Elimination
                      </Button>
                    ) : null}
                  </div>
                </CardHeader>
                <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                    <p className="text-xs font-semibold text-slate-500">Pre-Elimination Total</p>
                    <p className="mt-1 font-mono text-sm">
                      Rev: {formatCurrency(consReport.pre_elimination_totals.revenue, consReport.reporting_currency, locale, 0)}
                    </p>
                    <p className="font-mono text-sm">
                      Exp: {formatCurrency(consReport.pre_elimination_totals.expense, consReport.reporting_currency, locale, 0)}
                    </p>
                    <p className="mt-1 font-mono text-base font-bold">
                      EBITDA: {formatCurrency(consReport.pre_elimination_totals.ebitda, consReport.reporting_currency, locale, 0)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                    <p className="text-xs font-semibold text-slate-500">Elimination Adjustments</p>
                    <p className="mt-1 font-mono text-sm text-amber-700 dark:text-amber-400">
                      Rev Elim: -{formatCurrency(consReport.elimination_adjustments.revenue_eliminated, consReport.reporting_currency, locale, 0)}
                    </p>
                    <p className="font-mono text-sm text-amber-700 dark:text-amber-400">
                      Exp Elim: -{formatCurrency(consReport.elimination_adjustments.expense_eliminated, consReport.reporting_currency, locale, 0)}
                    </p>
                    <p className="mt-1 font-mono text-xs text-slate-500">
                      Active Entries: {consReport.elimination_adjustments.active_elimination_count}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                    <p className="text-xs font-semibold text-slate-500">Post-Elimination Consolidated</p>
                    <p className="mt-1 font-mono text-sm">
                      Rev: {formatCurrency(consReport.post_elimination_totals.revenue, consReport.reporting_currency, locale, 0)}
                    </p>
                    <p className="font-mono text-sm">
                      Exp: {formatCurrency(consReport.post_elimination_totals.expense, consReport.reporting_currency, locale, 0)}
                    </p>
                    <p className="mt-1 font-mono text-base font-bold text-emerald-700 dark:text-emerald-400">
                      EBITDA: {formatCurrency(consReport.post_elimination_totals.ebitda, consReport.reporting_currency, locale, 0)}
                    </p>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <h2 className="text-sm font-semibold">Intercompany Elimination Register & Workflow</h2>
                </CardHeader>
                <CardContent>
                  <DataTable
                    data={consReport.entries}
                    getRowKey={(r) => r.id}
                    density={user?.table_density || 'compact'}
                    columns={[
                      {
                        key: 'pair',
                        header: 'Seller -> Buyer',
                        searchValue: (r) => `${r.reference_tx_id} ${r.seller_company_code} ${r.buyer_company_code}`,
                        render: (r) => (
                          <div>
                            <p className="font-mono font-semibold">
                              {r.seller_company_code} → {r.buyer_company_code}
                            </p>
                            <p className="text-xs text-slate-500">
                              {r.reference_tx_id} · {r.category} · {r.intercompany_account_code}
                            </p>
                          </div>
                        ),
                      },
                      {
                        key: 'amt',
                        header: 'Reporting Amount',
                        align: 'right',
                        render: (r) => (
                          <span className="font-mono font-semibold tabular-nums">
                            {formatCurrency(r.eliminated_amount_reporting, r.reporting_currency, locale, 0)}
                          </span>
                        ),
                      },
                      {
                        key: 'status',
                        header: 'Workflow Status',
                        render: (r) => <span className="font-mono text-xs font-semibold">{r.status}</span>,
                      },
                      {
                        key: 'act',
                        header: 'Workflow Actions',
                        align: 'right',
                        render: (r) =>
                          canApproveElim ? (
                            <div className="flex justify-end gap-1.5">
                              {(ELIM_NEXT_ACTION[r.status] || []).map((act) => (
                                <Button
                                  key={act}
                                  size="sm"
                                  variant={act === 'REVERSE' ? 'ghost' : 'outline'}
                                  onClick={() => void handleElimTransition(r.id, act)}
                                >
                                  {act}
                                </Button>
                              ))}
                            </div>
                          ) : null,
                      },
                    ]}
                  />
                </CardContent>
              </Card>
            </>
          )}
        </div>
      ) : (
        <Card>
          <CardHeader className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold">
                Runtime Financial Formulas Calculator (decimal.js · v2.0.0)
              </h2>
              <p className="text-xs text-slate-500">
                Evaluate Quick Ratio, Break-Even Point (Single Unit / Revenue Ratio), and ROI (Simple / Annualized / Operational) with transparent edge-case handling.
              </p>
            </div>
            <Select
              value={formulaType}
              onChange={(e) => {
                setFormulaType(e.target.value as 'QUICK_RATIO' | 'BREAK_EVEN' | 'ROI');
                setFormulaResult(null);
              }}
            >
              <option value="QUICK_RATIO">Quick Ratio (Acid-Test)</option>
              <option value="BREAK_EVEN">Break-Even Point (BEP)</option>
              <option value="ROI">Return on Investment (ROI)</option>
            </Select>
          </CardHeader>
          <CardContent className="space-y-4">
            {formulaType === 'QUICK_RATIO' ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <FormField id="qr-cash" label="Cash & Equivalents">
                  <Input
                    id="qr-cash"
                    value={qrInput.cashAndEquivalents}
                    onChange={(e) => setQrInput({...qrInput, cashAndEquivalents: e.target.value})}
                  />
                </FormField>
                <FormField id="qr-ar" label="Accounts Receivable">
                  <Input
                    id="qr-ar"
                    value={qrInput.accountsReceivable}
                    onChange={(e) => setQrInput({...qrInput, accountsReceivable: e.target.value})}
                  />
                </FormField>
                <FormField id="qr-cl" label="Current Liabilities">
                  <Input
                    id="qr-cl"
                    value={qrInput.currentLiabilities}
                    onChange={(e) => setQrInput({...qrInput, currentLiabilities: e.target.value})}
                  />
                </FormField>
              </div>
            ) : formulaType === 'BREAK_EVEN' ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <FormField id="bep-mode" label="Mode">
                  <Select
                    id="bep-mode"
                    value={bepInput.mode}
                    onChange={(e) =>
                      setBepInput({
                        ...bepInput,
                        mode: e.target.value as 'SINGLE_UNIT' | 'REVENUE_RATIO',
                      })
                    }
                  >
                    <option value="SINGLE_UNIT">SINGLE_UNIT</option>
                    <option value="REVENUE_RATIO">REVENUE_RATIO</option>
                  </Select>
                </FormField>
                <FormField id="bep-fc" label="Fixed Costs">
                  <Input
                    id="bep-fc"
                    value={bepInput.fixedCosts}
                    onChange={(e) => setBepInput({...bepInput, fixedCosts: e.target.value})}
                  />
                </FormField>
                <FormField id="bep-p" label={bepInput.mode === 'SINGLE_UNIT' ? 'Selling Price / Unit' : 'Total Revenue'}>
                  <Input
                    id="bep-p"
                    value={bepInput.mode === 'SINGLE_UNIT' ? bepInput.sellingPricePerUnit : bepInput.totalRevenue}
                    onChange={(e) =>
                      setBepInput(
                        bepInput.mode === 'SINGLE_UNIT'
                          ? {...bepInput, sellingPricePerUnit: e.target.value}
                          : {...bepInput, totalRevenue: e.target.value},
                      )
                    }
                  />
                </FormField>
                <FormField id="bep-v" label={bepInput.mode === 'SINGLE_UNIT' ? 'Variable Cost / Unit' : 'Total Variable Cost'}>
                  <Input
                    id="bep-v"
                    value={bepInput.mode === 'SINGLE_UNIT' ? bepInput.variableCostPerUnit : bepInput.totalVariableCosts}
                    onChange={(e) =>
                      setBepInput(
                        bepInput.mode === 'SINGLE_UNIT'
                          ? {...bepInput, variableCostPerUnit: e.target.value}
                          : {...bepInput, totalVariableCosts: e.target.value},
                      )
                    }
                  />
                </FormField>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <FormField id="roi-mode" label="ROI Mode">
                  <Select
                    id="roi-mode"
                    value={roiInput.mode}
                    onChange={(e) =>
                      setRoiInput({
                        ...roiInput,
                        mode: e.target.value as 'SIMPLE' | 'ANNUALIZED' | 'PROJECT' | 'OPERATIONAL',
                      })
                    }
                  >
                    <option value="SIMPLE">SIMPLE</option>
                    <option value="ANNUALIZED">ANNUALIZED</option>
                    <option value="PROJECT">PROJECT</option>
                    <option value="OPERATIONAL">OPERATIONAL</option>
                  </Select>
                </FormField>
                <FormField id="roi-inv" label="Investment / Capital">
                  <Input
                    id="roi-inv"
                    value={roiInput.initialInvestment}
                    onChange={(e) =>
                      setRoiInput({
                        ...roiInput,
                        initialInvestment: e.target.value,
                        investedCapital: e.target.value,
                      })
                    }
                  />
                </FormField>
                <FormField id="roi-gain" label="Net Gain / Operating Profit">
                  <Input
                    id="roi-gain"
                    value={roiInput.netGain}
                    onChange={(e) =>
                      setRoiInput({
                        ...roiInput,
                        netGain: e.target.value,
                        netOperatingProfit: e.target.value,
                      })
                    }
                  />
                </FormField>
                <FormField id="roi-yrs" label="Years (for Annualized)">
                  <Input
                    id="roi-yrs"
                    value={roiInput.years}
                    onChange={(e) => setRoiInput({...roiInput, years: e.target.value})}
                  />
                </FormField>
              </div>
            )}

            <Button variant="primary" loading={evaluatingFormula} onClick={() => void handleEvaluateFormula()}>
              Evaluate Formula
            </Button>

            {formulaResult ? (
              <pre className="overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-4 font-mono text-xs dark:border-slate-800 dark:bg-slate-950">
                {JSON.stringify(formulaResult, null, 2)}
              </pre>
            ) : null}
          </CardContent>
        </Card>
      )}

      <ModalDialog open={elimOpen} onClose={() => setElimOpen(false)} title="Identify Intercompany Elimination">
        <form onSubmit={(e) => void handleCreateElimination(e)} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <FormField id="el-ref" label="Reference Tx ID" required>
              <Input
                id="el-ref"
                value={elimForm.reference_tx_id}
                onChange={(e) => setElimForm((f) => ({...f, reference_tx_id: e.target.value}))}
                placeholder="IC-INV-2026-06"
                required
              />
            </FormField>
            <FormField id="el-amt" label="Amount" required>
              <Input
                id="el-amt"
                value={elimForm.transaction_amount}
                onChange={(e) => setElimForm((f) => ({...f, transaction_amount: e.target.value}))}
                required
              />
            </FormField>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <FormField id="el-cat" label="Category">
              <Select
                id="el-cat"
                value={elimForm.category}
                onChange={(e) =>
                  setElimForm((f) => ({
                    ...f,
                    category: e.target.value as EliminationEntryRecord['category'],
                  }))
                }
              >
                <option value="REVENUE_COGS">REVENUE_COGS</option>
                <option value="MANAGEMENT_FEE">MANAGEMENT_FEE</option>
                <option value="INTEREST">INTEREST</option>
                <option value="RECEIVABLE_PAYABLE">RECEIVABLE_PAYABLE</option>
              </Select>
            </FormField>
            <FormField id="el-fp" label="Reporting Period" required>
              <Input
                id="el-fp"
                value={elimForm.reporting_period}
                onChange={(e) => setElimForm((f) => ({...f, reporting_period: e.target.value}))}
                required
              />
            </FormField>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setElimOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Create Elimination</Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
