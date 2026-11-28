import React, {useCallback, useEffect, useState} from 'react';
import {CalendarClock, Coins, Lock, Plus, Trash2} from 'lucide-react';
import {DataTable, type DataTableColumn} from '@/src/components/data-display/DataTable';
import {ModalDialog} from '@/src/components/dialogs/ModalDialog';
import {ErrorState} from '@/src/components/feedback/StatePanels';
import {useToast} from '@/src/components/feedback/ToastContext';
import {Button} from '@/src/components/ui/Button';
import {Card, CardContent, CardHeader} from '@/src/components/ui/Card';
import {FormField} from '@/src/components/ui/FormField';
import {Input} from '@/src/components/ui/Input';
import {Select} from '@/src/components/ui/Select';
import {PageSkeleton} from '@/src/components/ui/Skeleton';
import {useAuth} from '@/src/features/auth/AuthContext';
import {useI18n} from '@/src/i18n/I18nContext';
import {apiRequest} from '@/src/lib/api-client';
import {hasPermission} from '@/src/lib/authorization/permissions';
import type {
  AccountCategory,
  AccountNature,
  ChartAccountRecord,
  CostClassification,
  ExchangeRateRecord,
  FinancialDimensionRecord,
  FiscalPeriodRecord,
  FiscalPeriodStatus,
} from '@/src/types/operations';

interface FinancialMasterPayload {
  accounts: ChartAccountRecord[];
  fiscal_periods: FiscalPeriodRecord[];
  exchange_rates: ExchangeRateRecord[];
  dimensions: FinancialDimensionRecord[];
}

export function FinancialMasterPage() {
  const {activeCompany, workspaceEpoch, user} = useAuth();
  const {locale} = useI18n();
  const {pushToast} = useToast();

  const [data, setData] = useState<FinancialMasterPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'coa' | 'periods' | 'fx' | 'dimensions'>('coa');

  const [coaOpen, setCoaOpen] = useState(false);
  const [fxOpen, setFxOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [coaForm, setCoaForm] = useState({
    account_code: '',
    account_name: '',
    category: 'OPEX' as AccountCategory,
    nature: 'EXPENSE' as AccountNature,
    cost_classification: 'OPEX' as CostClassification,
    canonical_line: 'OPEX_GA' as ChartAccountRecord['canonical_line'],
    is_intercompany: false,
  });

  const [fxForm, setFxForm] = useState({
    from_currency: 'USD',
    to_currency: activeCompany?.base_currency || 'IDR',
    rate: '15900.0000',
    rate_type: 'SPOT' as ExchangeRateRecord['rate_type'],
    effective_date: '2026-06-30',
    source: 'BANK_INDONESIA_JISDOR',
  });

  const canUpdate = hasPermission(activeCompany?.permissions, 'company.update');
  const canLockPeriod = hasPermission(activeCompany?.permissions, 'budget.lock');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await apiRequest<FinancialMasterPayload>('/api/ops/financial-master');
      setData(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load financial master data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData, workspaceEpoch]);

  const handleCreateCoa = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await apiRequest('/api/ops/financial-master/accounts', {
        method: 'POST',
        body: JSON.stringify(coaForm),
      });
      setCoaOpen(false);
      setCoaForm({
        account_code: '',
        account_name: '',
        category: 'OPEX',
        nature: 'EXPENSE',
        cost_classification: 'OPEX',
        canonical_line: 'OPEX_GA',
        is_intercompany: false,
      });
      await loadData();
      pushToast({
        title: locale === 'id' ? 'Akun COA berhasil ditambahkan.' : 'COA account created.',
        variant: 'success',
      });
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteCoa = async (acct: ChartAccountRecord) => {
    try {
      await apiRequest(`/api/ops/financial-master/accounts/${acct.id}`, {method: 'DELETE'});
      await loadData();
      pushToast({title: locale === 'id' ? 'Akun COA dihapus.' : 'COA deleted.', variant: 'success'});
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    }
  };

  const handlePeriodStatus = async (fp: FiscalPeriodRecord, status: FiscalPeriodStatus) => {
    try {
      await apiRequest(`/api/ops/financial-master/periods/${fp.id}`, {
        method: 'PATCH',
        body: JSON.stringify({status}),
      });
      await loadData();
      pushToast({
        title: `${fp.period_code} → ${status}`,
        variant: 'success',
      });
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    }
  };

  const handleCreateFx = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await apiRequest('/api/ops/financial-master/exchange-rates', {
        method: 'POST',
        body: JSON.stringify(fxForm),
      });
      setFxOpen(false);
      await loadData();
      pushToast({
        title: locale === 'id' ? 'Kurs mata uang ditambahkan.' : 'Exchange rate added.',
        variant: 'success',
      });
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <PageSkeleton />;
  if (error || !data) {
    return (
      <ErrorState
        title={locale === 'id' ? 'Gagal Memuat Master Keuangan' : 'Failed to Load Financial Master'}
        message={error || 'Unknown error'}
        onRetry={() => void loadData()}
      />
    );
  }

  const coaColumns: Array<DataTableColumn<ChartAccountRecord>> = [
    {
      key: 'code',
      header: 'COA Code & Name',
      searchValue: (r) => `${r.account_code} ${r.account_name} ${r.category}`,
      render: (r) => (
        <div>
          <p className="font-semibold text-slate-900 dark:text-slate-100">{r.account_name}</p>
          <p className="font-mono text-[11px] text-slate-500">
            {r.account_code} · {r.canonical_line}
            {r.is_intercompany ? ' · INTERCOMPANY' : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'class',
      header: locale === 'id' ? 'Klasifikasi & Sifat' : 'Classification & Nature',
      render: (r) => (
        <span className="font-mono text-xs">
          {r.category} · {r.nature} · {r.cost_classification}
        </span>
      ),
    },
    {
      key: 'refs',
      header: 'Status',
      render: (r) => (
        <span className="font-mono text-xs">
          {r.is_active ? 'ACTIVE' : 'INACTIVE'} · {r.referenced_count} refs
        </span>
      ),
    },
    {
      key: 'actions',
      header: locale === 'id' ? 'Aksi' : 'Actions',
      align: 'right',
      render: (r) =>
        canUpdate ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={r.referenced_count > 0}
            onClick={() => void handleDeleteCoa(r)}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        ) : (
          <span className="text-xs text-slate-400">Read-only</span>
        ),
    },
  ];

  const periodColumns: Array<DataTableColumn<FiscalPeriodRecord>> = [
    {
      key: 'period',
      header: locale === 'id' ? 'Periode' : 'Fiscal Period',
      render: (r) => (
        <div>
          <p className="font-mono font-semibold">{r.period_code}</p>
          <p className="text-[11px] text-slate-500">
            {r.fiscal_year} · {r.start_date} s/d {r.end_date}
          </p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => (
        <span
          className={`font-mono text-xs font-semibold ${
            r.status === 'OPEN'
              ? 'text-emerald-700 dark:text-emerald-400'
              : r.status === 'CLOSED'
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-rose-700 dark:text-rose-400'
          }`}
        >
          {r.status}
        </span>
      ),
    },
    {
      key: 'controls',
      header: locale === 'id' ? 'Kontrol Periode' : 'Period Control',
      align: 'right',
      render: (r) =>
        canLockPeriod ? (
          <div className="flex justify-end gap-2">
            {(['OPEN', 'CLOSED', 'LOCKED'] as const).map((st) => (
              <Button
                key={st}
                size="sm"
                variant={r.status === st ? 'primary' : 'outline'}
                disabled={r.status === st}
                onClick={() => void handlePeriodStatus(r, st)}
              >
                {st}
              </Button>
            ))}
          </div>
        ) : (
          <span className="text-xs text-slate-400">Locked by policy</span>
        ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            {locale === 'id' ? 'Master Data Keuangan & Periode Fiskal' : 'Financial Master Data & Fiscal Periods'}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {locale === 'id'
              ? 'Chart of Accounts manajemen (Revenue/COGS/OPEX/CAPEX), penegakan kunci periode OPEN/CLOSED/LOCKED, kurs FX, dan dimensi analitik.'
              : 'Management Chart of Accounts, OPEN/CLOSED/LOCKED fiscal period enforcement, FX rates, and analytical dimensions.'}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {canUpdate && tab === 'coa' ? (
            <Button variant="primary" onClick={() => setCoaOpen(true)}>
              <Plus className="h-4 w-4" />
              {locale === 'id' ? 'Tambah Akun COA' : 'Add COA Account'}
            </Button>
          ) : null}
          {canUpdate && tab === 'fx' ? (
            <Button variant="primary" onClick={() => setFxOpen(true)}>
              <Plus className="h-4 w-4" />
              {locale === 'id' ? 'Tambah Kurs' : 'Add FX Rate'}
            </Button>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
        {(
          [
            {id: 'coa', label: 'Chart of Accounts', icon: Coins},
            {id: 'periods', label: locale === 'id' ? 'Periode Fiskal' : 'Fiscal Periods', icon: Lock},
            {id: 'fx', label: locale === 'id' ? 'Kurs Mata Uang' : 'Exchange Rates', icon: CalendarClock},
            {id: 'dimensions', label: locale === 'id' ? 'Dimensi Analitik' : 'Dimensions', icon: CalendarClock},
          ] as const
        ).map((item) => (
          <Button
            key={item.id}
            size="sm"
            variant={tab === item.id ? 'primary' : 'outline'}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </Button>
        ))}
      </div>

      {tab === 'coa' ? (
        <Card>
          <CardHeader>
            <h2 className="text-sm font-semibold">Management Chart of Accounts</h2>
          </CardHeader>
          <CardContent>
            <DataTable
              data={data.accounts}
              columns={coaColumns}
              getRowKey={(r) => r.id}
              density={user?.table_density || 'compact'}
              pageSize={12}
            />
          </CardContent>
        </Card>
      ) : tab === 'periods' ? (
        <Card>
          <CardHeader>
            <h2 className="text-sm font-semibold">
              {locale === 'id'
                ? 'Status Periode Fiskal (Penegakan Kunci Posting)'
                : 'Fiscal Periods (Posting Lock Enforcement)'}
            </h2>
          </CardHeader>
          <CardContent>
            <DataTable
              data={data.fiscal_periods}
              columns={periodColumns}
              getRowKey={(r) => r.id}
              density={user?.table_density || 'compact'}
              searchable={false}
              pageSize={12}
            />
          </CardContent>
        </Card>
      ) : tab === 'fx' ? (
        <Card>
          <CardHeader>
            <h2 className="text-sm font-semibold">Exchange Rates (SPOT / AVERAGE / CLOSING / HISTORICAL)</h2>
          </CardHeader>
          <CardContent>
            <DataTable
              data={data.exchange_rates}
              columns={[
                {
                  key: 'pair',
                  header: 'Currency Pair',
                  render: (r) => (
                    <span className="font-mono font-semibold">
                      {r.from_currency}/{r.to_currency} · {r.rate_type}
                    </span>
                  ),
                },
                {
                  key: 'rate',
                  header: 'Rate',
                  align: 'right',
                  render: (r) => <span className="font-mono tabular-nums">{r.rate}</span>,
                },
                {
                  key: 'eff',
                  header: 'Effective Date / Source',
                  render: (r) => (
                    <span className="font-mono text-xs text-slate-600 dark:text-slate-300">
                      {r.effective_date} · {r.source}
                    </span>
                  ),
                },
              ]}
              getRowKey={(r) => r.id}
              density={user?.table_density || 'compact'}
              pageSize={10}
            />
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <h2 className="text-sm font-semibold">Financial Dimensions</h2>
          </CardHeader>
          <CardContent>
            <DataTable
              data={data.dimensions}
              columns={[
                {
                  key: 'code',
                  header: 'Dimension',
                  render: (r) => (
                    <span className="font-mono font-semibold">
                      {r.dimension_code} — {r.dimension_name}
                    </span>
                  ),
                },
                {
                  key: 'vals',
                  header: 'Allowed Values',
                  render: (r) => <span className="font-mono text-xs">{r.values.join(', ')}</span>,
                },
              ]}
              getRowKey={(r) => r.id}
              density={user?.table_density || 'compact'}
              searchable={false}
            />
          </CardContent>
        </Card>
      )}

      <ModalDialog open={coaOpen} onClose={() => setCoaOpen(false)} title="Tambah Akun COA">
        <form onSubmit={(e) => void handleCreateCoa(e)} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField id="coa-code" label="Account Code" required>
              <Input
                id="coa-code"
                value={coaForm.account_code}
                onChange={(e) => setCoaForm((f) => ({...f, account_code: e.target.value}))}
                placeholder="6300-01"
                required
              />
            </FormField>
            <FormField id="coa-name" label="Account Name" required>
              <Input
                id="coa-name"
                value={coaForm.account_name}
                onChange={(e) => setCoaForm((f) => ({...f, account_name: e.target.value}))}
                placeholder="Beban Cloud & Infrastruktur"
                required
              />
            </FormField>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <FormField id="coa-cat" label="Category">
              <Select
                id="coa-cat"
                value={coaForm.category}
                onChange={(e) => {
                  const cat = e.target.value as AccountCategory;
                  setCoaForm((f) => ({
                    ...f,
                    category: cat,
                    nature: cat === 'REVENUE' ? 'REVENUE' : cat === 'ASSET' || cat === 'LIABILITY' ? 'BALANCE' : 'EXPENSE',
                    cost_classification:
                      cat === 'REVENUE'
                        ? 'REVENUE'
                        : cat === 'COGS' || cat === 'OPEX' || cat === 'CAPEX'
                          ? cat
                          : 'NON_OPERATING',
                  }));
                }}
              >
                <option value="REVENUE">REVENUE</option>
                <option value="COGS">COGS</option>
                <option value="OPEX">OPEX</option>
                <option value="CAPEX">CAPEX</option>
              </Select>
            </FormField>
            <FormField id="coa-line" label="Canonical P&L Line">
              <Select
                id="coa-line"
                value={coaForm.canonical_line}
                onChange={(e) =>
                  setCoaForm((f) => ({
                    ...f,
                    canonical_line: e.target.value as ChartAccountRecord['canonical_line'],
                  }))
                }
              >
                <option value="REV_OPERATING">REV_OPERATING</option>
                <option value="COGS_MATERIAL">COGS_MATERIAL</option>
                <option value="COGS_LABOR">COGS_LABOR</option>
                <option value="OPEX_PERSONNEL">OPEX_PERSONNEL</option>
                <option value="OPEX_GA">OPEX_GA</option>
                <option value="DA_DEPRECIATION">DA_DEPRECIATION</option>
                <option value="FIN_EXPENSE">FIN_EXPENSE</option>
                <option value="TAX_INCOME">TAX_INCOME</option>
                <option value="CAPEX_ASSET">CAPEX_ASSET</option>
              </Select>
            </FormField>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={coaForm.is_intercompany}
              onChange={(e) => setCoaForm((f) => ({...f, is_intercompany: e.target.checked}))}
            />
            Intercompany Account
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCoaOpen(false)}>
              {locale === 'id' ? 'Batal' : 'Cancel'}
            </Button>
            <Button type="submit" loading={submitting}>
              {locale === 'id' ? 'Simpan Akun' : 'Save Account'}
            </Button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={fxOpen} onClose={() => setFxOpen(false)} title="Tambah Kurs Mata Uang">
        <form onSubmit={(e) => void handleCreateFx(e)} className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <FormField id="fx-from" label="From">
              <Input
                id="fx-from"
                value={fxForm.from_currency}
                onChange={(e) => setFxForm((f) => ({...f, from_currency: e.target.value}))}
                required
              />
            </FormField>
            <FormField id="fx-to" label="To">
              <Input
                id="fx-to"
                value={fxForm.to_currency}
                onChange={(e) => setFxForm((f) => ({...f, to_currency: e.target.value}))}
                required
              />
            </FormField>
            <FormField id="fx-type" label="Rate Type">
              <Select
                id="fx-type"
                value={fxForm.rate_type}
                onChange={(e) =>
                  setFxForm((f) => ({...f, rate_type: e.target.value as ExchangeRateRecord['rate_type']}))
                }
              >
                <option value="SPOT">SPOT</option>
                <option value="AVERAGE">AVERAGE</option>
                <option value="CLOSING">CLOSING</option>
                <option value="HISTORICAL">HISTORICAL</option>
              </Select>
            </FormField>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <FormField id="fx-rate" label="Exchange Rate" required>
              <Input
                id="fx-rate"
                value={fxForm.rate}
                onChange={(e) => setFxForm((f) => ({...f, rate: e.target.value}))}
                required
              />
            </FormField>
            <FormField id="fx-date" label="Effective Date" required>
              <Input
                id="fx-date"
                type="date"
                value={fxForm.effective_date}
                onChange={(e) => setFxForm((f) => ({...f, effective_date: e.target.value}))}
                required
              />
            </FormField>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setFxOpen(false)}>
              {locale === 'id' ? 'Batal' : 'Cancel'}
            </Button>
            <Button type="submit" loading={submitting}>
              {locale === 'id' ? 'Simpan Kurs' : 'Save Rate'}
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
