import React, {useCallback, useEffect, useState} from 'react';
import {ArrowLeftRight, Copy, Plus, ShieldCheck} from 'lucide-react';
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
import {useAuth} from '@/src/features/auth/AuthContext';
import {useI18n} from '@/src/i18n/I18nContext';
import {apiRequest} from '@/src/lib/api-client';
import {hasPermission} from '@/src/lib/authorization/permissions';
import {formatCurrency} from '@/src/lib/financial/decimal';
import type {
  BudgetLineRecord,
  BudgetVersionRecord,
  ChartAccountRecord,
  OrganizationUnitRecord,
} from '@/src/types/operations';

const STATUS_ACTIONS: Record<
  BudgetVersionRecord['status'],
  Array<{action: string; labelId: string; labelEn: string; requiresReason?: boolean; variant?: 'primary' | 'outline' | 'danger'}>
> = {
  DRAFT: [{action: 'SUBMIT', labelId: 'Ajukan (Submit)', labelEn: 'Submit', variant: 'primary'}],
  SUBMITTED: [{action: 'START_REVIEW', labelId: 'Mulai Review', labelEn: 'Start Review', variant: 'primary'}],
  UNDER_REVIEW: [
    {action: 'APPROVE', labelId: 'Setujui (Approve)', labelEn: 'Approve', variant: 'primary'},
    {action: 'RETURN_REVISION', labelId: 'Kembalikan Revisi', labelEn: 'Return Revision', requiresReason: true, variant: 'outline'},
    {action: 'REJECT', labelId: 'Tolak (Reject)', labelEn: 'Reject', requiresReason: true, variant: 'danger'},
  ],
  REVISION_REQUIRED: [{action: 'SUBMIT', labelId: 'Ajukan Ulang', labelEn: 'Resubmit', variant: 'primary'}],
  APPROVED: [{action: 'PUBLISH', labelId: 'Publikasikan (Publish)', labelEn: 'Publish', variant: 'primary'}],
  REJECTED: [{action: 'ARCHIVE', labelId: 'Arsipkan', labelEn: 'Archive', variant: 'outline'}],
  PUBLISHED: [
    {action: 'LOCK', labelId: 'Kunci (Lock)', labelEn: 'Lock', variant: 'primary'},
    {action: 'ARCHIVE', labelId: 'Arsipkan', labelEn: 'Archive', variant: 'outline'},
  ],
  LOCKED: [
    {action: 'REOPEN', labelId: 'Buka Kembali (Reopen)', labelEn: 'Reopen', requiresReason: true, variant: 'outline'},
    {action: 'ARCHIVE', labelId: 'Arsipkan', labelEn: 'Archive', variant: 'outline'},
  ],
  REOPENED: [
    {action: 'SUBMIT', labelId: 'Ajukan Ulang', labelEn: 'Resubmit', variant: 'primary'},
    {action: 'LOCK', labelId: 'Kunci Kembali', labelEn: 'Relock', variant: 'outline'},
  ],
  ARCHIVED: [],
};

export function BudgetsPage() {
  const {activeCompany, workspaceEpoch, user} = useAuth();
  const {locale} = useI18n();
  const {pushToast} = useToast();

  const [versions, setVersions] = useState<BudgetVersionRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [accounts, setAccounts] = useState<ChartAccountRecord[]>([]);
  const [departments, setDepartments] = useState<OrganizationUnitRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [lineOpen, setLineOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [reasonModal, setReasonModal] = useState<{versionId: string; action: string} | null>(null);
  const [reasonText, setReasonText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [newForm, setNewForm] = useState({
    version_code: '',
    version_name: '',
    fiscal_year: 'FY2026',
    scope_description: '',
    scenario: 'BASELINE' as BudgetVersionRecord['scenario'],
    require_sod_maker_checker: true,
  });

  const [lineForm, setLineForm] = useState({
    fiscal_period: '2026-06',
    account_id: '',
    department_id: '',
    amount: '100000000',
    notes: '',
  });

  const [transferForm, setTransferForm] = useState({
    from_line_id: '',
    to_line_id: '',
    amount: '',
    reason: '',
  });

  const canCreate = hasPermission(activeCompany?.permissions, 'budget.create');
  const canUpdate = hasPermission(activeCompany?.permissions, 'budget.update');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [budgetData, masterData, orgData] = await Promise.all([
        apiRequest<{versions: BudgetVersionRecord[]}>('/api/ops/budgets'),
        apiRequest<{accounts: ChartAccountRecord[]}>('/api/ops/financial-master'),
        apiRequest<{units: OrganizationUnitRecord[]}>('/api/ops/organization/units'),
      ]);
      setVersions(budgetData.versions);
      setAccounts(masterData.accounts.filter((a) => a.nature === 'EXPENSE' || a.nature === 'REVENUE'));
      setDepartments(orgData.units.filter((u) => u.unit_type === 'DEPARTMENT' && u.is_active));
      setSelectedId((prev) =>
        budgetData.versions.some((v) => v.id === prev) ? prev : budgetData.versions[0]?.id || '',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load budgets');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData, workspaceEpoch]);

  const selected = versions.find((v) => v.id === selectedId) || versions[0] || null;
  const currency = activeCompany?.base_currency || 'IDR';
  const decimals = activeCompany?.policy.display_currency_decimals ?? 0;

  const handleCreateVersion = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const created = await apiRequest<BudgetVersionRecord>('/api/ops/budgets', {
        method: 'POST',
        body: JSON.stringify(newForm),
      });
      setCreateOpen(false);
      setNewForm({
        version_code: '',
        version_name: '',
        fiscal_year: 'FY2026',
        scope_description: '',
        scenario: 'BASELINE',
        require_sod_maker_checker: true,
      });
      await loadData();
      setSelectedId(created.id);
      pushToast({title: locale === 'id' ? 'Draft anggaran dibuat.' : 'Draft budget created.', variant: 'success'});
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddLine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/ops/budgets/${selected.id}/lines`, {
        method: 'POST',
        body: JSON.stringify(lineForm),
      });
      setLineOpen(false);
      await loadData();
      pushToast({title: locale === 'id' ? 'Baris anggaran ditambahkan.' : 'Budget line added.', variant: 'success'});
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    } finally {
      setSubmitting(false);
    }
  };

  const executeTransition = async (versionId: string, action: string, reason = '') => {
    setSubmitting(true);
    try {
      await apiRequest(`/api/ops/budgets/${versionId}/transition`, {
        method: 'POST',
        body: JSON.stringify({action, reason}),
      });
      setReasonModal(null);
      setReasonText('');
      await loadData();
      pushToast({title: `Workflow: ${action}`, variant: 'success'});
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevision = async (versionId: string) => {
    try {
      const rev = await apiRequest<BudgetVersionRecord>(`/api/ops/budgets/${versionId}/revision`, {
        method: 'POST',
      });
      await loadData();
      setSelectedId(rev.id);
      pushToast({title: `Created ${rev.version_code}`, variant: 'success'});
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    }
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/ops/budgets/${selected.id}/transfer`, {
        method: 'POST',
        body: JSON.stringify(transferForm),
      });
      setTransferOpen(false);
      setTransferForm({from_line_id: '', to_line_id: '', amount: '', reason: ''});
      await loadData();
      pushToast({
        title: locale === 'id' ? 'Transfer anggaran atomik berhasil.' : 'Atomic budget transfer executed.',
        variant: 'success',
      });
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <PageSkeleton />;
  if (error) {
    return (
      <ErrorState
        title={locale === 'id' ? 'Gagal Memuat Anggaran' : 'Failed to Load Budgets'}
        message={error}
        onRetry={() => void loadData()}
      />
    );
  }

  const lineColumns: Array<DataTableColumn<BudgetLineRecord>> = [
    {
      key: 'acct',
      header: locale === 'id' ? 'Akun & Departemen' : 'Account & Department',
      searchValue: (r) => `${r.account_code} ${r.account_name} ${r.department_name}`,
      render: (r) => (
        <div>
          <p className="font-semibold">{r.account_name}</p>
          <p className="font-mono text-[11px] text-slate-500">
            {r.account_code} · {r.department_name} · {r.fiscal_period}
          </p>
        </div>
      ),
    },
    {
      key: 'amount',
      header: 'Approved / Draft',
      align: 'right',
      render: (r) => <span className="font-mono tabular-nums">{formatCurrency(r.amount, currency, locale, decimals)}</span>,
    },
    {
      key: 'actual',
      header: 'Actual',
      align: 'right',
      render: (r) => <span className="font-mono tabular-nums">{formatCurrency(r.actual_consumed, currency, locale, decimals)}</span>,
    },
    {
      key: 'commit',
      header: 'Open Commitment',
      align: 'right',
      render: (r) => <span className="font-mono tabular-nums">{formatCurrency(r.open_commitment, currency, locale, decimals)}</span>,
    },
    {
      key: 'avail',
      header: 'Available Budget',
      align: 'right',
      render: (r) => (
        <span className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
          {formatCurrency(r.available_budget, currency, locale, decimals)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            {locale === 'id' ? 'Manajemen Anggaran & Siklus Persetujuan' : 'Budget Lifecycle & Segregation of Duties'}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {locale === 'id'
              ? 'State machine lengkap DRAFT → SUBMITTED → UNDER_REVIEW → APPROVED → PUBLISHED → LOCKED, kontrol SoD Maker!=Approver, revisi, dan transfer atomik.'
              : 'Full lifecycle DRAFT → SUBMITTED → UNDER_REVIEW → APPROVED → PUBLISHED → LOCKED with SoD Maker!=Approver enforcement, revisions, and atomic transfers.'}
          </p>
        </div>
        {canCreate ? (
          <Button variant="primary" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" />
            {locale === 'id' ? 'Buat Versi Anggaran' : 'New Budget Version'}
          </Button>
        ) : null}
      </div>

      {versions.length === 0 ? (
        <EmptyState
          title={locale === 'id' ? 'Belum Ada Versi Anggaran' : 'No Budget Versions Yet'}
          description={
            locale === 'id'
              ? 'Buat versi anggaran pertama untuk mulai mengalokasikan pagu per akun dan departemen.'
              : 'Create your first budget version to allocate lines across accounts and departments.'
          }
        />
      ) : selected ? (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <Select
                    value={selected.id}
                    onChange={(e) => setSelectedId(e.target.value)}
                    aria-label="Select Budget Version"
                  >
                    {versions.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.version_code} — {v.version_name} ({v.status})
                      </option>
                    ))}
                  </Select>
                  <span className="font-mono text-xs font-bold text-[#0F2942] dark:text-sky-400">
                    STATUS: {selected.status}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-xs text-slate-500">
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  <span>
                    SoD: {selected.require_sod_maker_checker ? 'ENFORCED' : 'OFF'} · Maker: {selected.created_by_email}
                  </span>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-slate-500">Total Budget</p>
                    <p className="font-mono text-base font-bold tabular-nums">
                      {formatCurrency(selected.total_budget_amount, currency, locale, decimals)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-slate-500">Actual Consumed</p>
                    <p className="font-mono text-base font-bold tabular-nums">
                      {formatCurrency(selected.total_actual_consumed, currency, locale, decimals)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-slate-500">Open Commitment</p>
                    <p className="font-mono text-base font-bold tabular-nums">
                      {formatCurrency(selected.total_open_commitment, currency, locale, decimals)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-slate-500">Available</p>
                    <p className="font-mono text-base font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatCurrency(selected.total_available_budget, currency, locale, decimals)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                  {(STATUS_ACTIONS[selected.status] || []).map((act) => (
                    <Button
                      key={act.action}
                      size="sm"
                      variant={act.variant || 'outline'}
                      disabled={submitting}
                      onClick={() => {
                        if (act.requiresReason) {
                          setReasonModal({versionId: selected.id, action: act.action});
                        } else {
                          void executeTransition(selected.id, act.action);
                        }
                      }}
                    >
                      {locale === 'id' ? act.labelId : act.labelEn}
                    </Button>
                  ))}

                  {['DRAFT', 'REVISION_REQUIRED', 'REOPENED'].includes(selected.status) && canUpdate ? (
                    <Button size="sm" variant="secondary" onClick={() => setLineOpen(true)}>
                      <Plus className="h-3.5 w-3.5" />
                      {locale === 'id' ? 'Tambah Baris' : 'Add Line'}
                    </Button>
                  ) : null}

                  {['APPROVED', 'PUBLISHED', 'LOCKED'].includes(selected.status) && canCreate ? (
                    <Button size="sm" variant="outline" onClick={() => void handleRevision(selected.id)}>
                      <Copy className="h-3.5 w-3.5" />
                      {locale === 'id' ? 'Buat Revisi' : 'Create Revision'}
                    </Button>
                  ) : null}

                  {!['LOCKED', 'ARCHIVED'].includes(selected.status) && selected.lines.length >= 2 && canUpdate ? (
                    <Button size="sm" variant="outline" onClick={() => setTransferOpen(true)}>
                      <ArrowLeftRight className="h-3.5 w-3.5" />
                      {locale === 'id' ? 'Transfer Antar Baris' : 'Budget Transfer'}
                    </Button>
                  ) : null}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <h2 className="text-sm font-semibold">
                  {locale === 'id' ? 'Jejak Persetujuan & Siklus' : 'Approval & Lifecycle History'}
                </h2>
              </CardHeader>
              <CardContent className="max-h-60 space-y-2 overflow-y-auto text-xs">
                {selected.history.map((h) => (
                  <div key={h.id} className="border-b border-slate-100 pb-2 dark:border-slate-800">
                    <p className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                      {h.action} ({h.previous_status || 'INIT'} → {h.new_status})
                    </p>
                    <p className="text-slate-600 dark:text-slate-400">{h.reason}</p>
                    <p className="text-[11px] text-slate-400">
                      {h.actor_email} · {h.timestamp.slice(0, 19).replace('T', ' ')}
                    </p>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <h2 className="text-sm font-semibold">
                {locale === 'id'
                  ? `Rincian Baris Anggaran — ${selected.version_code}`
                  : `Budget Lines — ${selected.version_code}`}
              </h2>
            </CardHeader>
            <CardContent>
              <DataTable
                data={selected.lines}
                columns={lineColumns}
                getRowKey={(r) => r.id}
                density={user?.table_density || 'compact'}
                pageSize={10}
              />
            </CardContent>
          </Card>
        </>
      ) : null}

      <ModalDialog open={createOpen} onClose={() => setCreateOpen(false)} title="Buat Versi Anggaran">
        <form onSubmit={(e) => void handleCreateVersion(e)} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <FormField id="bv-code" label="Version Code" required>
              <Input
                id="bv-code"
                value={newForm.version_code}
                onChange={(e) => setNewForm((f) => ({...f, version_code: e.target.value}))}
                placeholder="FY2026-V3"
                required
              />
            </FormField>
            <FormField id="bv-fy" label="Fiscal Year" required>
              <Input
                id="bv-fy"
                value={newForm.fiscal_year}
                onChange={(e) => setNewForm((f) => ({...f, fiscal_year: e.target.value}))}
                required
              />
            </FormField>
          </div>
          <FormField id="bv-name" label="Version Name" required>
            <Input
              id="bv-name"
              value={newForm.version_name}
              onChange={(e) => setNewForm((f) => ({...f, version_name: e.target.value}))}
              placeholder="Anggaran Operasional Q3-Q4"
              required
            />
          </FormField>
          <FormField id="bv-scope" label="Scope Description" required>
            <Input
              id="bv-scope"
              value={newForm.scope_description}
              onChange={(e) => setNewForm((f) => ({...f, scope_description: e.target.value}))}
              placeholder="Seluruh unit operasional dan proyek"
              required
            />
          </FormField>
          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={newForm.require_sod_maker_checker}
              onChange={(e) =>
                setNewForm((f) => ({...f, require_sod_maker_checker: e.target.checked}))
              }
            />
            Enforce Segregation of Duties (Maker cannot approve own budget)
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={submitting}>
              Create Draft
            </Button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={lineOpen} onClose={() => setLineOpen(false)} title="Tambah Baris Anggaran">
        <form onSubmit={(e) => void handleAddLine(e)} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <FormField id="bl-period" label="Fiscal Period (YYYY-MM)" required>
              <Input
                id="bl-period"
                value={lineForm.fiscal_period}
                onChange={(e) => setLineForm((f) => ({...f, fiscal_period: e.target.value}))}
                required
              />
            </FormField>
            <FormField id="bl-amt" label="Amount" required>
              <Input
                id="bl-amt"
                value={lineForm.amount}
                onChange={(e) => setLineForm((f) => ({...f, amount: e.target.value}))}
                required
              />
            </FormField>
          </div>
          <FormField id="bl-acct" label="Account (COA)" required>
            <Select
              id="bl-acct"
              value={lineForm.account_id}
              onChange={(e) => setLineForm((f) => ({...f, account_id: e.target.value}))}
              required
            >
              <option value="">Select account...</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.account_code} — {a.account_name}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField id="bl-dept" label="Department" required>
            <Select
              id="bl-dept"
              value={lineForm.department_id}
              onChange={(e) => setLineForm((f) => ({...f, department_id: e.target.value}))}
              required
            >
              <option value="">Select department...</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code} — {d.name}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField id="bl-notes" label="Notes">
            <Input
              id="bl-notes"
              value={lineForm.notes}
              onChange={(e) => setLineForm((f) => ({...f, notes: e.target.value}))}
            />
          </FormField>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setLineOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={submitting}>
              Save Line
            </Button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={transferOpen} onClose={() => setTransferOpen(false)} title="Transfer Anggaran Atomik">
        <form onSubmit={(e) => void handleTransfer(e)} className="space-y-4">
          <FormField id="tr-from" label="From Line" required>
            <Select
              id="tr-from"
              value={transferForm.from_line_id}
              onChange={(e) => setTransferForm((f) => ({...f, from_line_id: e.target.value}))}
              required
            >
              <option value="">Select source line...</option>
              {(selected?.lines || []).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.account_code} · {l.department_name} (Avail: {l.available_budget})
                </option>
              ))}
            </Select>
          </FormField>
          <FormField id="tr-to" label="To Line" required>
            <Select
              id="tr-to"
              value={transferForm.to_line_id}
              onChange={(e) => setTransferForm((f) => ({...f, to_line_id: e.target.value}))}
              required
            >
              <option value="">Select target line...</option>
              {(selected?.lines || []).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.account_code} · {l.department_name}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField id="tr-amt" label="Amount" required>
            <Input
              id="tr-amt"
              value={transferForm.amount}
              onChange={(e) => setTransferForm((f) => ({...f, amount: e.target.value}))}
              required
            />
          </FormField>
          <FormField id="tr-reason" label="Documented Reason" required>
            <Input
              id="tr-reason"
              value={transferForm.reason}
              onChange={(e) => setTransferForm((f) => ({...f, reason: e.target.value}))}
              required
            />
          </FormField>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setTransferOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={submitting}>
              Transfer
            </Button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(reasonModal)}
        onClose={() => setReasonModal(null)}
        title={`Document Reason — ${reasonModal?.action || ''}`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (reasonModal) void executeTransition(reasonModal.versionId, reasonModal.action, reasonText);
          }}
          className="space-y-4"
        >
          <FormField id="wf-reason" label="Audit Justification (min 5 chars)" required>
            <Input
              id="wf-reason"
              value={reasonText}
              onChange={(e) => setReasonText(e.target.value)}
              minLength={5}
              required
            />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setReasonModal(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={submitting}>
              Confirm
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
