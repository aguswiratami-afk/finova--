import React, {useMemo, useState} from 'react';
import {EmptyState, ErrorState} from '@/src/components/feedback/StatePanels';
import {useToast} from '@/src/components/feedback/ToastContext';
import {Button} from '@/src/components/ui/Button';
import {Card, CardContent, CardHeader} from '@/src/components/ui/Card';
import {FormField} from '@/src/components/ui/FormField';
import {Input} from '@/src/components/ui/Input';
import {Select} from '@/src/components/ui/Select';
import {PageSkeleton} from '@/src/components/ui/Skeleton';
import {Textarea} from '@/src/components/ui/Textarea';
import {AnalyticsContextBanner} from '@/src/features/analytics/AnalyticsContextBanner';
import {useAnalyticsOverview} from '@/src/features/analytics/useAnalyticsOverview';
import {useAuth} from '@/src/features/auth/AuthContext';
import {useI18n} from '@/src/i18n/I18nContext';
import {evaluateIndustryKpis, INDUSTRY_KPI_CATALOG} from '@/src/lib/analytics/industry-kpis';
import {apiRequest, ApiClientError} from '@/src/lib/api-client';
import {hasPermission} from '@/src/lib/authorization/permissions';
import {formatCurrency, sumMoney} from '@/src/lib/financial/decimal';
import type {
  ActionPlanStatus,
  AiAssistantStructuredOutput,
  ManagementActionPlanItem,
} from '@/src/types/analytics';

interface IndustryAndIntelligencePageProps {
  mode: 'industry' | 'intelligence';
}

export function IndustryAndIntelligencePage({mode}: IndustryAndIntelligencePageProps) {
  const {activeCompany} = useAuth();
  const {locale, t} = useI18n();
  const {pushToast} = useToast();
  const {overview, loading, error, refresh} = useAnalyticsOverview('CFO');

  // 13-Industry Catalog State
  const [selectedIndustry, setSelectedIndustry] = useState<string>('IND-MFG');
  const [unitsProduced, setUnitsProduced] = useState<string>('48000');
  const [capacityUnits, setCapacityUnits] = useState<string>('60000');
  const [storeCount, setStoreCount] = useState<string>('24');
  const [mrrValue, setMrrValue] = useState<string>('1200000000');
  const [activeCustomers, setActiveCustomers] = useState<string>('420');
  const [churnedCustomers, setChurnedCustomers] = useState<string>('9');
  const [shipmentsCount, setShipmentsCount] = useState<string>('14500');
  const [occupiedRooms, setOccupiedRooms] = useState<string>('2100');
  const [availableRooms, setAvailableRooms] = useState<string>('3000');

  // Action Plan Creation State
  const [actionTitle, setActionTitle] = useState('');
  const [actionMetric, setActionMetric] = useState('COGS Material Variance');
  const [actionOwner, setActionOwner] = useState('VP Procurement');
  const [actionDueDate, setActionDueDate] = useState('2026-08-31');
  const [actionPriority, setActionPriority] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'>('HIGH');
  const [actionImpact, setActionImpact] = useState('150000000');
  const [actionDescription, setActionDescription] = useState('');
  const [savingAction, setSavingAction] = useState(false);

  // AI Assistant State
  const [aiQuestion, setAiQuestion] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiAnswer, setAiAnswer] = useState<AiAssistantStructuredOutput | null>(null);

  const canManageIntelligence = hasPermission(activeCompany?.permissions, 'intelligence.manage');
  const canReadIntelligence = hasPermission(activeCompany?.permissions, 'intelligence.read');

  const industryResults = useMemo(() => {
    const revRow = overview?.pnl_rows.find((r) => r.lineCode === 'REV_OPERATING');
    const cogsMat = overview?.pnl_rows.find((r) => r.lineCode === 'COGS_MATERIAL');
    const cogsLab = overview?.pnl_rows.find((r) => r.lineCode === 'COGS_LABOR');
    const opexPer = overview?.pnl_rows.find((r) => r.lineCode === 'OPEX_PERSONNEL');
    const opexGa = overview?.pnl_rows.find((r) => r.lineCode === 'OPEX_GA');

    const revenue = revRow?.actualAmount || '0';
    const cogs = sumMoney([cogsMat?.actualAmount || '0', cogsLab?.actualAmount || '0'], 4);
    const opex = sumMoney([opexPer?.actualAmount || '0', opexGa?.actualAmount || '0'], 4);

    return evaluateIndustryKpis(selectedIndustry, {
      revenue,
      cogs,
      opex,
      units_produced: unitsProduced || undefined,
      capacity_units: capacityUnits || undefined,
      store_count: storeCount || undefined,
      mrr: mrrValue || undefined,
      active_customers: activeCustomers || undefined,
      churned_customers: churnedCustomers || undefined,
      shipments_count: shipmentsCount || undefined,
      occupied_rooms: occupiedRooms || undefined,
      available_rooms: availableRooms || undefined,
    });
  }, [
    overview,
    selectedIndustry,
    unitsProduced,
    capacityUnits,
    storeCount,
    mrrValue,
    activeCustomers,
    churnedCustomers,
    shipmentsCount,
    occupiedRooms,
    availableRooms,
  ]);

  const handleCreateAction = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAction(true);
    try {
      await apiRequest<ManagementActionPlanItem>('/api/analytics/actions', {
        method: 'POST',
        body: JSON.stringify({
          action_title: actionTitle,
          description: actionDescription,
          related_metric: actionMetric,
          owner_name: actionOwner,
          due_date: actionDueDate,
          priority: actionPriority,
          expected_financial_impact: actionImpact,
        }),
      });
      setActionTitle('');
      setActionDescription('');
      pushToast({
        title: locale === 'id' ? 'Rencana tindakan berhasil dibuat.' : 'Action plan created.',
        variant: 'success',
      });
      await refresh();
    } catch (err) {
      pushToast({
        title: err instanceof ApiClientError ? err.message : t.errors.forbidden,
        variant: 'error',
      });
    } finally {
      setSavingAction(false);
    }
  };

  const handleUpdateActionStatus = async (actionId: string, nextStatus: ActionPlanStatus) => {
    try {
      await apiRequest<ManagementActionPlanItem>(`/api/analytics/actions/${actionId}`, {
        method: 'PATCH',
        body: JSON.stringify({status: nextStatus}),
      });
      pushToast({
        title: locale === 'id' ? `Status diperbarui ke ${nextStatus}` : `Status updated to ${nextStatus}`,
        variant: 'success',
      });
      await refresh();
    } catch (err) {
      pushToast({
        title: err instanceof ApiClientError ? err.message : t.errors.forbidden,
        variant: 'error',
      });
    }
  };

  const handleAskAi = async (e: React.FormEvent) => {
    e.preventDefault();
    setAiLoading(true);
    setAiError(null);
    try {
      const response = await apiRequest<AiAssistantStructuredOutput>('/api/analytics/ai-assistant', {
        method: 'POST',
        body: JSON.stringify({
          question: aiQuestion,
          locale,
        }),
      });
      setAiAnswer(response);
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : t.common.errorTitle;
      setAiError(msg);
      setAiAnswer(null);
    } finally {
      setAiLoading(false);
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
  const industryEntries = Object.values(INDUSTRY_KPI_CATALOG);

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          {mode === 'industry' ? t.analytics.industryTitle : t.analytics.intelligenceTitle}
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          {mode === 'industry' ? t.analytics.industrySubtitle : t.analytics.intelligenceSubtitle}
        </p>
      </div>

      <AnalyticsContextBanner dataOrigin={overview.data_origin} />

      {mode === 'industry' ? (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t.analytics.industryTitle}
              </h2>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
                <FormField id="ind-select" label={locale === 'id' ? 'Templat Industri' : 'Industry Template'}>
                  <Select
                    id="ind-select"
                    value={selectedIndustry}
                    onChange={(e) => setSelectedIndustry(e.target.value)}
                  >
                    {industryEntries.map((ind) => (
                      <option key={ind.industryCode} value={ind.industryCode}>
                        {ind.industryCode} · {locale === 'id' ? ind.nameId : ind.nameEn}
                      </option>
                    ))}
                  </Select>
                </FormField>

                <FormField id="ind-units" label="Units Produced">
                  <Input
                    id="ind-units"
                    className="font-mono tabular-nums"
                    value={unitsProduced}
                    onChange={(e) => setUnitsProduced(e.target.value)}
                  />
                </FormField>

                <FormField id="ind-cap" label="Capacity Units">
                  <Input
                    id="ind-cap"
                    className="font-mono tabular-nums"
                    value={capacityUnits}
                    onChange={(e) => setCapacityUnits(e.target.value)}
                  />
                </FormField>

                <FormField id="ind-stores" label="Store Count">
                  <Input
                    id="ind-stores"
                    className="font-mono tabular-nums"
                    value={storeCount}
                    onChange={(e) => setStoreCount(e.target.value)}
                  />
                </FormField>

                <FormField id="ind-mrr" label="MRR (SaaS)">
                  <Input
                    id="ind-mrr"
                    className="font-mono tabular-nums"
                    value={mrrValue}
                    onChange={(e) => setMrrValue(e.target.value)}
                  />
                </FormField>

                <FormField id="ind-cust" label="Active Customers">
                  <Input
                    id="ind-cust"
                    className="font-mono tabular-nums"
                    value={activeCustomers}
                    onChange={(e) => setActiveCustomers(e.target.value)}
                  />
                </FormField>

                <FormField id="ind-churn" label="Churned Customers">
                  <Input
                    id="ind-churn"
                    className="font-mono tabular-nums"
                    value={churnedCustomers}
                    onChange={(e) => setChurnedCustomers(e.target.value)}
                  />
                </FormField>

                <FormField id="ind-ship" label="Shipments Count">
                  <Input
                    id="ind-ship"
                    className="font-mono tabular-nums"
                    value={shipmentsCount}
                    onChange={(e) => setShipmentsCount(e.target.value)}
                  />
                </FormField>

                <FormField id="ind-occ" label="Occupied Rooms">
                  <Input
                    id="ind-occ"
                    className="font-mono tabular-nums"
                    value={occupiedRooms}
                    onChange={(e) => setOccupiedRooms(e.target.value)}
                  />
                </FormField>

                <FormField id="ind-avail-rooms" label="Available Rooms">
                  <Input
                    id="ind-avail-rooms"
                    className="font-mono tabular-nums"
                    value={availableRooms}
                    onChange={(e) => setAvailableRooms(e.target.value)}
                  />
                </FormField>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {industryResults.map((item) => (
                  <div
                    key={item.kpiCode}
                    className="rounded-lg border border-slate-200 p-4 dark:border-slate-800"
                  >
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono font-semibold">{item.kpiCode}</span>
                      <span className="font-mono">{item.status}</span>
                    </div>
                    <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">
                      {locale === 'id' ? item.nameId : item.nameEn}
                    </p>
                    <p className="mt-2 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                      {item.value === null
                        ? '—'
                        : item.unit === 'CURRENCY'
                          ? formatCurrency(item.value, currency, locale, decimals)
                          : item.unit === 'PCT'
                            ? `${item.value}%`
                            : item.value}
                    </p>
                    <p className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {item.formula}
                    </p>
                    <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">{item.caveat}</p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Risk Alerts & Macro Exposure */}
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <Card>
              <CardHeader>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {t.analytics.riskAlertsTitle}
                </h2>
              </CardHeader>
              <CardContent className="space-y-3">
                {overview.risk_alerts.length === 0 ? (
                  <EmptyState
                    title={locale === 'id' ? 'Tidak Ada Risiko Aktif' : 'No Active Risk Alerts'}
                    description={
                      locale === 'id'
                        ? 'Seluruh indikator berada dalam batas ambang kebijakan perusahaan.'
                        : 'All monitored metrics remain within policy thresholds.'
                    }
                  />
                ) : (
                  overview.risk_alerts.map((alert) => (
                    <div
                      key={alert.id}
                      className="rounded-lg border border-slate-200 p-3.5 text-xs dark:border-slate-800"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-rose-700 dark:text-rose-400">
                          {alert.severity} · {alert.detectionRuleCode}
                        </span>
                        <span className="font-mono text-slate-500 dark:text-slate-400">
                          {alert.period}
                        </span>
                      </div>
                      <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">
                        {alert.affectedMetric}
                      </p>
                      <p className="mt-1 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        Observed: {alert.observedValue} · Threshold: {alert.thresholdValue}
                      </p>
                      <p className="mt-1.5 text-slate-600 dark:text-slate-400">
                        {alert.recommendedAction}
                      </p>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {t.analytics.macroTitle}
                </h2>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {overview.macro_indicators.map((ind) => (
                    <div
                      key={ind.indicatorCode}
                      className="rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800"
                    >
                      <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {ind.indicatorCode}
                      </p>
                      <p className="mt-0.5 font-medium text-slate-900 dark:text-white">
                        {ind.indicatorName}
                      </p>
                      <p className="mt-1.5 font-mono text-base font-bold tabular-nums text-slate-900 dark:text-white">
                        {ind.observedValue} {ind.unit}
                      </p>
                      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        {ind.officialSourceName} · {ind.observationDate}
                      </p>
                    </div>
                  ))}
                </div>

                {overview.macro_exposures.length > 0 ? (
                  <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                    {overview.macro_exposures.map((exp) => (
                      <div
                        key={exp.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800"
                      >
                        <div>
                          <p className="font-semibold text-slate-900 dark:text-white">
                            {exp.exposureName}
                          </p>
                          <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {exp.exposureCode} · Hedge: {Number(exp.hedgingCoveragePct) * 100}% ·{' '}
                            {exp.mitigationStatus}
                          </p>
                        </div>
                        <div className="text-right font-mono tabular-nums">
                          <p className="font-semibold text-rose-700 dark:text-rose-400">
                            Shock +10%: {formatCurrency(exp.estimatedImpactOn10PctShock, currency, locale, decimals)}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </CardContent>
            </Card>
          </div>

          {/* Action Plans Workflow */}
          <Card>
            <CardHeader>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t.analytics.actionPlansTitle}
              </h2>
            </CardHeader>
            <CardContent className="space-y-6">
              {canManageIntelligence ? (
                <form
                  onSubmit={(e) => void handleCreateAction(e)}
                  className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 p-4 md:grid-cols-3 dark:border-slate-800"
                >
                  <FormField id="act-title" label="Judul Rencana Tindakan">
                    <Input
                      id="act-title"
                      required
                      value={actionTitle}
                      onChange={(e) => setActionTitle(e.target.value)}
                      placeholder="Contoh: Efisiensi Biaya Utilitas Plant"
                    />
                  </FormField>
                  <FormField id="act-metric" label="Metrik Terdampak">
                    <Input
                      id="act-metric"
                      required
                      value={actionMetric}
                      onChange={(e) => setActionMetric(e.target.value)}
                    />
                  </FormField>
                  <FormField id="act-owner" label="Penanggung Jawab (Owner)">
                    <Input
                      id="act-owner"
                      required
                      value={actionOwner}
                      onChange={(e) => setActionOwner(e.target.value)}
                    />
                  </FormField>
                  <FormField id="act-due" label="Batas Waktu (YYYY-MM-DD)">
                    <Input
                      id="act-due"
                      required
                      value={actionDueDate}
                      onChange={(e) => setActionDueDate(e.target.value)}
                    />
                  </FormField>
                  <FormField id="act-prio" label="Prioritas">
                    <Select
                      id="act-prio"
                      value={actionPriority}
                      onChange={(e) =>
                        setActionPriority(e.target.value as 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL')
                      }
                    >
                      <option value="LOW">LOW</option>
                      <option value="MEDIUM">MEDIUM</option>
                      <option value="HIGH">HIGH</option>
                      <option value="CRITICAL">CRITICAL</option>
                    </Select>
                  </FormField>
                  <FormField id="act-impact" label={`Estimasi Dampak (${currency})`}>
                    <Input
                      id="act-impact"
                      required
                      className="font-mono tabular-nums"
                      value={actionImpact}
                      onChange={(e) => setActionImpact(e.target.value)}
                    />
                  </FormField>
                  <div className="md:col-span-3">
                    <FormField id="act-desc" label="Deskripsi Tindakan">
                      <Textarea
                        id="act-desc"
                        required
                        value={actionDescription}
                        onChange={(e) => setActionDescription(e.target.value)}
                      />
                    </FormField>
                  </div>
                  <div className="md:col-span-3">
                    <Button type="submit" loading={savingAction}>
                      {t.analytics.createActionButton}
                    </Button>
                  </div>
                </form>
              ) : null}

              <div className="space-y-3">
                {overview.action_plans.length === 0 ? (
                  <EmptyState
                    title={locale === 'id' ? 'Belum Ada Rencana Tindakan' : 'No Action Plans Yet'}
                    description={
                      locale === 'id'
                        ? 'Buat rencana tindakan dari risiko terdeteksi untuk melacak tanggung jawab dan dampak.'
                        : 'Create an action plan from detected risks to track ownership and impact.'
                    }
                  />
                ) : (
                  overview.action_plans.map((plan) => (
                    <div
                      key={plan.id}
                      className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 p-4 text-xs dark:border-slate-800"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          <span>{plan.id}</span>
                          <span>·</span>
                          <span>{plan.priority}</span>
                          <span>·</span>
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {plan.status}
                          </span>
                        </div>
                        <p className="text-sm font-semibold text-slate-900 dark:text-white">
                          {plan.actionTitle}
                        </p>
                        <p className="text-slate-600 dark:text-slate-400">{plan.description}</p>
                        <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          Owner: {plan.ownerName} · Due: {plan.dueDate} · Expected Impact:{' '}
                          {formatCurrency(plan.expectedFinancialImpact, plan.currencyCode, locale, decimals)}
                        </p>
                      </div>

                      {canManageIntelligence ? (
                        <div className="flex flex-wrap gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleUpdateActionStatus(plan.id, 'IN_PROGRESS')}
                          >
                            IN_PROGRESS
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void handleUpdateActionStatus(plan.id, 'COMPLETED')}
                          >
                            COMPLETED
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  ))
                )}
              </div>
            </CardContent>
          </Card>

          {/* FINOVA AI Decision Support Assistant (Gemini) */}
          <Card>
            <CardHeader>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t.analytics.aiAssistantTitle}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {t.analytics.aiAssistantSubtitle}
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              <form onSubmit={(e) => void handleAskAi(e)} className="space-y-3">
                <FormField id="ai-question" label={locale === 'id' ? 'Pertanyaan Manajemen' : 'Management Question'}>
                  <Textarea
                    id="ai-question"
                    required
                    value={aiQuestion}
                    onChange={(e) => setAiQuestion(e.target.value)}
                    placeholder={t.analytics.aiQuestionPlaceholder}
                  />
                </FormField>
                <Button type="submit" loading={aiLoading} disabled={!canReadIntelligence}>
                  {t.analytics.aiAskButton}
                </Button>
              </form>

              {aiError ? (
                <div className="rounded-lg border border-amber-300 bg-amber-50/70 p-3 text-xs text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-200">
                  {aiError}
                </div>
              ) : null}

              {aiAnswer ? (
                <div className="space-y-4 border-t border-slate-200 pt-4 text-xs dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    <span>
                      Model: {aiAnswer.model_name} · {aiAnswer.prompt_version}
                    </span>
                    <span>Confidence: {aiAnswer.confidence}</span>
                  </div>

                  <div>
                    <h3 className="font-semibold text-slate-900 dark:text-white">
                      {locale === 'id' ? '1. Fakta Terobservasi' : '1. Observed Facts'}
                    </h3>
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-slate-700 dark:text-slate-300">
                      {aiAnswer.observed_facts.map((fact, idx) => (
                        <li key={idx}>{fact}</li>
                      ))}
                    </ul>
                  </div>

                  <div>
                    <h3 className="font-semibold text-slate-900 dark:text-white">
                      {locale === 'id' ? '2. Interpretasi Analitis' : '2. Analytical Interpretation'}
                    </h3>
                    <p className="mt-1 text-slate-700 dark:text-slate-300">{aiAnswer.interpretation}</p>
                  </div>

                  <div>
                    <h3 className="font-semibold text-amber-800 dark:text-amber-400">
                      {locale === 'id' ? '3. Keterbatasan & Batasan Data' : '3. Data Limitations'}
                    </h3>
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-amber-900 dark:text-amber-300">
                      {aiAnswer.data_limitations.map((lim, idx) => (
                        <li key={idx}>{lim}</li>
                      ))}
                    </ul>
                  </div>

                  <div>
                    <h3 className="font-semibold text-slate-900 dark:text-white">
                      {locale === 'id' ? '4. Rekomendasi Tindakan' : '4. Recommended Actions'}
                    </h3>
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-slate-700 dark:text-slate-300">
                      {aiAnswer.recommended_actions.map((act, idx) => (
                        <li key={idx}>{act}</li>
                      ))}
                    </ul>
                  </div>

                  <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    Cited Sources: {aiAnswer.cited_sources.join(', ') || 'None'}
                  </p>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
